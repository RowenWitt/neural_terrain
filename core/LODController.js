/**
 * LODController - Manages Level of Detail transitions based on camera distance
 * 
 * Features:
 * - Multiple LOD levels with configurable thresholds
 * - Hysteresis to prevent rapid switching at boundaries
 * - Callback system for LOD change events
 */

/**
 * @typedef {Object} LODLevel
 * @property {string} name - Level name (e.g., 'continental', 'regional', 'detail')
 * @property {number} zoom - Tile zoom level
 * @property {number} resolution - Tile resolution (vertices per side)
 * @property {number} minAltitude - Minimum altitude in km (inclusive)
 * @property {number} maxAltitude - Maximum altitude in km (exclusive, Infinity for highest)
 */

/**
 * Default LOD configuration
 */
export const DEFAULT_LOD_LEVELS = [
    {
        name: 'continental',
        zoom: 8,
        resolution: 64,
        minAltitude: 300,
        maxAltitude: Infinity
    },
    {
        name: 'regional', 
        zoom: 9,
        resolution: 128,
        minAltitude: 150,
        maxAltitude: 300
    },
    {
        name: 'detail',
        zoom: 10,
        resolution: 256,
        minAltitude: 0,
        maxAltitude: 150
    }
];

export class LODController {
    /**
     * @param {Object} options
     * @param {LODLevel[]} [options.levels] - LOD level configuration
     * @param {number} [options.hysteresis] - Hysteresis buffer as fraction (0.0-1.0)
     * @param {Function} [options.onLODChange] - Callback when LOD changes
     * @param {Object} [options.logger] - Logger instance
     */
    constructor(options = {}) {
        this.levels = options.levels || [...DEFAULT_LOD_LEVELS];
        this.hysteresisRatio = options.hysteresis ?? 0.10;
        this.onLODChange = options.onLODChange || null;
        this.log = options.logger || null;
        
        // Sort levels by minAltitude (ascending)
        this.levels.sort((a, b) => a.minAltitude - b.minAltitude);
        
        // Current state
        this.currentLevel = null;
        this.lastAltitude = null;
        
        // Initialize to highest altitude level
        this._initializeLevel();
    }

    /**
     * Initialize to appropriate level (called once at startup)
     * @private
     */
    _initializeLevel() {
        // Start at highest altitude level (last in sorted array)
        this.currentLevel = this.levels[this.levels.length - 1];
    }

    /**
     * Update LOD based on camera position
     * @param {THREE.Camera} camera - Three.js camera
     * @param {THREE.Vector3} target - Orbit target (center of view)
     * @returns {boolean} True if LOD changed
     */
    update(camera, target) {
        // Calculate distance from camera to orbit target
        const altitude = camera.position.distanceTo(target);
        this.lastAltitude = altitude;
        
        const newLevel = this._getLevelForAltitude(altitude);
        
        // Debug: log level detection periodically
        if (this.log && (!this._lastDebugTime || Date.now() - this._lastDebugTime > 1000)) {
            this._lastDebugTime = Date.now();
            this.log.verbose(`[LOD] altitude=${altitude.toFixed(0)}km, current=${this.currentLevel?.name}, detected=${newLevel?.name || 'same'}`);
        }
        
        if (newLevel && newLevel !== this.currentLevel) {
            const oldLevel = this.currentLevel;
            this.currentLevel = newLevel;
            
            if (this.log) {
                this.log.debug(`[LOD] CHANGE: ${oldLevel?.name} → ${newLevel.name}`);
            }
            
            // Fire callback
            if (this.onLODChange) {
                this.onLODChange({
                    oldLevel,
                    newLevel,
                    altitude
                });
            }
            
            return true;
        }
        
        return false;
    }

