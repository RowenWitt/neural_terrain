/**
 * Errors.js
 * 
 * Structured error types for the neural terrain system.
 * Provides better error messages and recovery suggestions.
 */

/**
 * Base error class for neural terrain errors
 */
export class TerrainError extends Error {
    constructor(message, code, recoverable = false) {
        super(message);
        this.name = 'TerrainError';
        this.code = code;
        this.recoverable = recoverable;
        this.timestamp = Date.now();
    }
}

/**
 * Network-related errors (fetch failures, timeouts)
 */
export class NetworkError extends TerrainError {
    constructor(message, url, statusCode = null) {
        super(message, 'NETWORK_ERROR', true);
        this.name = 'NetworkError';
        this.url = url;
        this.statusCode = statusCode;
    }

    getSuggestion() {
        if (this.statusCode === 404) {
            return 'Model file not found. Check the URL is correct.';
        } else if (this.statusCode === 403) {
            return 'Access denied. Check CORS settings or authentication.';
        } else if (this.statusCode === 0 || !this.statusCode) {
            return 'Network unavailable. Check your internet connection.';
        } else if (this.statusCode >= 500) {
            return 'Server error. Try again later.';
        }
        return 'Network error occurred. Check connection and try again.';
    }
}

/**
 * Model loading errors (ONNX session creation, invalid models)
 */
export class ModelError extends TerrainError {
    constructor(message, modelId, stage = 'unknown') {
        super(message, 'MODEL_ERROR', false);
        this.name = 'ModelError';
        this.modelId = modelId;
        this.stage = stage; // 'fetch', 'parse', 'session', 'inference'
    }

    getSuggestion() {
        switch (this.stage) {
            case 'fetch':
                return 'Failed to download model. Check network connection and URL.';
            case 'parse':
                return 'Model file is corrupted or invalid. Re-download the model.';
            case 'session':
                return 'Failed to initialize model. Check ONNX Runtime compatibility.';
            case 'inference':
                return 'Model inference failed. Check input data or model integrity.';
            default:
                return 'Model error occurred. Check model file and configuration.';
        }
    }
}

/**
 * Configuration errors (invalid options, missing required params)
 */
export class ConfigError extends TerrainError {
    constructor(message, param = null) {
        super(message, 'CONFIG_ERROR', false);
        this.name = 'ConfigError';
        this.param = param;
    }

    getSuggestion() {
        if (this.param) {
            return `Invalid configuration for parameter: ${this.param}`;
        }
        return 'Invalid configuration. Check documentation for correct options.';
    }
}

/**
 * GPU/WebGPU errors (unavailable, out of memory)
 */
export class GPUError extends TerrainError {
    constructor(message, backend = 'unknown') {
        super(message, 'GPU_ERROR', true);
        this.name = 'GPUError';
        this.backend = backend; // 'webgpu', 'wasm'
    }

    getSuggestion() {
        if (this.backend === 'webgpu') {
            return 'WebGPU unavailable or failed. System will fallback to WASM.';
        }
        return 'GPU error occurred. Performance may be reduced.';
    }
}

/**
 * Worker errors (worker crashed, communication failure)
 */
export class WorkerError extends TerrainError {
    constructor(message, workerIndex = null) {
        super(message, 'WORKER_ERROR', true);
        this.name = 'WorkerError';
        this.workerIndex = workerIndex;
    }

    getSuggestion() {
        return 'Worker failed. System will retry with another worker.';
    }
}

/**
 * Timeout errors (operations took too long)
 */
export class TimeoutError extends TerrainError {
    constructor(message, operation = 'unknown', timeoutMs = 0) {
        super(message, 'TIMEOUT_ERROR', true);
        this.name = 'TimeoutError';
        this.operation = operation;
        this.timeoutMs = timeoutMs;
    }

    getSuggestion() {
        return `Operation timed out after ${this.timeoutMs}ms. System will retry.`;
    }
}

/**
 * Helper function to create appropriate error from generic error
 */
export function classifyError(error, context = {}) {
    // Already a TerrainError, return as-is
    if (error instanceof TerrainError) {
        return error;
    }

    const message = error.message || String(error);

    // Network errors
    if (error.name === 'TypeError' && message.includes('fetch')) {
        return new NetworkError(message, context.url);
    }

    // Timeout errors
    if (message.includes('timeout') || message.includes('timed out')) {
        return new TimeoutError(message, context.operation);
    }

    // GPU errors
    if (message.includes('WebGPU') || message.includes('GPU')) {
        return new GPUError(message, context.backend);
    }

    // Model errors
    if (message.includes('model') || message.includes('session') || message.includes('ONNX')) {
        return new ModelError(message, context.modelId, context.stage);
    }

    // Worker errors
    if (message.includes('worker') || message.includes('Worker')) {
        return new WorkerError(message, context.workerIndex);
    }

    // Generic terrain error
    return new TerrainError(message, 'UNKNOWN_ERROR', false);
}