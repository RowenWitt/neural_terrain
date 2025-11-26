/**
 * NeuralTerrain - Main public API for neural terrain rendering
 * 
 * VERSION: 2.0.0-progress-tracking
 * 
 * A drop-in Three.js terrain system powered by neural networks.
 * 
 * @example Basic usage
 * ```javascript
 * import { NeuralTerrain } from 'neural-terrain';
 * 
 * const terrain = new NeuralTerrain({
 *     models: [{
 *         id: 'california',
 *         modelUrl: './california.onnx',
 *         configUrl: './california_config.json'
 *     }],
 *     profile: 'auto'
 * });
 * 
 * await terrain.initialize();
 * scene.add(terrain.getGroup());
 * 
 * // In render loop
 * terrain.update(camera, { target: controls.target });
 * ```
 * 
 * @example Custom profile
 * ```javascript
 * const terrain = new NeuralTerrain({
 *     models: [...],
 *     profile: 'medium',
 *     profileOverrides: {
 *         maxWorkers: 8,
 *         lodLevels: [
 *             { name: 'far', zoom: 8, resolution: 64, minAltitude: 400, maxAltitude: Infinity },
 *             { name: 'near', zoom: 9, resolution: 128, minAltitude: 0, maxAltitude: 400 }
 *         ],
 *         cache: { maxTiles: 100, maxMemoryMB: 200 }
 *     }
 * });
 * ```
 */

import { LODController, DEFAULT_LOD_LEVELS } from './core/LODController.js';
import { MeshFactory, COLOR_MAPS } from './core/MeshFactory.js';
import { TileCoordinates } from './utils/TileCoordinates.js';
import { TileCache } from './utils/TileCache.js';
import { Logger } from './utils/Logger.js';
import { PriorityQueue } from './scheduling/PriorityQueue.js';
import { RequestDeduplicator } from './scheduling/RequestDeduplicator.js';
import { detectProfile, getProfile, PROFILES } from './utils/DeviceProfile.js';
import { ProgressTracker, ProgressStage } from './core/ProgressTracker.js';
import { NetworkError, ModelError, classifyError } from './core/Errors.js';
import { fetchJsonWithRetry } from './core/RetryUtils.js';

/**
 * @typedef {Object} ModelConfig
 * @property {string} id - Unique identifier for this model
 * @property {string} modelUrl - URL to the ONNX model file (.onnx)
 * @property {string} configUrl - URL to the model configuration JSON
 * @property {Object} [bounds] - Geographic bounds {north, south, east, west} in degrees
 * @property {number} [priority=0] - Priority when multiple models overlap (higher = preferred)
 * @property {string} [layer] - Optional layer name for organizing models
 */

/**
 * @typedef {Object} LODLevel
 * @property {string} name - Human-readable name for this LOD level
 * @property {number} zoom - Tile zoom level (8-11 typical range)
 * @property {number} resolution - Vertex resolution (e.g., 64 = 64x64 vertices)
 * @property {number} minAltitude - Minimum camera altitude in meters for this LOD
 * @property {number} maxAltitude - Maximum camera altitude in meters for this LOD
 */

/**
 * @typedef {Object} ProfileOverrides
 * @property {number} [maxWorkers] - Number of worker threads (1-16, default: 8)
 * @property {LODLevel[]} [lodLevels] - Custom LOD level configurations
 * @property {number} [maxConcurrentTiles] - Max tiles generating simultaneously (1-20, default: 8)
 * @property {Object} [cache] - Cache configuration
 * @property {boolean} [cache.enabled=true] - Enable tile caching
 * @property {number} [cache.maxTiles=100] - Maximum cached tiles
 * @property {number} [cache.maxMemoryMB=200] - Maximum cache memory in MB
 * @property {Object} [foveation] - Foveation settings for prioritizing visible tiles
 * @property {boolean} [foveation.enabled=true] - Enable foveation
 * @property {number} [foveation.innerRadius=50] - Radius for highest priority (meters)
 * @property {number} [foveation.outerRadius=200] - Radius for normal priority (meters)
 */

/**
 * @typedef {Object} ProgressInfo
 * @property {string} stage - Current stage: 'initializing' | 'loading-models' | 'generating-tiles' | 'complete' | 'error'
 * @property {number} progress - Overall progress percentage (0-100)
 * @property {number} modelsToLoad - Total number of models to load
 * @property {number} modelsLoaded - Number of models loaded so far
 * @property {string|null} currentModelId - ID of model currently being loaded
 * @property {number} tilesToGenerate - Total tiles to generate in current batch
 * @property {number} tilesGenerated - Tiles generated so far
 * @property {number} tilesInProgress - Tiles currently being generated
 * @property {number} elapsedTime - Milliseconds since initialization started
 * @property {number} stageTime - Milliseconds in current stage
 * @property {number|null} estimatedTimeRemaining - Estimated milliseconds remaining (null if unknown)
 */

/**
 * @typedef {Object} NeuralTerrainOptions
 * @property {ModelConfig[]} models - Array of model configurations (required, min 1)
 * @property {string} [profile='auto'] - Performance profile: 'auto' | 'low' | 'medium' | 'high' | 'ultra'
 * @property {ProfileOverrides} [profileOverrides] - Override specific profile settings
 * @property {string|boolean} [useWebGPU='auto'] - WebGPU preference: 'auto' | true | false
 * @property {string|boolean} [debug='info'] - Log level: 'none' | 'error' | 'warn' | 'info' | 'debug' | 'verbose' or boolean
 * @property {Function} [onProgress] - Progress callback: (progressInfo: ProgressInfo) => void
 * @property {Function} [onTileLoad] - Tile load callback: (tile: {x, y, z}, modelId: string) => void
 * @property {Function} [onTileError] - Tile error callback: (error: Error) => void
 * @property {Function} [onLODChange] - LOD change callback: (event: {oldLevel, newLevel, altitude}) => void
 * @property {Object} [THREE] - Three.js reference (auto-detected if global, required for ES6 modules)
 * @property {Object} [resourceCoordinator] - External resource coordinator (advanced)
 * @property {string} [priority='normal'] - Priority for resource coordinator: 'low' | 'normal' | 'high'
 */

