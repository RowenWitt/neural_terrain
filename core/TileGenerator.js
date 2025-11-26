/**
 * TileGenerator - Generates terrain tiles using ONNX neural network inference
 * 
 * Manages a shared pool of workers that can handle multiple models.
 * Workers dynamically load models on-demand and cache up to 3 models each (LRU).
 */

export class TileGenerator {
    constructor(options = {}) {
        this.workerCount = options.workerCount || navigator.hardwareConcurrency || 4;
        this.log = options.logger || null;
        
        // WebGPU preference: 'auto' (try, fallback) | true (force) | false (disable)
        this.useWebGPU = options.useWebGPU !== undefined ? options.useWebGPU : 'auto';
        
        // Worker URL - resolve relative to HTML page
        this.workerUrl = options.workerUrl || './TileWorker.js';
        
        // Registered models: modelId -> { modelUrl, configUrl, config }
        this.models = new Map();
        
        // Track models currently being loaded: modelId -> Promise
        // Prevents multiple workers from loading the same model simultaneously
        this.loadingModels = new Map();
        
        // Shared worker pool (available for any model)
        this.workers = [];
        
        // Task queue: { x, y, z, modelId, resolution, resolve, reject }
        this.taskQueue = [];
        this.nextTaskId = 0;
        this.initialized = false;
    }

    async initialize() {
        if (this.initialized) return;
        
        this._log('debug', `Creating ${this.workerCount} shared workers`);
        
        // Create workers but DON'T pre-load models
        // Workers will load models on-demand when first tile is requested
        for (let i = 0; i < this.workerCount; i++) {
            const worker = new Worker(this.workerUrl);
            
            const workerInfo = {
                worker,
                busy: false,
                loadedModels: new Set(),  // Track which models this worker has loaded
                backend: null,
                index: i
            };
            
            this.workers.push(workerInfo);
            this._log('verbose', `Worker ${i} created`);
        }
        
        this.initialized = true;
        this._log('info', `${this.workerCount} shared workers ready`);
    }
    
    /**
     * Register a model (doesn't load into workers yet - happens on-demand)
     * @param {string} modelId - Model identifier
     * @param {string} modelUrl - URL to ONNX model
     * @param {string} configUrl - URL to model config JSON
     * @param {Object} config - Parsed config object
     */
    registerModel(modelId, modelUrl, configUrl, config) {
        // Convert to absolute URLs (workers resolve relative to themselves)
        const absoluteModelUrl = new URL(modelUrl, window.location.href).href;
        const absoluteConfigUrl = configUrl 
            ? new URL(configUrl, window.location.href).href
            : null;
        
        this.models.set(modelId, {
            modelUrl: absoluteModelUrl,
            configUrl: absoluteConfigUrl,
            config
        });
        
        this._log('debug', `Model ${modelId} registered`);
    }
    
    /**
     * Ensure a worker has a specific model loaded
     * Coordinates loading to prevent multiple workers loading the same model
     * @private
     */
    async _ensureModelLoaded(workerInfo, modelId) {
        // Check if already loaded in this worker
        if (workerInfo.loadedModels.has(modelId)) {
            return;
        }
        
        // Check if another worker is currently loading this model
        if (this.loadingModels.has(modelId)) {
            this._log('verbose', `Worker ${workerInfo.index}: waiting for ${modelId} (already loading)`);
            // Wait for the other worker to finish loading
            try {
                await this.loadingModels.get(modelId);
                this._log('verbose', `Worker ${workerInfo.index}: other worker loaded ${modelId}, loading into this worker too`);
            } catch (e) {
                // If other worker's load failed, we can try
                this._log('verbose', `Worker ${workerInfo.index}: other worker failed to load ${modelId}, will retry`);
            }
            
            // Continue to load into THIS worker too (don't return early)
            // This prevents race conditions where no worker ends up with the model
        }
        
        const modelData = this.models.get(modelId);
        if (!modelData) {
            throw new Error(`Model ${modelId} not registered`);
        }
        
        this._log('verbose', `Worker ${workerInfo.index}: loading ${modelId} (backend: ${this.useWebGPU})`);
        
        // Create promise with external resolve/reject for better control
        let resolveLoad, rejectLoad;
        const loadingPromise = new Promise((resolve, reject) => {
            resolveLoad = resolve;
            rejectLoad = reject;
        });
        
        // Reserve this model load IMMEDIATELY to prevent other workers from starting
        this.loadingModels.set(modelId, loadingPromise);
        
        try {
            // Now actually perform the load
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    reject(new Error(`Worker ${workerInfo.index} timeout loading ${modelId}`));
                }, 60000);
                
                const handler = (e) => {
                    if (e.data.type === 'modelLoaded' && e.data.modelId === modelId) {
                        clearTimeout(timeout);
                        workerInfo.worker.removeEventListener('message', handler);
                        workerInfo.backend = e.data.backend || 'wasm';
                        this._log('verbose', `Worker ${workerInfo.index}: loaded ${modelId} (${workerInfo.backend})`);
                        resolve();
                    } else if (e.data.type === 'error') {
                        clearTimeout(timeout);
                        workerInfo.worker.removeEventListener('message', handler);
                        reject(new Error(e.data.error));
                    }
                };
                
                workerInfo.worker.addEventListener('message', handler);
                workerInfo.worker.onerror = (error) => {
                    clearTimeout(timeout);
                    reject(error);
                };
                
