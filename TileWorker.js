/**
 * TileWorker.js
 * 
 * Web Worker for generating tiles in background thread.
 * Supports loading and caching multiple models (up to 3 models per worker).
 */

// Model cache: modelId -> { session, config, lastUsed, inferenceInProgress }
const loadedModels = new Map();
const MAX_CACHED_MODELS = 3;

// Import ONNX Runtime - use full build which includes WebGPU support
// The minified build (ort.min.js) doesn't include all execution providers
importScripts('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.19.2/dist/ort.all.min.js');

// Configure ONNX Runtime paths
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.19.2/dist/';

// Log available execution providers
console.log('Worker: ONNX Runtime 1.19.2 loaded (full build with WebGPU)');
console.log('Worker: WebGPU env configured:', typeof ort.env.webgpu !== 'undefined');

self.onmessage = async function(e) {
    const { type, ...data } = e.data;
    
    try {
        switch (type) {
            case 'loadModel':
                await loadModel(data);
                break;
            case 'generateTile':
                await generateTile(data);
                break;
            default:
                self.postMessage({
                    type: 'error',
                    error: `Unknown message type: ${type}`
                });
        }
    } catch (error) {
        self.postMessage({
            type: 'error',
            error: error.message,
            stack: error.stack
        });
    }
};

async function loadModel({ modelId, modelUrl, configUrl, useWebGPU }) {
    try {
        console.log(`Worker: Loading model ${modelId}...`);
        
        // Check if already loaded
        if (loadedModels.has(modelId)) {
            console.log(`Worker: Model ${modelId} already loaded`);
            const cached = loadedModels.get(modelId);
            self.postMessage({ 
                type: 'modelLoaded', 
                modelId, 
                backend: cached.backend,
                cached: true 
            });
            return;
        }
        
        // Evict LRU model if at capacity
        if (loadedModels.size >= MAX_CACHED_MODELS) {
            const lruModelId = findLRUModel();
            console.log(`Worker: Evicting LRU model ${lruModelId} (at capacity ${MAX_CACHED_MODELS})`);
            loadedModels.delete(lruModelId);
        }
        
        // Load config
        console.log(`Worker: Fetching config for ${modelId}...`);
        const configResponse = await fetch(configUrl);
        
        if (!configResponse.ok) {
            throw new Error(`Config fetch failed: ${configResponse.status} ${configResponse.statusText}`);
        }
        
        const configText = await configResponse.text();
        const config = JSON.parse(configText);
        console.log(`Worker: Config loaded for ${modelId}`);
        
        // Determine backend to use
        let backend = 'wasm';  // Default fallback
        let executionProviders = ['wasm'];
        
        // Handle WebGPU preference
        if (useWebGPU === true || useWebGPU === 'auto') {
            // Check if WebGPU is available
            if (self.navigator?.gpu) {
                try {
                    const adapter = await navigator.gpu.requestAdapter();
                    if (adapter) {
                        console.log(`Worker: WebGPU available, will try WebGPU for ${modelId}`);
                        executionProviders = ['webgpu'];
                        backend = 'webgpu';
                    } else {
                        console.log(`Worker: WebGPU not available (no adapter), falling back to WASM`);
                    }
                } catch (e) {
                    console.log(`Worker: WebGPU adapter request failed, falling back to WASM:`, e.message);
                }
            } else {
                console.log(`Worker: WebGPU API not available, using WASM`);
            }
            
            // If forced WebGPU but not available, error
            if (useWebGPU === true && backend !== 'webgpu') {
                throw new Error(`WebGPU was required but is not available`);
            }
        }
        
        // Load model with selected backend
        console.log(`Worker: Creating ONNX session for ${modelId} with backend: ${backend}`);
        
        let session;
        try {
            // Log what we're trying
            console.log(`Worker: Attempting session with executionProviders: [${executionProviders.join(', ')}]`);
            
            session = await ort.InferenceSession.create(modelUrl, {
                executionProviders: executionProviders,
                graphOptimizationLevel: 'all'
            });
            console.log(`Worker: Session created for ${modelId} using ${backend}`);
            
            // Log actual EP used
            if (session.inputNames) {
                console.log(`Worker: Session inputs: ${session.inputNames.join(', ')}`);
            }
            
        } catch (e) {
            // If WebGPU failed and we're in auto mode, try WASM fallback
            if (backend === 'webgpu' && useWebGPU === 'auto') {
                console.log(`Worker: WebGPU session creation failed, falling back to WASM`);
                console.log(`Worker: Error was: ${e.message}`);
                backend = 'wasm';
                executionProviders = ['wasm'];
                
                session = await ort.InferenceSession.create(modelUrl, {
                    executionProviders: executionProviders,
                    graphOptimizationLevel: 'all'
                });
                console.log(`Worker: Session created for ${modelId} using WASM fallback`);
            } else {
                // Re-throw if not auto mode or already WASM
                throw e;
            }
        }
        
        // Cache model
        loadedModels.set(modelId, {
            session,
            config,
            backend,
            lastUsed: Date.now(),
            inferenceInProgress: false  // Lock for preventing concurrent inference
        });
        
        self.postMessage({ 
            type: 'modelLoaded', 
            modelId,
            backend,
            cached: false
        });
        
    } catch (error) {
        console.error(`Worker: Model load error for ${modelId}:`, error);
        self.postMessage({
            type: 'error',
            error: `Model ${modelId} init failed: ${error.message}`
        });
    }
}