/**
 * Neural Terrain Rendering System
 * 
 * A high-performance terrain rendering system powered by neural networks.
 * Generates detailed 3D terrain meshes in real-time using ONNX models with
 * WebGPU acceleration (2-3x faster) and automatic WASM fallback.
 * 
 * @class
 * @example
 * // Basic usage
 * import * as THREE from 'three';
 * import { NeuralTerrain } from 'neural-terrain';
 * 
 * const terrain = new NeuralTerrain({
 *     THREE: THREE,
 *     models: [{
 *         id: 'california',
 *         modelUrl: './california.onnx',
 *         configUrl: './california_config.json'
 *     }],
 *     profile: 'auto',
 *     onProgress: (progress) => {
 *         console.log(`${progress.stage}: ${progress.progress}%`);
 *         updateLoadingBar(progress.progress);
 *     }
 * });
 * 
 * await terrain.initialize();
 * scene.add(terrain.getGroup());
 * 
 * // In render loop
 * function animate() {
 *     terrain.update(camera, { target: controls.target });
 *     renderer.render(scene, camera);
 *     requestAnimationFrame(animate);
 * }
 * 
 * @example
 * // Multi-model setup with custom LOD
 * const terrain = new NeuralTerrain({
 *     THREE: THREE,
 *     models: [
 *         {
 *             id: 'north-california',
 *             modelUrl: './norcal.onnx',
 *             configUrl: './norcal_config.json',
 *             priority: 1
 *         },
 *         {
 *             id: 'south-california',
 *             modelUrl: './socal.onnx',
 *             configUrl: './socal_config.json',
 *             priority: 0
 *         }
 *     ],
 *     profile: 'high',
 *     profileOverrides: {
 *         lodLevels: [
 *             { name: 'far', zoom: 8, resolution: 64, minAltitude: 400, maxAltitude: Infinity },
 *             { name: 'mid', zoom: 9, resolution: 128, minAltitude: 100, maxAltitude: 400 },
 *             { name: 'near', zoom: 10, resolution: 192, minAltitude: 0, maxAltitude: 100 }
 *         ],
 *         cache: { maxTiles: 200, maxMemoryMB: 400 }
 *     },
 *     useWebGPU: 'auto',
 *     debug: 'info'
 * });
 */

export class NeuralTerrain {
    /**
     * Create a new NeuralTerrain instance
     * 
     * @param {NeuralTerrainOptions} options - Configuration options
     * @throws {Error} If no models provided or THREE.js not found
     */
    constructor(options = {}) {
        console.log('🏔️ NeuralTerrain v2.0.0-progress-tracking loading...');
        
        // Validate required options
        if (!options.models || options.models.length === 0) {
            throw new Error('NeuralTerrain: At least one model configuration is required');
        }
        
        // Store options
        this.options = options;
        this.models = new Map();          // modelId -> loaded model data
        this.modelConfigs = new Map();    // modelId -> config from JSON
        
        // Three.js reference
        this.THREE = options.THREE || (typeof THREE !== 'undefined' ? THREE : null);
        if (!this.THREE) {
            throw new Error('NeuralTerrain: THREE.js not found. Pass THREE in options or ensure it is globally available.');
        }
        
        // Initialize logger
        const logLevel = this._parseLogLevel(options.debug);
        this.log = new Logger({ level: logLevel, prefix: '🏔️' });
        
        // WebGPU preference
        this.useWebGPU = options.useWebGPU !== undefined ? options.useWebGPU : 'auto';
        
        // State
        this.initialized = false;
        this.currentZoom = null;
        this.profile = null;
        
        // Map projection settings
        this.useWebMercator = options.useWebMercator !== false; // Default to true
        this.mercatorScale = options.mercatorScale ?? 0.001;    // Default meters to km
        
        // Components (initialized in initialize())
        this.tileGroup = null;
        this.lodController = null;
        this.meshFactory = null;
        this.priorityQueue = null;
        this.deduplicator = null;
        this.tileGenerator = null;  // Shared TileGenerator instance
        this.tileCache = null;  // Tile data cache
        
        // Tile management
        this.loadedTiles = new Map();     // tileKey -> { mesh, modelId, lastUsed }
        this.loadingTiles = new Map();    // tileKey -> { promise, abortController }
        this.generationContext = null;
        
        // Callbacks
        this.onTileLoad = options.onTileLoad || null;
        this.onTileError = options.onTileError || null;
        this.onLODChange = options.onLODChange || null;
        this.onProgress = options.onProgress || null;
        
        // Progress tracking
        this.progressTracker = new ProgressTracker(this.onProgress);
        
        // Resource coordination
        this.resourceCoordinator = options.resourceCoordinator || null;
        this.priority = options.priority || 'normal';
        
        // Frame tracking for smart cancellation and foveation
        this.lastCameraPosition = null;
        this.lastTarget = null;
        this.cameraVelocity = { x: 0, y: 0, z: 0 };
        this.lastUpdateTime = 0;
        this._reloadTimeout = null;
        this._transitionId = 0;
        this._transitionInProgress = false;
        this._pendingTransition = null;
    }

    /**
     * Parse debug option into log level
     * @private
     */
    _parseLogLevel(debug) {
        if (debug === true) return 'debug';
        if (debug === false) return 'warn';
        if (typeof debug === 'string') return debug;
        return 'info';  // default
    }

    /**
     * Validate profile overrides
     * @private
     */
    _validateProfileOverrides(overrides) {
        // Validate LOD levels if provided
        if (overrides.lodLevels) {
            if (!Array.isArray(overrides.lodLevels)) {
                throw new Error('profileOverrides.lodLevels must be an array');
            }
            
            for (const level of overrides.lodLevels) {
                if (!level.name || !level.zoom || !level.resolution) {
                    throw new Error('Each LOD level must have name, zoom, and resolution');
                }
                if (typeof level.zoom !== 'number' || level.zoom < 0) {
                    throw new Error(`LOD level "${level.name}": zoom must be a positive number`);
                }
                if (typeof level.resolution !== 'number' || level.resolution < 16) {
                    throw new Error(`LOD level "${level.name}": resolution must be >= 16`);
                }
                if (typeof level.minAltitude !== 'number' || level.minAltitude < 0) {
                    throw new Error(`LOD level "${level.name}": minAltitude must be >= 0`);
                }
                if (typeof level.maxAltitude !== 'number' || level.maxAltitude <= level.minAltitude) {
                    throw new Error(`LOD level "${level.name}": maxAltitude must be > minAltitude`);
                }
            }
            
            // Warn about potential issues
            if (overrides.lodLevels.length > 5) {
                this.log.warn(`profileOverrides: ${overrides.lodLevels.length} LOD levels may impact performance`);
            }
        }
        
        // Validate numeric settings
        const numericFields = {
            maxWorkers: { min: 1, max: 32 },
            maxConcurrentTiles: { min: 1, max: 64 },
            maxDetailTiles: { min: 1, max: 200 },
            maxMemoryMB: { min: 100, max: 16000 }
        };
        
        for (const [field, limits] of Object.entries(numericFields)) {
            if (field in overrides) {
                const value = overrides[field];
                if (typeof value !== 'number' || value < limits.min || value > limits.max) {
                    throw new Error(`profileOverrides.${field} must be between ${limits.min} and ${limits.max}`);
                }
            }
        }
        
        // Validate cache config
        if (overrides.cache) {
            if (typeof overrides.cache !== 'object') {
                throw new Error('profileOverrides.cache must be an object');
            }
            if ('maxTiles' in overrides.cache) {
                if (typeof overrides.cache.maxTiles !== 'number' || overrides.cache.maxTiles < 1) {
                    throw new Error('profileOverrides.cache.maxTiles must be >= 1');
                }
            }
            if ('maxMemoryMB' in overrides.cache) {
                if (typeof overrides.cache.maxMemoryMB !== 'number' || overrides.cache.maxMemoryMB < 10) {
                    throw new Error('profileOverrides.cache.maxMemoryMB must be >= 10');
                }
            }
        }
    }

