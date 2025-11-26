# Neural Terrain

High-performance neural network terrain rendering for Three.js with WebGPU acceleration.

[![npm version](https://badge.fury.io/js/neural-terrain.svg)](https://www.npmjs.com/package/neural-terrain)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## Features

**Neural Network Powered** - Real-time terrain generation using ONNX models  
**WebGPU Accelerated** - 2-3x faster with automatic WASM fallback  
**Multi-Model Support** - Seamlessly blend multiple geographic regions  
**Dynamic LOD** - 4 levels of detail with smooth transitions  
**Smart Caching** - LRU cache with configurable limits  
**Production Ready** - Battle-tested, optimized, documented  

---

## Installation

```bash
npm install neural-terrain
```

**Requirements:**
- Three.js >= 0.150.0
- Node.js >= 16.0.0 (for development)

---

## Quick Start

```javascript
import * as THREE from 'three';
import { NeuralTerrain } from 'neural-terrain';

// Create terrain
const terrain = new NeuralTerrain({
    THREE: THREE,
    models: [{
        id: 'my-region',
        modelUrl: './terrain.onnx',
        configUrl: './terrain_config.json'
    }],
    profile: 'auto'
});

// Initialize
await terrain.initialize();
scene.add(terrain.getGroup());

// Update every frame
function animate() {
    terrain.update(camera, { target: controls.target });
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
}
```

**That's it!** You now have a working neural terrain system.

---

## Documentation

📖 **[Integration Guide](./INTEGRATION_GUIDE.md)** - Complete integration guide with examples  
📘 **[WebGPU Implementation](./WEBGPU_IMPLEMENTATION.md)** - WebGPU acceleration details  
📗 **[API Reference](./API.md)** - Full API documentation  
🔧 **[Troubleshooting](./TROUBLESHOOTING.md)** - Common issues and solutions  

---

## Key Concepts

### Performance Profiles

Choose a profile based on your target hardware:

```javascript
const terrain = new NeuralTerrain({
    profile: 'auto',  // Auto-detect (recommended)
    // 'low'    - Mobile devices
    // 'medium' - Most desktops
    // 'high'   - Gaming PCs
    // 'ultra'  - High-end workstations
});
```

### Progress Tracking

Monitor initialization with rich progress data:

```javascript
const terrain = new NeuralTerrain({
    onProgress: (progress) => {
        console.log(`${progress.stage}: ${progress.progress}%`);
        updateLoadingBar(progress.progress);
    }
});
```

### Error Handling

Graceful error handling with recovery suggestions:

```javascript
try {
    await terrain.initialize();
} catch (error) {
    console.error(error.message);
    if (error.getSuggestion) {
        console.error('Suggestion:', error.getSuggestion());
    }
}
```

### WebGPU Acceleration

Automatic WebGPU detection with WASM fallback:

```javascript
const terrain = new NeuralTerrain({
    useWebGPU: 'auto',  // Try WebGPU, fallback to WASM
    // true  - Force WebGPU
    // false - Force WASM
});
```

**Performance:**
- WebGPU: ~20-120ms per tile (2-3x faster)
- WASM: ~50-300ms per tile (universal compatibility)

---

## Multi-Model Support

Load multiple geographic regions seamlessly:

```javascript
const terrain = new NeuralTerrain({
    models: [
        {
            id: 'north',
            modelUrl: './north.onnx',
            configUrl: './north_config.json',
            priority: 1
        },
        {
            id: 'south',
            modelUrl: './south.onnx',
            configUrl: './south_config.json',
            priority: 0
        }
    ]
});
```

The system automatically selects the correct model based on camera position.

---

## Browser Support

| Browser | WebGPU | WASM | Status |
|---------|--------|------|--------|
| Chrome 113+ | ✅ | ✅ | Full support |
| Edge 113+ | ✅ | ✅ | Full support |
| Firefox 118+ | 🟡 | ✅ | Experimental WebGPU |
| Safari 18+ | 🟡 | ✅ | Experimental WebGPU |
| Older browsers | ❌ | ✅ | WASM fallback |

---

## Examples

### Basic Terrain
```javascript
const terrain = new NeuralTerrain({
    THREE: THREE,
    models: [{ id: 'region', modelUrl: './model.onnx', configUrl: './config.json' }],
    profile: 'medium'
});

await terrain.initialize();
scene.add(terrain.getGroup());
```

### With Loading Screen
```javascript
const terrain = new NeuralTerrain({
    THREE: THREE,
    models: [...],
    onProgress: (p) => {
        progressBar.style.width = `${p.progress}%`;
        if (p.stage === 'complete') hideLoadingScreen();
    }
});
```

### Custom LOD
```javascript
const terrain = new NeuralTerrain({
    THREE: THREE,
    models: [...],
    profile: 'high',
    profileOverrides: {
        lodLevels: [
            { name: 'far', zoom: 8, resolution: 64, minAltitude: 400, maxAltitude: Infinity },
            { name: 'near', zoom: 10, resolution: 192, minAltitude: 0, maxAltitude: 400 }
        ]
    }
});
```

### Runtime Stats
```javascript
setInterval(() => {
    const stats = terrain.getStats();
    console.log(`Tiles: ${stats.loadedTiles}, LOD: ${stats.currentLOD}`);
    console.log(`Cache: ${stats.cache.hitRate}, Memory: ${stats.cache.memoryMB} MB`);
}, 1000);
```

---

## Model Format

Models are ONNX files trained to generate terrain elevation data. Each model needs:

1. **Model file** (.onnx) - The neural network
2. **Config file** (.json) - Model metadata and bounds

**Note:** This package does NOT include models. You must provide your own trained models or use models from the training repository (link in documentation).

---

## Performance Tips

1. **Use auto profile** - Let the system detect device capabilities
2. **Pass controls target** - For accurate LOD calculation
3. **Enable caching** - Dramatically improves performance
4. **Monitor stats** - Use `getStats()` to track performance
5. **WebGPU when possible** - 2-3x faster on compatible hardware

---

## Architecture

- **Worker Pool** - 8 workers (configurable) for parallel tile generation
- **Shared Workers** - 100% utilization regardless of model distribution
- **LRU Caching** - Workers cache up to 3 models each
- **Dynamic LOD** - Altitude-based level switching with hysteresis
- **Smart Loading** - Foveation and predictive cancellation

---

## API Overview

### Initialization
```javascript
const terrain = new NeuralTerrain(options);
await terrain.initialize();
```

### Core Methods
- `getGroup()` - Get Three.js group to add to scene
- `update(camera, options)` - Call every frame
- `dispose()` - Clean up resources

### Runtime Controls
- `setLogLevel(level)` - Change log verbosity
- `setVerticalExaggeration(value)` - Adjust terrain height
- `setColorMap(name)` - Change color scheme
- `getStats()` - Get performance statistics

### Cache Management
- `clearAllTiles()` - Remove all tiles
- `clearTileCache()` - Clear cache only
- `setCacheEnabled(enabled)` - Toggle caching

---

## Contributing

We welcome contributions! Please see [CONTRIBUTING.md](./CONTRIBUTING.md) for guidelines.

---

## License

MIT License - see [LICENSE](./LICENSE) file for details.

---

## Attribution

**Neural terrain is free to use under the MIT License.**

If you use neural-terrain in your project, we'd greatly appreciate:

### Required (MIT License)
- ✅ Include the MIT License text in your distribution
- ✅ Include the copyright notice:
  ```
  Copyright (c) 2024 [Your Name]
  ```

---

## Links

- **NPM Package**: https://www.npmjs.com/package/neural-terrain
- **GitHub**: https://github.com/RowenWitt/neural-terrain
- **Live Demo**: https://RowenWitt.github.io/neural-terrain
- **Issues**: https://github.com/RowenWitt/neural-terrain/issues

---

## Support

- 🐛 Issues: https://github.com/RowenWitt/neural-terrain/issues

---

## Acknowledgments

Built with:
- [Three.js](https://threejs.org/) - 3D rendering
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) - Neural network inference
- [WebGPU](https://www.w3.org/TR/webgpu/) - GPU acceleration

---

**Made with ❤️ for the Three.js community**