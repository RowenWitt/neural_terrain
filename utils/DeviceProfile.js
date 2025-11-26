/**
 * DeviceProfile - Auto-detect device capabilities and provide performance profiles
 * 
 * Profiles balance quality vs performance based on device capabilities.
 */

/**
 * Performance profile definitions
 */
export const PROFILES = {
    /**
     * Low-end devices (mobile, old laptops, Chromebooks)
     * Focus: Stability over quality
     */
    low: {
        name: 'low',
        maxMemoryMB: 1000,
        maxWorkers: 2,
        maxConcurrentTiles: 2,
        maxQueueLength: 20,
        debounceMs: 1200,
        
        lodLevels: [
            { name: 'far', zoom: 7, resolution: 32, minAltitude: 400, maxAltitude: Infinity },
            { name: 'mid', zoom: 8, resolution: 48, minAltitude: 200, maxAltitude: 400 },
            { name: 'near', zoom: 9, resolution: 64, minAltitude: 0, maxAltitude: 200 }
        ],
        
        maxDetailTiles: 15,
        
        cache: {
            enabled: true,
            maxTiles: 30,        // Keep minimal tiles cached
            maxMemoryMB: 50,     // ~50MB cache limit
            strategy: 'lru'      // Least Recently Used eviction
        },
        
        foveation: {
            enabled: true,
            coneSize: 0.2,      // Aggressive - only center 20%
            edgeDelay: 500
        },
        
        prediction: {
            enabled: true,
            cullMultiplier: 80  // Aggressive cancellation
        },
        
        useWebGPU: false
    },

    /**
     * Mid-range devices (typical laptops, desktops, tablets)
     * Focus: Balanced quality and performance
     */
    medium: {
        name: 'medium',
        maxMemoryMB: 2500,
        maxWorkers: 4,
        maxConcurrentTiles: 4,
        maxQueueLength: 40,
        debounceMs: 800,
        
        lodLevels: [
            { name: 'continental', zoom: 8, resolution: 64, minAltitude: 400, maxAltitude: Infinity },
            { name: 'regional', zoom: 9, resolution: 128, minAltitude: 120, maxAltitude: 400 },
            { name: 'detail', zoom: 10, resolution: 192, minAltitude: 40, maxAltitude: 120 },
            { name: 'ultra-detail', zoom: 11, resolution: 256, minAltitude: 0, maxAltitude: 40 }
        ],
        
        maxDetailTiles: 30,
        maxUltraDetailTiles: 12,
        
        cache: {
            enabled: true,
            maxTiles: 80,        // Moderate cache
            maxMemoryMB: 150,    // ~150MB cache limit
            strategy: 'lru'
        },
        
        foveation: {
            enabled: true,
            coneSize: 0.35,
            edgeDelay: 200,
            ultraDetailConeSize: 0.2
        },
        
        prediction: {
            enabled: true,
            cullMultiplier: 60
        },
        
        useWebGPU: true
    },

    /**
     * High-end devices (gaming PCs, workstations, modern M-series Macs)
     * Focus: Quality with good performance
     */
    high: {
        name: 'high',
        maxMemoryMB: 4000,
        maxWorkers: 8,
        maxConcurrentTiles: 8,
        maxQueueLength: 80,
        debounceMs: 500,
        
        lodLevels: [
            { name: 'continental', zoom: 8, resolution: 96, minAltitude: 400, maxAltitude: Infinity },
            { name: 'regional', zoom: 9, resolution: 192, minAltitude: 200, maxAltitude: 400 },
            { name: 'detail', zoom: 10, resolution: 256, minAltitude: 100, maxAltitude: 200 },
            { name: 'ultra-detail', zoom: 11, resolution: 256, minAltitude: 0, maxAltitude: 100 }
        ],
        
        maxDetailTiles: 50,
        
        cache: {
            enabled: true,
            maxTiles: 150,       // Large cache
            maxMemoryMB: 300,    // ~300MB cache limit
            strategy: 'lru'
        },
        
        foveation: {
            enabled: true,
            coneSize: 0.5,
            edgeDelay: 100
        },
        
        prediction: {
            enabled: true,
            cullMultiplier: 40
        },
        
        useWebGPU: true
    },

    /**
     * Ultra high-end (M4 Pro Max, high-end workstations, gaming rigs)
     * Focus: Maximum quality
     */
    ultra: {
        name: 'ultra',
        maxMemoryMB: 8000,
        maxWorkers: 12,
        maxConcurrentTiles: 12,
        maxQueueLength: 120,
        debounceMs: 300,
        
        lodLevels: [
            { name: 'continental', zoom: 8, resolution: 128, minAltitude: 500, maxAltitude: Infinity },
            { name: 'regional', zoom: 9, resolution: 256, minAltitude: 300, maxAltitude: 500 },
            { name: 'detail', zoom: 10, resolution: 384, minAltitude: 150, maxAltitude: 300 },
            { name: 'ultra-detail', zoom: 11, resolution: 384, minAltitude: 0, maxAltitude: 150 }
        ],
        
        maxDetailTiles: 80,
        
        cache: {
            enabled: true,
            maxTiles: 300,       // Very large cache
            maxMemoryMB: 600,    // ~600MB cache limit
            strategy: 'lru'
        },
        
        foveation: {
            enabled: false
        },
        
        prediction: {
            enabled: true,
            cullMultiplier: 20
        },
        
        useWebGPU: true
    }
};