    /**
     * Initialize the terrain system
     * 
     * Performs the following operations:
     * 1. Detects device capabilities and applies performance profile
     * 2. Creates worker pool for parallel tile generation
     * 3. Loads and validates all model configurations
     * 4. Initializes LOD controller and mesh factory
     * 5. Generates initial set of terrain tiles
     * 
     * Progress is reported via the onProgress callback with detailed information
     * about each stage.
     * 
     * @async
     * @returns {Promise<void>} Resolves when initialization is complete
     * @throws {NetworkError} If model files cannot be fetched
     * @throws {ModelError} If model files are invalid or corrupted
     * @throws {ConfigError} If configuration is invalid
     * @throws {GPUError} If WebGPU is forced but unavailable
     * 
     * @example
     * try {
     *     await terrain.initialize();
     *     console.log('Terrain ready!');
     *     scene.add(terrain.getGroup());
     * } catch (error) {
     *     console.error('Failed to initialize:', error.message);
     *     if (error.getSuggestion) {
     *         console.error('Suggestion:', error.getSuggestion());
     *     }
     * }
     */
    async initialize() {
        if (this.initialized) {
            this.log.warn('Already initialized');
            return;
        }
        
        try {
            this.log.info('Initializing...');
            this.progressTracker.startInitialization();
            
            // Get profile overrides (support both new and old names)
            const overrides = this.options.profileOverrides || this.options.config || {};
            
            // Validate overrides if provided
            if (Object.keys(overrides).length > 0) {
                this._validateProfileOverrides(overrides);
            }
            
            // Detect or set profile with overrides
            if (this.options.profile === 'auto' || !this.options.profile) {
                const detectedProfile = await detectProfile();
                this.profile = getProfile(detectedProfile, overrides);
                this.log.info(`Profile: ${detectedProfile} (auto-detected)${Object.keys(overrides).length > 0 ? ' with overrides' : ''}`);
            } else {
                this.profile = getProfile(this.options.profile, overrides);
                this.log.info(`Profile: ${this.options.profile}${Object.keys(overrides).length > 0 ? ' with overrides' : ''}`);
            }
            
            // Initialize Three.js group
            this.tileGroup = new this.THREE.Group();
            this.tileGroup.name = 'NeuralTerrain';
            
            // Initialize LOD controller
            this.lodController = new LODController({
                levels: this.profile.lodLevels,
                hysteresis: 0.10,
                onLODChange: (event) => this._handleLODChange(event),
                logger: this.log
            });
            
            // Initialize mesh factory
            this.meshFactory = new MeshFactory({
                verticalExaggeration: 10,
                colorMap: 'terrain',
                THREE: this.THREE,
                useWebMercator: this.useWebMercator,
                mercatorScale: this.mercatorScale
            });
            
            // Initialize scheduling
            this.priorityQueue = new PriorityQueue();
            this.priorityQueue.setItemIdExtractor(item => item.key);
            
            this.deduplicator = new RequestDeduplicator();
            this.deduplicator.enableCache({ maxSize: 500 });
            
            // Initialize tile cache based on profile
            const cacheConfig = this.profile.cache || { enabled: true, maxTiles: 100, maxMemoryMB: 200 };
            this.tileCache = new TileCache({ ...cacheConfig, logger: this.log });
            
            // Load models (with progress tracking)
            this.progressTracker.startModelLoading(this.options.models.length);
            await this._loadModels();
            
            // Calculate global reference bounds (union of all models)
            // This ensures all models use the same coordinate system
            this._globalBounds = this._getUnionBounds();
            this.log.debug(`Global bounds: N${this._globalBounds.north} S${this._globalBounds.south} E${this._globalBounds.east} W${this._globalBounds.west}`);
            
            // Set initial zoom
            this.currentZoom = this.lodController.getCurrentZoom();
            
            this.initialized = true;
            this.log.info('Ready');
            
            // Load initial tiles at current LOD (with progress tracking)
            this.log.debug(`Loading initial tiles at z${this.currentZoom}`);
            await this._loadZoomLevel(this.currentZoom);
            
            // Mark as complete
            this.progressTracker.complete();
            
        } catch (error) {
            // Classify and report error
            const terrainError = classifyError(error, {
                stage: 'initialization'
            });
            
            this.log.error('Initialization failed:', terrainError.message);
            if (terrainError.getSuggestion) {
                this.log.error('Suggestion:', terrainError.getSuggestion());
            }
            
            this.progressTracker.error(terrainError);
            
            // Report to error callback
            if (this.onTileError) {
                this.onTileError(terrainError);
            }
            
            throw terrainError;
        }
    }