    /**
     * Get the appropriate LOD level for a given altitude, accounting for hysteresis
     * @private
     * @param {number} altitude - Camera altitude in km
     * @returns {LODLevel|null} The appropriate level, or null if no change needed
     */
    _getLevelForAltitude(altitude) {
        // Find the base level (without hysteresis)
        let baseLevel = null;
        for (const level of this.levels) {
            if (altitude >= level.minAltitude && altitude < level.maxAltitude) {
                baseLevel = level;
                break;
            }
        }
        
        // Fallback to continental if above all levels
        if (!baseLevel) {
            baseLevel = this.levels[this.levels.length - 1];
        }
        
        // If no current level, just return the base level
        if (!this.currentLevel) {
            return baseLevel;
        }
        
        // If same as current, no change
        if (baseLevel === this.currentLevel) {
            return null;
        }
        
        // Apply hysteresis - only switch if we've moved beyond the buffer
        const buffer = this._calculateHysteresisBuffer(this.currentLevel);
        const currentMin = this.currentLevel.minAltitude;
        const currentMax = this.currentLevel.maxAltitude;
        
        // Check if we're still within hysteresis buffer
        const minWithBuffer = Math.max(0, currentMin - buffer);
        const maxWithBuffer = currentMax === Infinity ? Infinity : currentMax + buffer;
        
        if (altitude >= minWithBuffer && altitude < maxWithBuffer) {
            // Debug: log when hysteresis blocks a change
            if (this.log && (!this._lastHystDebug || Date.now() - this._lastHystDebug > 2000)) {
                this._lastHystDebug = Date.now();
                this.log.verbose(`[LOD] Hysteresis blocking: alt=${altitude.toFixed(0)}, buffer=[${minWithBuffer.toFixed(0)}, ${maxWithBuffer.toFixed(0)}], would be ${baseLevel.name}`);
            }
            return null; // Still within buffer, don't switch
        }
        
        return baseLevel;
    }

    /**
     * Calculate hysteresis buffer for a level
     * @private
     * @param {LODLevel} level
     * @returns {number} Buffer in km
     */
    _calculateHysteresisBuffer(level) {
        const range = level.maxAltitude - level.minAltitude;
        
        // Handle infinite range (continental level)
        if (!isFinite(range)) {
            return 30; // Fixed 30km buffer for open-ended ranges
        }
        
        return range * this.hysteresisRatio;
    }

    /**
     * Get the current LOD level
     * @returns {LODLevel}
     */
    getCurrentLevel() {
        return this.currentLevel;
    }

    /**
     * Get all LOD levels
     * @returns {LODLevel[]}
     */
    getLevels() {
        return [...this.levels];
    }

    /**
     * Get the current zoom level
     * @returns {number}
     */
    getCurrentZoom() {
        return this.currentLevel?.zoom ?? this.levels[0].zoom;
    }

    /**
     * Get the current resolution
     * @returns {number}
     */
    getCurrentResolution() {
        return this.currentLevel?.resolution ?? this.levels[0].resolution;
    }

    /**
     * Set LOD levels dynamically (e.g., based on device profile)
     * @param {LODLevel[]} levels
     */
    setLevels(levels) {
        this.levels = [...levels];
        this.levels.sort((a, b) => a.minAltitude - b.minAltitude);
        
        // Re-evaluate current level
        if (this.lastAltitude !== null) {
            const newLevel = this._getLevelForAltitude(this.lastAltitude);
            if (newLevel) {
                this.currentLevel = newLevel;
            }
        }
    }

    /**
     * Force a specific LOD level (for debugging/testing)
     * @param {string} levelName - Name of the level to force
     * @returns {boolean} True if level was found and set
     */
    forceLevel(levelName) {
        const level = this.levels.find(l => l.name === levelName);
        if (level) {
            const oldLevel = this.currentLevel;
            this.currentLevel = level;
            
            if (this.onLODChange && oldLevel !== level) {
                this.onLODChange({
                    oldLevel,
                    newLevel: level,
                    altitude: this.lastAltitude,
                    forced: true
                });
            }
            return true;
        }
        return false;
    }

    /**
     * Get level by name
     * @param {string} name
     * @returns {LODLevel|undefined}
     */
    getLevelByName(name) {
        return this.levels.find(l => l.name === name);
    }

    /**
     * Get level by zoom
     * @param {number} zoom
     * @returns {LODLevel|undefined}
     */
    getLevelByZoom(zoom) {
        return this.levels.find(l => l.zoom === zoom);
    }

    /**
     * Estimate memory usage for a level (rough calculation)
     * @param {LODLevel} level
     * @param {number} tileCount
     * @returns {number} Estimated memory in MB
     */
    estimateMemoryUsage(level, tileCount) {
        // Per vertex: position (3 floats) + color (3 floats) + normal (3 floats) = 36 bytes
        // Plus indices, overhead, etc. ~= 48 bytes per vertex
        const verticesPerTile = level.resolution * level.resolution;
        const bytesPerTile = verticesPerTile * 48;
        const bytesTotal = bytesPerTile * tileCount;
        
        // Three.js overhead multiplier
        const overheadMultiplier = 3;
        
        return (bytesTotal * overheadMultiplier) / (1024 * 1024);
    }
}

export default LODController;