/**
 * Detect the appropriate profile for the current device
 * @returns {Promise<string>} Profile name ('low', 'medium', 'high', 'ultra')
 */
export async function detectProfile() {
    const capabilities = await detectCapabilities();
    
    // Score-based selection
    let score = 0;
    
    // Memory (navigator.deviceMemory in GB)
    if (capabilities.memory >= 16) score += 3;
    else if (capabilities.memory >= 8) score += 2;
    else if (capabilities.memory >= 4) score += 1;
    
    // CPU cores
    if (capabilities.cores >= 10) score += 3;
    else if (capabilities.cores >= 6) score += 2;
    else if (capabilities.cores >= 4) score += 1;
    
    // GPU capability
    if (capabilities.webgpu) score += 2;
    else if (capabilities.webgl2) score += 1;
    
    // Mobile penalty
    if (capabilities.isMobile) score -= 2;
    
    // Determine profile
    if (score >= 7) return 'ultra';
    if (score >= 5) return 'high';
    if (score >= 2) return 'medium';
    return 'low';
}

/**
 * Detect device capabilities
 * @returns {Promise<Object>} Capabilities object
 */
export async function detectCapabilities() {
    const capabilities = {
        memory: navigator.deviceMemory || 4,  // GB, defaults to 4 if not available
        cores: navigator.hardwareConcurrency || 4,
        webgl: false,
        webgl2: false,
        webgpu: false,
        isMobile: false,
        isLowPower: false,
        gpuVendor: null,
        gpuRenderer: null
    };
    
    // Check mobile
    capabilities.isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i
        .test(navigator.userAgent);
    
    // Check WebGL
    try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl');
        capabilities.webgl = !!gl;
        
        if (gl) {
            const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
            if (debugInfo) {
                capabilities.gpuVendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
                capabilities.gpuRenderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
            }
        }
    } catch (e) {
        // WebGL not available
    }
    
    // Check WebGL2
    try {
        const canvas = document.createElement('canvas');
        capabilities.webgl2 = !!canvas.getContext('webgl2');
    } catch (e) {
        // WebGL2 not available
    }
    
    // Check WebGPU
    if (navigator.gpu) {
        try {
            const adapter = await navigator.gpu.requestAdapter();
            capabilities.webgpu = !!adapter;
            
            if (adapter) {
                // Check for low-power preference
                const features = adapter.features;
                // Could check for specific features here
            }
        } catch (e) {
            // WebGPU not available
        }
    }
    
    // Detect low-power mode (heuristic)
    capabilities.isLowPower = 
        capabilities.isMobile && 
        capabilities.cores <= 4 && 
        capabilities.memory <= 4;
    
    return capabilities;
}