    /**
     * Load all configured models
     * @private
     */
    async _loadModels() {
        const { TileGenerator } = await this._importTileGenerator();
        
        // Create ONE shared TileGenerator for all models
        this.tileGenerator = new TileGenerator({
            workerCount: this.profile.maxWorkers,
            useWebGPU: this.useWebGPU,  // Pass WebGPU preference
            logger: this.log
        });
        
        await this.tileGenerator.initialize();
        
        // Register all models with the shared generator
        let modelsLoaded = 0;
        
        for (const modelConfig of this.options.models) {
            try {
                this.log.debug(`Loading model: ${modelConfig.id}`);
                this.progressTracker.updateModelProgress(modelConfig.id);
                
                // Load model config JSON with retry
                const config = await fetchJsonWithRetry(modelConfig.configUrl, {
                    maxAttempts: 3,
                    timeout: 30000,
                    onRetry: (attempt, maxAttempts, delay, error) => {
                        this.log.warn(`Retrying config fetch for ${modelConfig.id} (attempt ${attempt}/${maxAttempts})`);
                    }
                });
                
                this.modelConfigs.set(modelConfig.id, config);
                
                // Register model with shared generator (doesn't load into workers yet)
                this.tileGenerator.registerModel(
                    modelConfig.id,
                    modelConfig.modelUrl,
                    modelConfig.configUrl,
                    config
                );
                
                // Normalize bounds to { north, south, east, west } format
                // Use bounds from modelConfig if provided, otherwise from config file
                const rawBounds = modelConfig.bounds || config.training_bounds || config.bounds;
                const bounds = this._normalizeBounds(rawBounds);
                
                this.models.set(modelConfig.id, {
                    config,
                    modelConfig,
                    bounds
                });
                
                modelsLoaded++;
                this.progressTracker.updateModelProgress(modelConfig.id, modelsLoaded);
                
                this.log.info(`Model ${modelConfig.id} loaded`);
                this.log.debug(`Bounds: N${bounds.north} S${bounds.south} E${bounds.east} W${bounds.west}`);
                
            } catch (error) {
                // Classify error and add context
                const modelError = classifyError(error, {
                    modelId: modelConfig.id,
                    url: modelConfig.configUrl,
                    stage: 'fetch'
                });
                
                this.log.error(`Failed to load model ${modelConfig.id}:`, modelError.message);
                if (modelError.getSuggestion) {
                    this.log.error('Suggestion:', modelError.getSuggestion());
                }
                
                throw modelError;
            }
        }
        
        // Log backend summary
        const backendStats = this.tileGenerator.getBackendStats();
        if (backendStats.webgpu > 0) {
            this.log.info(`Workers: ${backendStats.webgpu} WebGPU, ${backendStats.wasm} WASM`);
        } else {
            this.log.info(`Workers: ${backendStats.wasm} WASM (WebGPU not available)`);
        }
    }

    /**
     * Import TileGenerator dynamically
     * @private
     */
    async _importTileGenerator() {
        // Try to import from same directory structure
        // In production, this would be bundled
        try {
            // Check if TileGenerator is already available globally
            if (typeof TileGenerator !== 'undefined') {
                return { TileGenerator };
            }
            
            // Dynamic import
            const module = await import('./core/TileGenerator.js');
            return module;
        } catch (e) {
            // Fallback: assume it's defined elsewhere (e.g., in the HTML file)
            if (typeof TileGenerator !== 'undefined') {
                return { TileGenerator };
            }
            throw new Error('NeuralTerrain: Could not load TileGenerator module');
        }
    }

    /**
     * Normalize bounds to { north, south, east, west } format
     * Handles both { lat_min, lat_max, lon_min, lon_max } and { north, south, east, west }
     * @private
     */
    _normalizeBounds(bounds) {
        if (bounds.north !== undefined) {
            // Already in correct format
            return bounds;
        }
        
        // Convert from lat_min/lat_max/lon_min/lon_max format
        return {
            north: bounds.lat_max,
            south: bounds.lat_min,
            east: bounds.lon_max,
            west: bounds.lon_min
        };
    }

    /**
     * Get the model that should handle a given tile based on geographic bounds
     * @private
     * @param {Object} tile - {x, y, z}
     * @returns {string|null} modelId or null if no model covers this tile
     */
    _getModelForTile(tile) {
        // Allow custom selector if provided
        if (this.options.modelSelector) {
            return this.options.modelSelector(tile, this.models);
        }
        
        // Default: bounds-based routing
        const tileBounds = TileCoordinates.tileToBounds(tile.x, tile.y, tile.z);
        const tileCenter = {
            lat: (tileBounds.north + tileBounds.south) / 2,
            lon: (tileBounds.east + tileBounds.west) / 2
        };
        
        // Find models that contain this tile center
        const candidates = [];
        for (const [modelId, modelData] of this.models) {
            if (this._boundsContainPoint(tileCenter, modelData.bounds)) {
                candidates.push({
                    modelId,
                    priority: modelData.modelConfig.priority || 999
                });
            }
        }
        
        if (candidates.length === 0) {
            return null;  // No model coverage
        }
        
        // If multiple models overlap, use priority (lower number = higher priority)
        candidates.sort((a, b) => a.priority - b.priority);
        return candidates[0].modelId;
    }

    /**
     * Check if a point is within bounds
     * @private
     */
    _boundsContainPoint(point, bounds) {
        return point.lat >= bounds.south &&
               point.lat <= bounds.north &&
               point.lon >= bounds.west &&
               point.lon <= bounds.east;
    }

    /**
     * Get the Three.js group containing all terrain meshes
     * 
     * Add this group to your scene after initialization.
     * All terrain tiles are children of this group.
     * 
     * @returns {THREE.Group} The group containing all terrain meshes
     * 
     * @example
     * await terrain.initialize();
     * scene.add(terrain.getGroup());
     */
    getGroup() {
        return this.tileGroup;
    }

    /**
     * Update terrain based on camera position and altitude
     * 
     * Call this method every frame in your render loop. It handles:
     * - Dynamic LOD switching based on camera altitude
     * - Tile loading/unloading based on visibility
     * - Camera movement prediction for smooth loading
     * 
     * @param {THREE.Camera} camera - The active camera
     * @param {Object} [options={}] - Update options
     * @param {THREE.Vector3} [options.target] - Orbit controls target (recommended for better LOD)
     * @param {number} [options.frameBudgetMs=16] - Max milliseconds to spend on updates this frame
     * 
     * @example
     * function animate() {
     *     requestAnimationFrame(animate);
     *     
     *     controls.update();
     *     terrain.update(camera, { target: controls.target });
     *     
     *     renderer.render(scene, camera);
     * }
     */
    update(camera, options = {}) {
        if (!this.initialized) return;
        
        const target = options.target || new this.THREE.Vector3(0, 0, 0);
        const now = performance.now();
        const deltaTime = (now - this.lastUpdateTime) / 1000;
        this.lastUpdateTime = now;
        
        // Track camera position and target for foveation
        this._updateCameraTracking(camera, target, deltaTime);
        
        // Update LOD
        const lodChanged = this.lodController.update(camera, target);
        
        // Check for smart cancellation (camera moved during generation)
        if (!lodChanged && this._shouldCancelCurrentGeneration()) {
            this._cancelAllGeneration();
            
            // Reload tiles for new camera position (debounced)
            this._scheduleReload();
        }
        
        // Update tile visibility (frustum culling)
        this._updateTileVisibility(camera);
    }
    