function findLRUModel() {
    let lruModelId = null;
    let oldestTime = Infinity;
    
    for (const [modelId, data] of loadedModels.entries()) {
        if (data.lastUsed < oldestTime) {
            oldestTime = data.lastUsed;
            lruModelId = modelId;
        }
    }
    
    return lruModelId;
}

async function generateTile({ x, y, z, tileSize, modelId }) {
    try {
        // Get model from cache
        const model = loadedModels.get(modelId);
        
        if (!model) {
            throw new Error(`Model ${modelId} not loaded in worker`);
        }
        
        // Check if inference is already in progress for this model
        if (model.inferenceInProgress) {
            throw new Error(`Session already started`);
        }
        
        // Mark inference as in progress
        model.inferenceInProgress = true;
        
        try {
            // Update LRU timestamp
            model.lastUsed = Date.now();
            
            const { session, config, backend } = model;
        // Calculate tile bounds (Web Mercator)
        const n = Math.pow(2, z);
        const west = x / n * 360 - 180;
        const east = (x + 1) / n * 360 - 180;
        
        const n_north = Math.PI - 2 * Math.PI * y / n;
        const north = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n_north) - Math.exp(-n_north)));
        
        const n_south = Math.PI - 2 * Math.PI * (y + 1) / n;
        const south = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n_south) - Math.exp(-n_south)));
        
        // Generate coordinate grid
        const coords = new Float32Array(tileSize * tileSize * 2);
        let idx = 0;
        
        for (let row = 0; row < tileSize; row++) {
            const lat = north - (row / (tileSize - 1)) * (north - south);
            
            for (let col = 0; col < tileSize; col++) {
                const lon = west + (col / (tileSize - 1)) * (east - west);
                coords[idx++] = lat;
                coords[idx++] = lon;
            }
        }
        
        // Normalize coordinates
        const bounds = config.bounds;
        const norm = config.normalization;
        const normalizedCoords = new Float32Array(coords.length);
        
        for (let i = 0; i < coords.length / 2; i++) {
            const lat = coords[i * 2];
            const lon = coords[i * 2 + 1];
            normalizedCoords[i * 2] = 2 * (lat - norm.coords.lat_min) / (norm.coords.lat_max - norm.coords.lat_min) - 1;
            normalizedCoords[i * 2 + 1] = 2 * (lon - norm.coords.lon_min) / (norm.coords.lon_max - norm.coords.lon_min) - 1;
        }
        
        // Run inference
        const inputTensor = new ort.Tensor('float32', normalizedCoords, [tileSize * tileSize, 2]);
        const outputs = await session.run({ coordinates: inputTensor });
        const elevNorm = outputs.elevation.data;
        
        // Denormalize elevations
        const elevations = new Float32Array(elevNorm.length);
        for (let i = 0; i < elevNorm.length; i++) {
            elevations[i] = elevNorm[i] * norm.elevation.std + norm.elevation.mean;
        }
        
        // Calculate metadata
        let minElev = Infinity, maxElev = -Infinity, sumElev = 0;
        for (let i = 0; i < elevations.length; i++) {
            minElev = Math.min(minElev, elevations[i]);
            maxElev = Math.max(maxElev, elevations[i]);
            sumElev += elevations[i];
        }
        
        // Send result back (transfer array buffer for efficiency)
        self.postMessage({
            type: 'tileGenerated',
            tile: {
                x, y, z,
                resolution: tileSize,
                elevations: elevations,
                bounds: { north, south, east, west },
                metadata: {
                    minElevation: minElev,
                    maxElevation: maxElev,
                    meanElevation: sumElev / elevations.length
                }
            }
        }, [elevations.buffer]);
        
        } finally {
            // Always release inference lock
            if (model) {
                model.inferenceInProgress = false;
            }
        }
        
    } catch (error) {
        self.postMessage({
            type: 'error',
            error: `Tile generation failed: ${error.message}`
        });
    }
}