/**
 * Get a profile by name, with optional overrides
 * @param {string} name - Profile name
 * @param {Object} [overrides] - Properties to override
 * @returns {Object} Profile configuration
 */
export function getProfile(name, overrides = {}) {
    const base = PROFILES[name] || PROFILES.medium;
    
    // Deep merge
    const profile = JSON.parse(JSON.stringify(base));
    
    // Apply overrides
    for (const [key, value] of Object.entries(overrides)) {
        if (typeof value === 'object' && !Array.isArray(value) && value !== null) {
            profile[key] = { ...profile[key], ...value };
        } else {
            profile[key] = value;
        }
    }
    
    // Cap workers by hardware concurrency
    const maxCores = navigator.hardwareConcurrency || 4;
    profile.maxWorkers = Math.min(profile.maxWorkers, maxCores);
    
    return profile;
}

/**
 * Create a custom profile by merging base profile with custom settings
 * @param {string} baseName - Base profile name
 * @param {Object} customSettings - Custom settings to merge
 * @returns {Object} Custom profile
 */
export function createCustomProfile(baseName, customSettings) {
    return getProfile(baseName, customSettings);
}

/**
 * Get profile for integration with external resource coordinator
 * Returns reduced settings when resources are constrained
 * @param {string} baseName - Base profile name
 * @param {number} resourceBudget - Available resource budget (0.0 - 1.0)
 * @returns {Object} Adjusted profile
 */
export function getConstrainedProfile(baseName, resourceBudget) {
    const base = PROFILES[baseName] || PROFILES.medium;
    
    // Scale settings based on budget
    const budget = Math.max(0.1, Math.min(1.0, resourceBudget));
    
    return {
        ...base,
        maxConcurrentTiles: Math.max(1, Math.floor(base.maxConcurrentTiles * budget)),
        maxWorkers: Math.max(1, Math.floor(base.maxWorkers * budget)),
        maxDetailTiles: Math.max(5, Math.floor(base.maxDetailTiles * budget)),
        debounceMs: Math.floor(base.debounceMs / budget), // Slower when constrained
        
        // Increase foveation when constrained
        foveation: base.foveation.enabled ? {
            ...base.foveation,
            coneSize: Math.max(0.15, base.foveation.coneSize * budget),
            edgeDelay: Math.floor(base.foveation.edgeDelay / budget)
        } : base.foveation
    };
}

/**
 * Estimate memory usage for a profile at full load
 * @param {Object} profile
 * @returns {{min: number, typical: number, max: number}} Memory estimates in MB
 */
export function estimateMemoryUsage(profile) {
    const bytesPerVertex = 48; // position + color + normal + indices overhead
    const threeJsOverhead = 3; // Approximate multiplier for Three.js objects
    
    let maxMemory = 0;
    let typicalMemory = 0;
    
    for (const level of profile.lodLevels) {
        const verticesPerTile = level.resolution * level.resolution;
        const bytesPerTile = verticesPerTile * bytesPerVertex * threeJsOverhead;
        const mbPerTile = bytesPerTile / (1024 * 1024);
        
        // Max assumes all detail tiles at highest resolution
        maxMemory = Math.max(maxMemory, profile.maxDetailTiles * mbPerTile);
        
        // Typical assumes ~60% tile loading
        typicalMemory += (profile.maxDetailTiles * 0.6) * mbPerTile;
    }
    
    return {
        min: Math.floor(maxMemory * 0.3),
        typical: Math.floor(typicalMemory),
        max: Math.floor(maxMemory)
    };
}

export default {
    PROFILES,
    detectProfile,
    detectCapabilities,
    getProfile,
    createCustomProfile,
    getConstrainedProfile,
    estimateMemoryUsage
};