    /**
     * Schedule a tile reload (debounced to avoid rapid reloads)
     * @private
     */
    _scheduleReload() {
        if (this._reloadTimeout) {
            clearTimeout(this._reloadTimeout);
        }
        
        this._reloadTimeout = setTimeout(() => {
            this._reloadTimeout = null;
            if (this.currentZoom >= 10) {
                this.log.debug(`Reloading z${this.currentZoom} for new position`);
                this._loadZoomLevel(this.currentZoom);
            }
        }, 200); // Debounce 200ms
    }

    /**
     * Update camera tracking for predictive features
     * @private
     */
    _updateCameraTracking(camera, target, deltaTime) {
        if (this.lastCameraPosition && deltaTime > 0) {
            this.cameraVelocity = {
                x: (camera.position.x - this.lastCameraPosition.x) / deltaTime,
                y: (camera.position.y - this.lastCameraPosition.y) / deltaTime,
                z: (camera.position.z - this.lastCameraPosition.z) / deltaTime
            };
        }
        
        this.lastCameraPosition = camera.position.clone();
        this.lastTarget = target.clone ? target.clone() : { ...target };
    }

    /**
     * Handle LOD level change
     * @private
     */
    async _handleLODChange(event) {
        const { oldLevel, newLevel, altitude } = event;
        
        // Increment transition ID to track which transition we're in
        this._transitionId = (this._transitionId || 0) + 1;
        const thisTransition = this._transitionId;
        
        this.log.debug(`\nLOD TRANSITION #${thisTransition}:`);
        this.log.debug(`  From: ${oldLevel?.name || 'none'} → To: ${newLevel.name} (z${newLevel.zoom})`);
        this.log.debug(`  Distance: ${altitude.toFixed(1)} km`);
        
        // Always cancel ongoing generation first
        this._cancelAllGeneration();
        
        // Clear any pending reload
        if (this._reloadTimeout) {
            clearTimeout(this._reloadTimeout);
            this._reloadTimeout = null;
        }
        
        // Update state immediately
        const oldZoom = this.currentZoom;
        this.currentZoom = newLevel.zoom;
        // Note: Resolution is now passed per-call to generateTile(), no need to update here
        
        // Clear tiles from other zoom levels
        this._clearTilesExceptZoom(newLevel.zoom);
        
        // Fire callback
        if (this.onLODChange) {
            this.onLODChange(oldLevel, newLevel);
        }
        
        // Small delay to let cancellation propagate
        await new Promise(r => setTimeout(r, 30));
        
        // Check if another transition started while we waited
        if (this._transitionId !== thisTransition) {
            this.log.verbose(`Transition #${thisTransition} superseded by #${this._transitionId}`);
            return;
        }
        
        // Double-check we're still at the target zoom
        if (this.currentZoom !== newLevel.zoom) {
            this.log.verbose(`Zoom changed (now z${this.currentZoom}) - aborting #${thisTransition}`);
            return;
        }
        
        // Load new tiles
        this.log.debug(`Loading tiles for z${newLevel.zoom} (transition #${thisTransition})`);
        await this._loadZoomLevel(newLevel.zoom);
    }

    /**
     * Load tiles for a zoom level
     * @private
     */
    async _loadZoomLevel(zoom) {
        // Bail early if zoom already changed
        if (this.currentZoom !== zoom) {
            this.log.verbose(`Zoom mismatch in _loadZoomLevel (expected z${zoom}, now z${this.currentZoom})`);
            return;
        }
        
        // Get union of all model bounds
        const allBounds = this._getUnionBounds();
        
        // Get all tiles in combined bounds
        let tiles = TileCoordinates.getTilesInBounds(allBounds, zoom);
        
        // Filter to only tiles that have model coverage
        tiles = tiles.filter(tile => this._getModelForTile(tile) !== null);
        
        // Apply foveation: prioritize tiles near camera target
        if (this.lastCameraPosition && this.profile.foveation?.enabled) {
            tiles = this._applyFoveation(tiles, zoom);
        } else if (zoom >= 10 && this.lastCameraPosition) {
            // Fallback: simple distance filtering
            tiles = this._filterTilesByDistance(tiles, this._getMaxTilesForZoom(zoom));
        }
        
        // Apply tile limits based on zoom level
        const maxTiles = this._getMaxTilesForZoom(zoom);
        if (tiles.length > maxTiles) {
            tiles = tiles.slice(0, maxTiles);
        }
        
        // Log model distribution
        const modelCounts = {};
        for (const tile of tiles) {
            const modelId = this._getModelForTile(tile);
            modelCounts[modelId] = (modelCounts[modelId] || 0) + 1;
        }
        
        this.log.debug(`Loading ${tiles.length} tiles at z${zoom} (max: ${maxTiles})`);
        if (this.models.size > 1) {
            this.log.debug(`Model distribution: ${Object.entries(modelCounts).map(([id, count]) => `${id}:${count}`).join(', ')}`);
        }
        
        // Start tile generation progress tracking
        this.progressTracker.startTileGeneration(tiles.length);
        
        // Generate tiles with concurrency limit
        await this._generateTilesQueued(tiles);
    }
    
    /**
     * Get union of all model bounds
     * @private
     */
    _getUnionBounds() {
        let north = -90, south = 90, east = -180, west = 180;
        
        for (const [modelId, modelData] of this.models) {
            const bounds = modelData.bounds;
            north = Math.max(north, bounds.north);
            south = Math.min(south, bounds.south);
            east = Math.max(east, bounds.east);
            west = Math.min(west, bounds.west);
        }
        
        return { north, south, east, west };
    }
    
    /**
     * Get max tiles allowed for a zoom level
     * @private
     */
    _getMaxTilesForZoom(zoom) {
        if (zoom >= 11) {
            return this.profile.maxUltraDetailTiles || 12;
        } else if (zoom >= 10) {
            return this.profile.maxDetailTiles || 30;
        }
        return 100; // Continental/regional - load all
    }
    
