/**
 * Neural Terrain - Neural network powered terrain rendering for Three.js
 * 
 * @example
 * ```javascript
 * import { NeuralTerrain } from './index.js';
 * 
 * const terrain = new NeuralTerrain({
 *     models: [{
 *         id: 'california',
 *         modelUrl: './california_coast_optimized.onnx',
 *         configUrl: './terrain_model_config.json'
 *     }],
 *     profile: 'auto'
 * });
 * 
 * await terrain.initialize();
 * scene.add(terrain.getGroup());
 * ```
 */

// Main API - NeuralTerrain uses default export
import NeuralTerrain from './NeuralTerrain.js';
export { NeuralTerrain };
export default NeuralTerrain;

// Core components (for advanced usage)
export { LODController, DEFAULT_LOD_LEVELS } from './core/LODController.js';
export { MeshFactory, COLOR_MAPS } from './core/MeshFactory.js';
export { TileGenerator } from './core/TileGenerator.js';

// Scheduling (for custom implementations)
export { PriorityQueue } from './scheduling/PriorityQueue.js';
export { RequestDeduplicator } from './scheduling/RequestDeduplicator.js';

// Utilities
export { TileCoordinates } from './utils/TileCoordinates.js';
export { TileCache } from './utils/TileCache.js';
export { Logger } from './utils/Logger.js';
export { 
    detectProfile, 
    detectCapabilities, 
    getProfile, 
    createCustomProfile,
    getConstrainedProfile,
    estimateMemoryUsage,
    PROFILES 
} from './utils/DeviceProfile.js';

// Version
export const VERSION = '0.1.0';