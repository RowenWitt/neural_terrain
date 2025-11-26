/**
 * RetryUtils.js
 * 
 * Utilities for retrying failed operations with exponential backoff.
 */

import { NetworkError, TimeoutError } from './Errors.js';

/**
 * Retry a fetch request with exponential backoff
 * @param {string} url - URL to fetch
 * @param {Object} options - Fetch options
 * @param {Object} retryConfig - Retry configuration
 * @returns {Promise<Response>}
 */
export async function fetchWithRetry(url, options = {}, retryConfig = {}) {
    const {
        maxAttempts = 3,
        initialDelay = 1000,
        maxDelay = 10000,
        backoffFactor = 2,
        timeout = 30000,
        onRetry = null
    } = retryConfig;

    let lastError;
    
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            // Add timeout to fetch
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeout);
            
            const response = await fetch(url, {
                ...options,
                signal: controller.signal
            });
            
            clearTimeout(timeoutId);
            
            // Check if response is ok
            if (!response.ok) {
                throw new NetworkError(
                    `HTTP ${response.status}: ${response.statusText}`,
                    url,
                    response.status
                );
            }
            
            return response;
            
        } catch (error) {
            clearTimeout(timeoutId);
            
            // Classify error
            if (error.name === 'AbortError') {
                lastError = new TimeoutError(
                    `Request timed out after ${timeout}ms`,
                    'fetch',
                    timeout
                );
            } else if (error instanceof NetworkError) {
                lastError = error;
            } else {
                lastError = new NetworkError(
                    error.message || 'Network request failed',
                    url
                );
            }
            
            // Don't retry on non-recoverable errors
            if (lastError.statusCode === 404 || lastError.statusCode === 403) {
                throw lastError;
            }
            
            // Last attempt, throw error
            if (attempt === maxAttempts) {
                throw lastError;
            }
            
            // Calculate delay with exponential backoff
            const delay = Math.min(
                initialDelay * Math.pow(backoffFactor, attempt - 1),
                maxDelay
            );
            
            // Notify about retry
            if (onRetry) {
                onRetry(attempt, maxAttempts, delay, lastError);
            }
            
            // Wait before retry
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
    
    throw lastError;
}

/**
 * Retry an async operation with exponential backoff
 * @param {Function} operation - Async function to retry
 * @param {Object} retryConfig - Retry configuration
 * @returns {Promise<any>}
 */
export async function retryOperation(operation, retryConfig = {}) {
    const {
        maxAttempts = 3,
        initialDelay = 1000,
        maxDelay = 10000,
        backoffFactor = 2,
        onRetry = null,
        shouldRetry = (error) => true
    } = retryConfig;

    let lastError;
    
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await operation();
        } catch (error) {
            lastError = error;
            
            // Check if we should retry this error
            if (!shouldRetry(error)) {
                throw error;
            }
            
            // Last attempt, throw error
            if (attempt === maxAttempts) {
                throw lastError;
            }
            
            // Calculate delay
            const delay = Math.min(
                initialDelay * Math.pow(backoffFactor, attempt - 1),
                maxDelay
            );
            
            // Notify about retry
            if (onRetry) {
                onRetry(attempt, maxAttempts, delay, lastError);
            }
            
            // Wait before retry
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }
    
    throw lastError;
}

/**
 * Fetch JSON with retry
 * @param {string} url - URL to fetch
 * @param {Object} retryConfig - Retry configuration
 * @returns {Promise<Object>}
 */
export async function fetchJsonWithRetry(url, retryConfig = {}) {
    const response = await fetchWithRetry(url, {}, retryConfig);
    
    try {
        return await response.json();
    } catch (error) {
        throw new NetworkError(
            `Failed to parse JSON from ${url}: ${error.message}`,
            url
        );
    }
}

/**
 * Fetch binary data with retry
 * @param {string} url - URL to fetch
 * @param {Object} retryConfig - Retry configuration
 * @returns {Promise<ArrayBuffer>}
 */
export async function fetchBinaryWithRetry(url, retryConfig = {}) {
    const response = await fetchWithRetry(url, {}, retryConfig);
    
    try {
        return await response.arrayBuffer();
    } catch (error) {
        throw new NetworkError(
            `Failed to read binary data from ${url}: ${error.message}`,
            url
        );
    }
}