    /**
     * Apply foveation: prioritize tiles near camera target
     * Returns tiles sorted by priority (closest to center first)
     * @private
     */
    _applyFoveation(tiles, zoom) {
        const foveation = this.profile.foveation;
        const coneSize = zoom >= 11 
            ? (foveation.ultraDetailConeSize || 0.2)
            : (foveation.coneSize || 0.35);
        
        // Get camera target in world coords
        const target = this.lastTarget || { x: 0, y: 0, z: 0 };
        
        // Calculate priority for each tile (lower = higher priority)
        const tilesWithPriority = tiles.map(tile => {
            const center = TileCoordinates.getTileCenter(tile.x, tile.y, tile.z);
            
            // Use global bounds for consistent world coordinates
            const meshConfig = { bounds: this._globalBounds };
            const worldPos = this.meshFactory.geoToWorld(center.lat, center.lon, meshConfig);
            
            // Distance from camera target
            const dx = target.x - worldPos.x;
            const dz = target.z - worldPos.z;
            const distance = Math.sqrt(dx * dx + dz * dz);
            
            // Priority: distance (lower = better)
            return { tile, distance, priority: distance };
        });
        
        // Sort by priority (closest first)
        tilesWithPriority.sort((a, b) => a.priority - b.priority);
        
        // Calculate cone radius based on view distance
        const cameraHeight = this.lastCameraPosition?.y || 300;
        const viewRadius = cameraHeight * coneSize * 2; // Approximate visible radius
        
        // Mark tiles outside cone for potential delay/skip at ultra-detail
        const result = tilesWithPriority.map(({ tile, distance }) => {
            tile._foveationPriority = distance;
            tile._inCone = distance < viewRadius;
            return tile;
        });
        
        // For ultra-detail, aggressively filter to only cone tiles
        if (zoom >= 11) {
            const coneTiles = result.filter(t => t._inCone);
            if (coneTiles.length > 0) {
                return coneTiles;
            }
        }
        
        return result;
    }

    /**
     * Generate tiles with concurrency limit and cancellation support
     * @private
     */
    async _generateTilesQueued(tiles) {
        const maxConcurrent = this.profile.maxConcurrentTiles;
        let completed = 0;
        const totalTiles = tiles.length;
        
        // Create abort controller for this batch
        const abortController = new AbortController();
        const signal = abortController.signal;
        
        // Track active promises (not just keys) so we can wait for them
        const activePromises = new Map(); // key -> promise
        
        // Store generation context
        this.generationContext = {
            abortController,
            lodLevel: this.currentZoom,
            startTime: Date.now(),
            cameraPosition: this.lastCameraPosition?.clone(),
            target: this.lastTarget ? { ...this.lastTarget } : null
        };
        
        try {
            while (tiles.length > 0 && !signal.aborted) {
                // Check for cancellation
                if (this._shouldCancelCurrentGeneration()) {
                    this.log.debug(`Cancelling: ${tiles.length} pending, ${activePromises.size} active`);
                    abortController.abort();
                    break;
                }
                
                // Wait for a slot if at max concurrency
                while (activePromises.size >= maxConcurrent && !signal.aborted) {
                    await Promise.race([...activePromises.values()]).catch(() => {});
                }
                
                if (signal.aborted) break;
                
                const tile = tiles.shift();
                if (!tile) continue;
                
                // Determine which model should handle this tile
                const modelId = this._getModelForTile(tile);
                if (!modelId) {
                    this.log.warn(`No model coverage for tile ${tile.x},${tile.y},${tile.z}`);
                    continue;
                }
                
                const modelData = this.models.get(modelId);
                const key = TileCoordinates.getTileKey(tile.x, tile.y, tile.z, modelId);
                
                // Skip if already loaded or in flight
                if (this.loadedTiles.has(key) || activePromises.has(key)) continue;
                
                // Create tile promise
                const tilePromise = (async () => {
                    try {
                        if (signal.aborted) return null;
                        
                        // Check cache first
                        let tileData = this.tileCache.get(key);
                        let fromCache = false;
                        
                        if (tileData) {
                            // Cache hit - use cached data
                            fromCache = true;
                            
                            // Yield to render loop - requestAnimationFrame ensures browser can paint
                            await new Promise(r => requestAnimationFrame(r));
                            
                            if (signal.aborted) {
                                this.log.verbose(`Cache hit aborted after rAF: ${key}`);
                                return null;
                            }
                            this.log.verbose(`Cache hit: ${key}`);
                        } else {
                            // Cache miss - generate tile using shared generator with dynamic resolution
                            const currentResolution = this.lodController.getCurrentResolution();
                            tileData = await this.tileGenerator.generateTile(
                                tile.x, 
                                tile.y, 
                                tile.z, 
                                modelId,
                                currentResolution
                            );
                            
                            if (signal.aborted) return null;
                            
                            // Store in cache
                            this.tileCache.set(key, tileData);
                        }
                        
                        if (signal.aborted) return null;
                        
                        // Create mesh using global reference frame
                        const meshConfig = {
                            ...modelData.config,
                            bounds: this._globalBounds,  // Use global bounds for positioning
                            modelBounds: modelData.bounds  // Keep model bounds for reference
                        };
                        const mesh = this.meshFactory.createMesh(tileData, meshConfig);
                        
                        this.tileGroup.add(mesh);
                        
                        this.loadedTiles.set(key, {
                            mesh,
                            modelId: modelData.modelConfig.id,
                            lastUsed: Date.now(),
                            bounds: tileData.bounds,
                            elevations: tileData.elevations
                        });
                        
                        completed++;
                        
                        // Update progress tracker
                        this.progressTracker.incrementTile();
                        
                        if (this.onTileLoad) {
                            this.onTileLoad(tile, modelData.modelConfig.id);
                        }
                        
                        return tileData;
                    } catch (err) {
                        if (!signal.aborted) {
                            this.log.error(`Failed to generate tile ${key}:`, err);
                        }
                        return null;
                    } finally {
                        activePromises.delete(key);
                    }
                })();
                
                activePromises.set(key, tilePromise);
            }
            
            // Wait for remaining active tiles (unless aborted)
            if (!signal.aborted && activePromises.size > 0) {
                await Promise.all([...activePromises.values()]).catch(() => {});
            }
            
        } finally {
            // Always clean up
            activePromises.clear();
        }
        
        if (!signal.aborted) {
            this.log.debug(`Loaded ${completed} tiles`);
            // Log cache stats after batch
            const cacheStats = this.tileCache.getStats();
            this.log.debug(`Cache: ${cacheStats.tiles} tiles, ${cacheStats.hitRate} hit rate`);
        } else {
            this.log.debug(`Generation aborted, loaded ${completed}/${totalTiles} tiles`);
        }
        
        // Debug: log tile group state
        this.log.verbose(`TileGroup has ${this.tileGroup.children.length} meshes, loadedTiles has ${this.loadedTiles.size} entries`);
    }

