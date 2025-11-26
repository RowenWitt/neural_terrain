/**
 * RequestDeduplicator - Prevents duplicate requests for the same resource
 * 
 * When multiple callers request the same tile simultaneously, they all
 * receive the same Promise instead of generating duplicate work.
 * 
 * Also handles subscriber-aware cancellation.
 */

export class RequestDeduplicator {
    constructor() {
        /**
         * In-flight requests
         * @type {Map<string, {promise: Promise, subscribers: number, abortController: AbortController|null}>}
         */
        this.inflight = new Map();
        
        /**
         * Cached results (optional)
         * @type {Map<string, {data: *, timestamp: number}>}
         */
        this.cache = new Map();
        
        /**
         * Cache settings
         */
        this.cacheEnabled = false;
        this.cacheTTL = 0; // 0 = infinite
        this.maxCacheSize = 1000;
    }

    /**
     * Enable caching of results
     * @param {Object} options
     * @param {number} [options.ttl=0] - Time to live in ms (0 = infinite)
     * @param {number} [options.maxSize=1000] - Maximum cache entries
     */
    enableCache(options = {}) {
        this.cacheEnabled = true;
        this.cacheTTL = options.ttl || 0;
        this.maxCacheSize = options.maxSize || 1000;
    }

    /**
     * Disable caching
     */
    disableCache() {
        this.cacheEnabled = false;
        this.cache.clear();
    }

    /**
     * Request a resource, deduplicating in-flight requests
     * @param {string} key - Unique key for this request
     * @param {Function} executor - Async function to execute if not cached/in-flight
     * @param {Object} [options]
     * @param {AbortController} [options.abortController] - Optional abort controller
     * @returns {Promise<*>} The result
     */
    async request(key, executor, options = {}) {
        // Check cache first
        if (this.cacheEnabled && this.cache.has(key)) {
            const cached = this.cache.get(key);
            if (this.cacheTTL === 0 || Date.now() - cached.timestamp < this.cacheTTL) {
                return cached.data;
            }
            // Cache expired
            this.cache.delete(key);
        }
        
        // Check if request already in flight
        if (this.inflight.has(key)) {
            const entry = this.inflight.get(key);
            entry.subscribers++;
            return entry.promise;
        }
        
        // Create new request
        const abortController = options.abortController || null;
        
        const promise = this._execute(key, executor, abortController);
        
        this.inflight.set(key, {
            promise,
            subscribers: 1,
            abortController
        });
        
        return promise;
    }

    /**
     * Execute the request and handle cleanup
     * @private
     */
    async _execute(key, executor, abortController) {
        try {
            const result = await executor(abortController?.signal);
            
            // Cache result
            if (this.cacheEnabled) {
                this._addToCache(key, result);
            }
            
            return result;
        } catch (error) {
            // Re-throw but still clean up
            throw error;
        } finally {
            // Clean up in-flight entry
            this.inflight.delete(key);
        }
    }

    /**
     * Add result to cache, evicting old entries if needed
     * @private
     */
    _addToCache(key, data) {
        // Evict oldest entries if at capacity
        if (this.cache.size >= this.maxCacheSize) {
            const keysToDelete = [];
            let count = 0;
            const targetDelete = Math.floor(this.maxCacheSize * 0.1); // Delete 10%
            
            for (const k of this.cache.keys()) {
                keysToDelete.push(k);
                if (++count >= targetDelete) break;
            }
            
            keysToDelete.forEach(k => this.cache.delete(k));
        }
        
        this.cache.set(key, {
            data,
            timestamp: Date.now()
        });
    }

    /**
     * Cancel a request (subscriber-aware)
     * Only actually aborts if all subscribers have cancelled
     * @param {string} key
     * @returns {boolean} True if actually aborted
     */
    cancel(key) {
        const entry = this.inflight.get(key);
        if (!entry) {
            return false;
        }
        
        entry.subscribers--;
        
        // Only abort if ALL subscribers cancelled
        if (entry.subscribers <= 0) {
            if (entry.abortController) {
                entry.abortController.abort();
            }
            this.inflight.delete(key);
            return true;
        }
        
        return false;
    }

    /**
     * Force cancel a request regardless of subscribers
     * @param {string} key
     */
    forceCancel(key) {
        const entry = this.inflight.get(key);
        if (entry) {
            if (entry.abortController) {
                entry.abortController.abort();
            }
            this.inflight.delete(key);
        }
    }

    /**
     * Cancel all in-flight requests
     */
    cancelAll() {
        for (const [key, entry] of this.inflight) {
            if (entry.abortController) {
                entry.abortController.abort();
            }
        }
        this.inflight.clear();
    }

    /**
     * Check if a request is in flight
     * @param {string} key
     * @returns {boolean}
     */
    isInFlight(key) {
        return this.inflight.has(key);
    }

    /**
     * Check if a result is cached
     * @param {string} key
     * @returns {boolean}
     */
    isCached(key) {
        if (!this.cacheEnabled) return false;
        
        const cached = this.cache.get(key);
        if (!cached) return false;
        
        if (this.cacheTTL > 0 && Date.now() - cached.timestamp >= this.cacheTTL) {
            this.cache.delete(key);
            return false;
        }
        
        return true;
    }

    /**
     * Get cached result directly (if available)
     * @param {string} key
     * @returns {*|null}
     */
    getCached(key) {
        if (!this.isCached(key)) return null;
        return this.cache.get(key).data;
    }

    /**
     * Invalidate a cached entry
     * @param {string} key
     */
    invalidate(key) {
        this.cache.delete(key);
    }

    /**
     * Clear all cached entries
     */
    clearCache() {
        this.cache.clear();
    }

    /**
     * Get statistics
     * @returns {Object}
     */
    getStats() {
        return {
            inflightCount: this.inflight.size,
            cacheSize: this.cache.size,
            cacheEnabled: this.cacheEnabled
        };
    }

    /**
     * Get number of subscribers for an in-flight request
     * @param {string} key
     * @returns {number}
     */
    getSubscriberCount(key) {
        return this.inflight.get(key)?.subscribers ?? 0;
    }
}

export default RequestDeduplicator;