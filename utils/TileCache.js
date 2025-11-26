/**
 * TileCache - LRU cache for generated tile data
 * 
 * Stores tile elevation data to avoid regeneration when zooming back to a level.
 * Uses Least Recently Used (LRU) eviction when cache is full.
 */

export class TileCache {
    /**
     * @param {Object} options
     * @param {boolean} [options.enabled=true] - Whether caching is enabled
     * @param {number} [options.maxTiles=100] - Maximum number of tiles to cache
     * @param {number} [options.maxMemoryMB=200] - Maximum memory usage in MB
     * @param {string} [options.strategy='lru'] - Eviction strategy ('lru' or 'none')
     * @param {Object} [options.logger] - Logger instance
     */
    constructor(options = {}) {
        this.enabled = options.enabled !== false;
        this.maxTiles = options.maxTiles || 100;
        this.maxMemoryMB = options.maxMemoryMB || 200;
        this.strategy = options.strategy || 'lru';
        this.log = options.logger || console;
        
        // Cache storage: key -> { data, timestamp, size, accessCount }
        this.cache = new Map();
        
        // Track memory usage
        this.currentMemoryBytes = 0;
        
        // Stats
        this.stats = {
            hits: 0,
            misses: 0,
            evictions: 0
        };
        
        if (this.log.debug) {
            this.log.debug(`TileCache: ${this.enabled ? 'enabled' : 'disabled'} (max ${this.maxTiles} tiles, ${this.maxMemoryMB}MB)`);
        }
    }

    /**
     * Get a tile from cache
     * @param {string} key - Tile key (e.g., "82,197,9,norcal")
     * @returns {Object|null} Cached tile data or null if not found
     */
    get(key) {
        if (!this.enabled) return null;
        
        const entry = this.cache.get(key);
        if (!entry) {
            this.stats.misses++;
            return null;
        }
        
        // Update access time for LRU
        entry.timestamp = Date.now();
        entry.accessCount++;
        
        this.stats.hits++;
        return entry.data;
    }

    /**
     * Store a tile in cache
     * @param {string} key - Tile key
     * @param {Object} tileData - Tile data to cache (must have elevations array)
     */
    set(key, tileData) {
        if (!this.enabled) return;
        
        // Calculate size of this entry
        const size = this._estimateSize(tileData);
        
        // Check if we need to evict entries
        while (this._shouldEvict(size)) {
            this._evictOne();
        }
        
        // If single tile is too large, don't cache it
        if (size > this.maxMemoryMB * 1024 * 1024 * 0.25) {
            this._log('verbose', `Skipping ${key} - too large (${(size / 1024 / 1024).toFixed(1)}MB)`);
            return;
        }
        
        // Store entry
        this.cache.set(key, {
            data: tileData,
            timestamp: Date.now(),
            size,
            accessCount: 1
        });
        
        this.currentMemoryBytes += size;
    }

    /**
     * Check if a tile is cached
     * @param {string} key - Tile key
     * @returns {boolean}
     */
    has(key) {
        return this.enabled && this.cache.has(key);
    }

    /**
     * Remove a tile from cache
     * @param {string} key - Tile key
     */
    delete(key) {
        const entry = this.cache.get(key);
        if (entry) {
            this.currentMemoryBytes -= entry.size;
            this.cache.delete(key);
        }
    }

    /**
     * Clear all cached tiles
     */
    clear() {
        this.cache.clear();
        this.currentMemoryBytes = 0;
        this._log('debug', 'Cleared');
    }

    /**
     * Clear cached tiles at a specific zoom level
     * @param {number} zoom - Zoom level to clear
     */
    clearZoom(zoom) {
        let cleared = 0;
        for (const [key, entry] of this.cache.entries()) {
            // Parse zoom from key (format: "modelId:z/x/y")
            const match = key.match(/:(\d+)\//);
            if (match && parseInt(match[1]) === zoom) {
                this.currentMemoryBytes -= entry.size;
                this.cache.delete(key);
                cleared++;
            }
        }
        if (cleared > 0) {
            this._log('verbose', `Cleared ${cleared} tiles at z${zoom}`);
        }
    }

    /**
     * Enable or disable caching
     * @param {boolean} enabled
     */
    setEnabled(enabled) {
        this.enabled = enabled;
        if (!enabled) {
            this.clear();
        }
        this._log('info', enabled ? 'enabled' : 'disabled');
    }

    /**
     * Get cache statistics
     * @returns {Object}
     */
    getStats() {
        const hitRate = this.stats.hits + this.stats.misses > 0
            ? (this.stats.hits / (this.stats.hits + this.stats.misses) * 100).toFixed(1)
            : 0;
            
        return {
            tiles: this.cache.size,
            maxTiles: this.maxTiles,
            memoryMB: (this.currentMemoryBytes / 1024 / 1024).toFixed(1),
            maxMemoryMB: this.maxMemoryMB,
            hits: this.stats.hits,
            misses: this.stats.misses,
            hitRate: `${hitRate}%`,
            evictions: this.stats.evictions
        };
    }

    /**
     * Log cache status
     */
    logStatus() {
        const stats = this.getStats();
        this._log('info', `${stats.tiles}/${stats.maxTiles} tiles, ${stats.memoryMB}/${stats.maxMemoryMB}MB, hit rate: ${stats.hitRate}`);
    }
    
    /**
     * Internal logging helper
     * @private
     */
    _log(level, message) {
        const prefix = '🗄️ TileCache:';
        if (this.log[level]) {
            this.log[level](`${prefix} ${message}`);
        } else if (this.log.log) {
            this.log.log(`${prefix} ${message}`);
        }
    }

    /**
     * Check if we should evict entries to make room
     * @private
     */
    _shouldEvict(newEntrySize) {
        if (this.cache.size >= this.maxTiles) return true;
        if (this.currentMemoryBytes + newEntrySize > this.maxMemoryMB * 1024 * 1024) return true;
        return false;
    }

    /**
     * Evict one entry based on strategy
     * @private
     */
    _evictOne() {
        if (this.cache.size === 0) return;
        
        let evictKey = null;
        
        if (this.strategy === 'lru') {
            // Find least recently used entry
            let oldestTime = Infinity;
            for (const [key, entry] of this.cache.entries()) {
                if (entry.timestamp < oldestTime) {
                    oldestTime = entry.timestamp;
                    evictKey = key;
                }
            }
        } else {
            // Default: evict first entry
            evictKey = this.cache.keys().next().value;
        }
        
        if (evictKey) {
            const entry = this.cache.get(evictKey);
            this.currentMemoryBytes -= entry.size;
            this.cache.delete(evictKey);
            this.stats.evictions++;
        }
    }

    /**
     * Estimate memory size of tile data
     * @private
     */
    _estimateSize(tileData) {
        let size = 0;
        
        // Elevations array (Float32Array = 4 bytes per element)
        if (tileData.elevations) {
            size += tileData.elevations.length * 4;
        }
        
        // Bounds object (~100 bytes overhead)
        size += 100;
        
        // Metadata (~200 bytes overhead)
        size += 200;
        
        return size;
    }
}

export default TileCache;