    /**
     * Filter tiles by distance from camera
     * @private
     */
    _filterTilesByDistance(tiles, maxTiles) {
        if (!this.lastCameraPosition) return tiles.slice(0, maxTiles);
        
        // Calculate distance for each tile
        const tilesWithDistance = tiles.map(tile => {
            const center = TileCoordinates.getTileCenter(tile.x, tile.y, tile.z);
            
            // Use global bounds for consistent world coordinates
            const meshConfig = { bounds: this._globalBounds };
            const worldPos = this.meshFactory.geoToWorld(center.lat, center.lon, meshConfig);
            
            const dx = this.lastCameraPosition.x - worldPos.x;
            const dz = this.lastCameraPosition.z - worldPos.z;
            const distance = Math.sqrt(dx * dx + dz * dz);
            
            return { tile, distance };
        });
        
        // Sort by distance and take closest
        tilesWithDistance.sort((a, b) => a.distance - b.distance);
        
        return tilesWithDistance.slice(0, maxTiles).map(t => t.tile);
    }

    /**
     * Check if current generation should be cancelled
     * @private
     */
    _shouldCancelCurrentGeneration() {
        if (!this.generationContext) return false;
        if (!this.generationContext.abortController) return false;
        
        // Already aborted
        if (this.generationContext.abortController.signal.aborted) return false;
        
        // Cancel if LOD changed
        if (this.generationContext.lodLevel !== this.currentZoom) {
            this.log.debug(`Cancel reason: LOD changed (z${this.generationContext.lodLevel} → z${this.currentZoom})`);
            return true;
        }
        
        // Cancel if camera moved significantly during high-detail generation
        if (this.generationContext.lodLevel >= 10 && this.generationContext.cameraPosition && this.lastCameraPosition) {
            const dx = this.lastCameraPosition.x - this.generationContext.cameraPosition.x;
            const dz = this.lastCameraPosition.z - this.generationContext.cameraPosition.z;
            const moved = Math.sqrt(dx * dx + dz * dz);
            
            // Threshold: move more than 50km during detail, 20km during ultra-detail
            const threshold = this.generationContext.lodLevel >= 11 ? 20 : 50;
            
            if (moved > threshold) {
                this.log.debug(`Cancel reason: Camera moved ${moved.toFixed(0)}km (threshold: ${threshold}km)`);
                return true;
            }
        }
        
        return false;
    }

    /**
     * Cancel all pending generation
     * @private
     */
    _cancelAllGeneration() {
        this.log.verbose('Cancelling all generation');
        
        if (this.generationContext?.abortController) {
            this.generationContext.abortController.abort();
        }
        this.generationContext = null;
        
        // Also clear deduplicator
        this.deduplicator.cancelAll();
    }

    /**
     * Clear all tiles except those at a specific zoom level
     * @private
     */
    _clearTilesExceptZoom(keepZoom) {
        let cleared = 0;
        
        for (const [key, tileData] of this.loadedTiles.entries()) {
            const parsed = TileCoordinates.parseTileKey(key);
            if (parsed.z !== keepZoom) {
                this.tileGroup.remove(tileData.mesh);
                this.meshFactory.disposeMesh(tileData.mesh);
                this.loadedTiles.delete(key);
                cleared++;
            }
        }
        
        if (cleared > 0) {
            this.log.verbose(`Cleared ${cleared} tiles (keeping z${keepZoom})`);
        }
        return cleared;
    }

    /**
     * Clear tiles at a specific zoom level
     * @private
     */
    _clearZoomTiles(zoom) {
        let cleared = 0;
        
        for (const [key, tileData] of this.loadedTiles.entries()) {
            const parsed = TileCoordinates.parseTileKey(key);
            if (parsed.z === zoom) {
                this.tileGroup.remove(tileData.mesh);
                this.meshFactory.disposeMesh(tileData.mesh);
                this.loadedTiles.delete(key);
                cleared++;
            }
        }
        
        this.log.verbose(`Cleared ${cleared} tiles at z${zoom}`);
        return cleared;
    }

    /**
     * Update tile visibility based on camera frustum
     * @private
     */
    _updateTileVisibility(camera) {
        // Simple frustum culling
        const frustum = new this.THREE.Frustum();
        const matrix = new this.THREE.Matrix4().multiplyMatrices(
            camera.projectionMatrix,
            camera.matrixWorldInverse
        );
        frustum.setFromProjectionMatrix(matrix);
        
        for (const [key, tileData] of this.loadedTiles.entries()) {
            const mesh = tileData.mesh;
            
            // Update bounding sphere if needed
            if (!mesh.geometry.boundingSphere) {
                mesh.geometry.computeBoundingSphere();
            }
            
            // Check visibility
            const sphere = mesh.geometry.boundingSphere.clone();
            sphere.applyMatrix4(mesh.matrixWorld);
            
            mesh.visible = frustum.intersectsSphere(sphere);
        }
    }

    // --- Public API Methods ---

    /**
     * Set vertical exaggeration (updates all existing meshes instantly)
     * @param {number} value
     */
    setVerticalExaggeration(value) {
        this.meshFactory.setVerticalExaggeration(value);
        
        // Update all existing meshes
        for (const [key, tileData] of this.loadedTiles.entries()) {
            if (tileData.mesh && tileData.elevations) {
                this._updateMeshElevations(tileData.mesh, tileData.elevations, value);
            }
        }
    }
    
    /**
     * Update mesh elevation with new exaggeration (matching createMesh row/col flip)
     * @private
     */
    _updateMeshElevations(mesh, elevations, exaggeration) {
        const positions = mesh.geometry.attributes.position.array;
        const resolution = Math.sqrt(elevations.length);
        
        for (let i = 0; i < positions.length / 3; i++) {
            const row = Math.floor(i / resolution);
            const col = i % resolution;
            
            // Same flip as createMesh
            const flippedRow = (resolution - 1) - row;
            const flippedCol = (resolution - 1) - col;
            const elevIdx = flippedRow * resolution + flippedCol;
            
            positions[i * 3 + 2] = (elevations[elevIdx] / 1000) * exaggeration;
        }
        
        mesh.geometry.attributes.position.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
    }

    /**
     * Set color map (updates all existing meshes instantly)
     * @param {string} name - Color map name ('terrain', 'bathymetry', 'grayscale', 'hypsometric')
     */
    setColorMap(name) {
        this.meshFactory.setColorMap(name);
        this._refreshAllTileColors();
    }