                // Send load request
                workerInfo.worker.postMessage({
                    type: 'loadModel',
                    modelId,
                    modelUrl: modelData.modelUrl,
                    configUrl: modelData.configUrl,
                    useWebGPU: this.useWebGPU  // Pass WebGPU preference
                });
            });
            
            // Track that this worker has the model
            workerInfo.loadedModels.add(modelId);
            resolveLoad();  // Signal other waiting workers that load completed
            
        } catch (error) {
            rejectLoad(error);  // Signal other waiting workers that load failed
            throw error;
        } finally {
            // Remove from loading tracking (allow future loads if needed)
            this.loadingModels.delete(modelId);
        }
    }

    /**
     * Generate a tile using a specific model at a specific resolution
     * @param {number} x - Tile X coordinate
     * @param {number} y - Tile Y coordinate
     * @param {number} z - Zoom level
     * @param {string} modelId - Model to use for generation
     * @param {number} resolution - Tile resolution (e.g., 64, 128, 192)
     * @returns {Promise<Object>} Tile data
     */
    async generateTile(x, y, z, modelId, resolution) {
        if (!this.initialized) {
            throw new Error('TileGenerator not initialized');
        }
        
        // Find available worker (preferably one that already has this model)
        let worker = this.workers.find(w => !w.busy && w.loadedModels.has(modelId));
        
        // If no worker with this model available, use any available worker
        if (!worker) {
            worker = this.workers.find(w => !w.busy);
        }
        
        if (!worker) {
            // All workers busy - queue the task
            return new Promise((resolve, reject) => {
                this.taskQueue.push({ x, y, z, modelId, resolution, resolve, reject });
            });
        }
        
        // Mark worker as busy IMMEDIATELY to prevent race conditions
        worker.busy = true;
        
        try {
            // Ensure worker has the model loaded
            if (!worker.loadedModels.has(modelId)) {
                await this._ensureModelLoaded(worker, modelId);
                // After _ensureModelLoaded, worker WILL have the model
                // (it loads even if it had to wait for another worker)
            }
            
            return await this._runTask(worker, x, y, z, modelId, resolution);
        } catch (error) {
            // If anything fails, mark worker as not busy and process queue
            worker.busy = false;
            setTimeout(() => this._processQueue(), 0);
            throw error;
        }
    }

    _runTask(workerInfo, x, y, z, modelId, resolution) {
        return new Promise((resolve, reject) => {
            const taskId = this.nextTaskId++;
            workerInfo.busy = true;
            
            const handler = (e) => {
                if (e.data.type === 'tileGenerated') {
                    workerInfo.worker.removeEventListener('message', handler);
                    workerInfo.busy = false;
                    
                    const tile = e.data.tile;
                    resolve({
                        elevations: tile.elevations,
                        resolution: tile.resolution,
                        bounds: tile.bounds,
                        elevationRange: {
                            min: tile.metadata.minElevation,
                            max: tile.metadata.maxElevation
                        }
                    });
                    
                    this._processQueue();
                } else if (e.data.type === 'error') {
                    workerInfo.worker.removeEventListener('message', handler);
                    workerInfo.busy = false;
                    reject(new Error(e.data.error));
                    this._processQueue();
                }
            };
            
            workerInfo.worker.addEventListener('message', handler);
            
            workerInfo.worker.postMessage({
                type: 'generateTile',
                x, y, z,
                tileSize: resolution,
                modelId
            });
        });
    }

    _processQueue() {
        while (this.taskQueue.length > 0) {
            // Find available worker
            const worker = this.workers.find(w => !w.busy);
            if (!worker) break;
            
            const task = this.taskQueue.shift();
            
            // Mark worker busy immediately to prevent race conditions
            worker.busy = true;
            
            // Ensure model loaded and run task
            (async () => {
                try {
                    if (!worker.loadedModels.has(task.modelId)) {
                        await this._ensureModelLoaded(worker, task.modelId);
                    }
                    const result = await this._runTask(worker, task.x, task.y, task.z, task.modelId, task.resolution);
                    task.resolve(result);
                } catch (error) {
                    worker.busy = false;  // Reset on error
                    task.reject(error);
                }
            })();
        }
    }
    
    /**
     * Internal logging helper
     * @private
     */
    _log(level, message) {
        const prefix = '🔧 TileGenerator:';
        if (this.log && typeof this.log[level] === 'function') {
            this.log[level](message);
        } else if (level === 'error' || level === 'warn') {
            console[level](`${prefix} ${message}`);
        }
    }

    getWorkerInfo() {
        return this.workers.map(w => ({
            index: w.index,
            busy: w.busy,
            loadedModels: Array.from(w.loadedModels),
            backend: w.backend
        }));
    }
    
    /**
     * Get statistics about backends in use
     * @returns {Object} Backend statistics
     */
    getBackendStats() {
        const stats = {
            webgpu: 0,
            wasm: 0,
            unknown: 0
        };
        
        for (const worker of this.workers) {
            if (worker.backend === 'webgpu') {
                stats.webgpu++;
            } else if (worker.backend === 'wasm') {
                stats.wasm++;
            } else {
                stats.unknown++;
            }
        }
        
        return stats;
    }

    dispose() {
        for (const workerInfo of this.workers) {
            workerInfo.worker.terminate();
        }
        this.workers = [];
        this.initialized = false;
    }
}

export default TileGenerator;