    /**
     * Set hillshade enabled state (updates all existing meshes)
     * @param {boolean} enabled - Whether hillshade should be applied
     */
    setHillshade(enabled) {
        this.meshFactory.setHillshade(enabled);
        this._refreshAllTileColors();
    }

    /**
     * Set hillshade options (updates all existing meshes)
     * @param {Object} options - Hillshade options
     * @param {number} [options.azimuth=315] - Light direction (0=north, 90=east)
     * @param {number} [options.altitude=45] - Light angle above horizon
     * @param {number} [options.intensity=0.5] - Blend intensity (0-1)
     */
    setHillshadeOptions(options) {
        this.meshFactory.setHillshadeOptions(options);
        if (this.meshFactory.hillshadeEnabled) {
            this._refreshAllTileColors();
        }
    }

    /**
     * Refresh colors on all loaded tiles (used by setColorMap and setHillshade)
     * @private
     */
    _refreshAllTileColors() {
        for (const [key, tileData] of this.loadedTiles.entries()) {
            if (tileData.mesh && tileData.elevations) {
                try {
                    this.meshFactory.updateMeshColors(
                        tileData.mesh, 
                        tileData.elevations,
                        this.meshFactory.hillshadeEnabled
                    );
                } catch (err) {
                    console.error(`Error updating colors for tile ${key}:`, err);
                }
            }
        }
    }

    /**
     * Set log level at runtime
     * @param {string} level - 'none', 'error', 'warn', 'info', 'debug', 'verbose'
     */
    setLogLevel(level) {
        this.log.setLevel(level);
    }

    /**
     * Set performance profile
     * @param {string} profileName
     */
    setProfile(profileName) {
        this.profile = getProfile(profileName);
        this.lodController.setLevels(this.profile.lodLevels);
        
        // Update worker count if possible
        // (May require reinitialization)
    }

    /**
     * Get current terrain system statistics
     * 
     * Returns detailed information about the current state including
     * loaded tiles, LOD level, cache performance, and more.
     * 
     * @returns {Object} Statistics object
     * @returns {number} returns.loadedTiles - Number of tiles currently loaded
     * @returns {number} returns.currentZoom - Current zoom level
     * @returns {string} returns.currentLOD - Current LOD level name
     * @returns {string} returns.profile - Active performance profile
     * @returns {number} returns.inflightRequests - Tiles currently being generated
     * @returns {Object} returns.cache - Cache statistics
     * @returns {number} returns.cache.tiles - Tiles in cache
     * @returns {number} returns.cache.maxTiles - Cache capacity
     * @returns {string} returns.cache.memoryMB - Memory usage
     * @returns {string} returns.cache.hitRate - Cache hit rate percentage
     * 
     * @example
     * const stats = terrain.getStats();
     * console.log(`Loaded: ${stats.loadedTiles} tiles at LOD ${stats.currentLOD}`);
     * console.log(`Cache: ${stats.cache.hitRate} hit rate, ${stats.cache.memoryMB} memory`);
     */
    getStats() {
        const cacheStats = this.tileCache?.getStats() || {};
        return {
            loadedTiles: this.loadedTiles.size,
            currentZoom: this.currentZoom,
            currentLOD: this.lodController.getCurrentLevel()?.name,
            profile: this.profile.name,
            inflightRequests: this.deduplicator.getStats().inflightCount,
            cache: {
                tiles: cacheStats.tiles || 0,
                maxTiles: cacheStats.maxTiles || 0,
                memoryMB: cacheStats.memoryMB || '0',
                hitRate: cacheStats.hitRate || '0%',
                hits: cacheStats.hits || 0,
                misses: cacheStats.misses || 0
            }
        };
    }

    /**
     * Preload tiles in a region
     * @param {{north: number, south: number, east: number, west: number}} bounds
     * @param {number} [zoom] - Zoom level (defaults to current)
     */
    async preloadRegion(bounds, zoom = null) {
        const z = zoom ?? this.currentZoom;
        const tiles = TileCoordinates.getTilesInBounds(bounds, z);
        const modelData = this.models.values().next().value;
        
        await this._generateTilesQueued(tiles, modelData);
    }

    /**
     * Clear all loaded tiles and tile cache
     */
    clearAllTiles() {
        for (const [key, tileData] of this.loadedTiles.entries()) {
            this.tileGroup.remove(tileData.mesh);
            this.meshFactory.disposeMesh(tileData.mesh);
        }
        this.loadedTiles.clear();
        this.deduplicator.clearCache();
        this.tileCache?.clear();
    }
    
    /**
     * Clear only the tile data cache (keeps visible meshes)
     */
    clearTileCache() {
        this.tileCache?.clear();
    }
    
    /**
     * Enable or disable tile caching
     * @param {boolean} enabled
     */
    setCacheEnabled(enabled) {
        this.tileCache?.setEnabled(enabled);
    }
    
    /**
     * Get cache statistics
     * @returns {Object}
     */
    getCacheStats() {
        return this.tileCache?.getStats() || { enabled: false };
    }
    
    /**
     * Log cache status to console
     */
    logCacheStatus() {
        this.tileCache?.logStatus();
    }

    /**
     * Dispose of all resources and clean up
     * 
     * Releases all resources including:
     * - Worker threads
     * - Loaded models
     * - Tile meshes and geometries
     * - Cache data
     * 
     * Call this when you're done with the terrain system to prevent memory leaks.
     * After calling dispose(), the instance cannot be reused.
     * 
     * @example
     * // When done with terrain
     * scene.remove(terrain.getGroup());
     * terrain.dispose();
     */
    dispose() {
        this.clearCache();
        
        // Dispose generators
        for (const [id, modelData] of this.models) {
            modelData.generator.dispose?.();
        }
        
        this.models.clear();
        this.modelConfigs.clear();
        this.initialized = false;
        
        this.log.info('Disposed');
    }

    /**
     * Get available color map names
     * @returns {string[]} Array of color map names
     */
    getColorMapNames() {
        return MeshFactory.getColorMapNames();
    }

    /**
     * Get available color map names (static version)
     * @returns {string[]} Array of color map names
     * @static
     */
    static getColorMapNames() {
        return MeshFactory.getColorMapNames();
    }

    /**
     * Get color map definitions
     * @returns {Object} Color map definitions with stops
     * @static
     */
    static get COLOR_MAPS() {
        return COLOR_MAPS;
    }
}

// Export COLOR_MAPS for direct access
export { COLOR_MAPS };

// Default export (for: import NeuralTerrain from ...)
export default NeuralTerrain;