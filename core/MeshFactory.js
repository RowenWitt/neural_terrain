/**
 * MeshFactory - Creates Three.js meshes from tile elevation data
 * 
 * Features:
 * - Efficient PlaneGeometry-based mesh creation
 * - Configurable vertical exaggeration
 * - Multiple color mapping options
 * - Proper world positioning
 */

/**
 * @typedef {Object} TileData
 * @property {Float32Array} elevations - Raw elevation values
 * @property {number} resolution - Grid resolution (vertices per side)
 * @property {{north: number, south: number, east: number, west: number}} bounds - Geographic bounds
 * @property {{min: number, max: number}} elevationRange - Min/max elevation in meters
 */

/**
 * @typedef {Object} ModelConfig
 * @property {{north: number, south: number, east: number, west: number}} bounds - Training region bounds
 * @property {number} [kmPerDegree] - Kilometers per degree (default: 111)
 */

// Color map presets
const COLOR_MAPS = {
    terrain: {
        // Standard terrain colors (blue -> green -> brown -> white)
        stops: [
            { value: -8000, color: [10, 30, 80] },      // Deep ocean
            { value: -4000, color: [30, 60, 120] },     // Mid ocean
            { value: -200, color: [50, 100, 150] },     // Shallow water
            { value: 0, color: [70, 120, 70] },         // Sea level / coastal
            { value: 100, color: [90, 140, 60] },       // Lowlands
            { value: 500, color: [120, 140, 50] },      // Hills
            { value: 1500, color: [150, 130, 70] },     // Mountains
            { value: 3000, color: [180, 160, 130] },    // High mountains
            { value: 4500, color: [220, 220, 220] }     // Snow caps
        ]
    },
    bathymetry: {
        // Ocean-focused colors
        stops: [
            { value: -11000, color: [5, 10, 40] },      // Hadal
            { value: -6000, color: [10, 30, 80] },      // Abyssal
            { value: -4000, color: [20, 50, 110] },     // Lower bathyal
            { value: -2000, color: [40, 80, 140] },     // Upper bathyal
            { value: -200, color: [70, 130, 180] },     // Continental shelf
            { value: 0, color: [150, 200, 220] }        // Surface
        ]
    },
    grayscale: {
        // Simple grayscale
        stops: [
            { value: -8000, color: [20, 20, 20] },
            { value: 0, color: [100, 100, 100] },
            { value: 4500, color: [255, 255, 255] }
        ]
    },
    hypsometric: {
        // Vivid atlas-style colors with dramatic ocean and terrain transitions
        stops: [
            // Deep ocean - rich blues
            { value: -8000, color: [8, 20, 60] },
            { value: -4000, color: [15, 40, 100] },
            { value: -2000, color: [25, 65, 140] },
            { value: -500, color: [40, 100, 170] },
            { value: -100, color: [70, 140, 190] },
            // Coastal transition
            { value: 0, color: [120, 180, 140] },
            // Lowlands - greens
            { value: 50, color: [90, 160, 80] },
            { value: 200, color: [120, 170, 60] },
            // Hills - yellows/tans
            { value: 500, color: [180, 170, 60] },
            { value: 1000, color: [200, 160, 80] },
            // Mountains - browns/oranges
            { value: 1500, color: [185, 130, 70] },
            { value: 2500, color: [160, 100, 70] },
            // High peaks - grays to white
            { value: 3500, color: [170, 150, 140] },
            { value: 4500, color: [250, 250, 250] }
        ]
    }
};

// Web Mercator projection utilities (EPSG:3857)
const EARTH_CIRCUMFERENCE = 40075016.686; // meters

/**
 * Convert latitude to Web Mercator Y coordinate
 * @param {number} lat - Latitude in degrees
 * @returns {number} Mercator Y in meters
 */
function latToMercatorY(lat) {
    const latRad = lat * Math.PI / 180;
    return EARTH_CIRCUMFERENCE * Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / (2 * Math.PI);
}

/**
 * Convert longitude to Web Mercator X coordinate
 * @param {number} lon - Longitude in degrees
 * @returns {number} Mercator X in meters
 */
function lonToMercatorX(lon) {
    return lon * EARTH_CIRCUMFERENCE / 360;
}

/**
 * Convert tile coordinates to Web Mercator bounds
 * @param {number} x - Tile X coordinate
 * @param {number} y - Tile Y coordinate
 * @param {number} z - Zoom level
 * @returns {{west: number, east: number, north: number, south: number}} Mercator bounds in meters
 */
function tileToMercatorBounds(x, y, z) {
    const worldSize = EARTH_CIRCUMFERENCE;
    const tileSize = worldSize / Math.pow(2, z);
    
    return {
        west: x * tileSize - worldSize / 2,
        east: (x + 1) * tileSize - worldSize / 2,
        north: worldSize / 2 - y * tileSize,
        south: worldSize / 2 - (y + 1) * tileSize
    };
}

export class MeshFactory {
    /**
     * @param {Object} options
     * @param {number} [options.verticalExaggeration=10] - Vertical scale multiplier
     * @param {string} [options.colorMap='terrain'] - Color map name or custom stops
     * @param {Object} [options.material] - Additional material options
     * @param {number} [options.kmPerDegree=111] - Kilometers per degree (legacy, used for non-Mercator mode)
     * @param {boolean} [options.hillshadeEnabled=false] - Enable hillshade baking
     * @param {Object} [options.hillshadeOptions] - Hillshade configuration
     * @param {boolean} [options.useWebMercator=true] - Use Web Mercator projection for perfect tile alignment
     * @param {number} [options.mercatorScale=0.001] - Scale factor for Mercator coords (meters to km by default)
     */
    constructor(options = {}) {
        this.verticalExaggeration = options.verticalExaggeration ?? 10;
        this.kmPerDegree = options.kmPerDegree ?? 111;
        this.materialOptions = options.material || {};
        this.hillshadeEnabled = options.hillshadeEnabled ?? false;
        this.hillshadeOptions = {
            azimuth: 315,      // Light direction in degrees (0 = north, 90 = east)
            altitude: 45,      // Light angle above horizon in degrees
            intensity: 0.5,    // Hillshade blend intensity (0-1)
            ...options.hillshadeOptions
        };
        
        // Web Mercator projection settings
        this.useWebMercator = options.useWebMercator ?? true;
        this.mercatorScale = options.mercatorScale ?? 0.001; // Convert meters to km by default
        
        // Set color map
        if (typeof options.colorMap === 'string') {
            this.colorStops = COLOR_MAPS[options.colorMap]?.stops || COLOR_MAPS.terrain.stops;
        } else if (Array.isArray(options.colorMap)) {
            this.colorStops = options.colorMap;
        } else {
            this.colorStops = COLOR_MAPS.terrain.stops;
        }
        
        // Three.js reference (must be provided externally)
        this.THREE = options.THREE || (typeof THREE !== 'undefined' ? THREE : null);
        
        if (!this.THREE) {
            console.warn('MeshFactory: THREE not provided, mesh creation will fail');
        }
    }

    /**
     * Get color for an elevation value using color stops (public method)
     * @param {number} elevation - Elevation in meters
     * @param {Array} [colorStops] - Optional custom color stops (uses instance default if not provided)
     * @returns {[number, number, number]} RGB color values (0-255)
     */
    getColorForElevation(elevation, colorStops = null) {
        const stops = colorStops || this.colorStops;
        
        // Find surrounding stops
        let lower = stops[0];
        let upper = stops[stops.length - 1];
        
        for (let i = 0; i < stops.length - 1; i++) {
            if (elevation >= stops[i].value && elevation < stops[i + 1].value) {
                lower = stops[i];
                upper = stops[i + 1];
                break;
            }
        }
        
        // Handle edge cases
        if (elevation <= stops[0].value) {
            return [...stops[0].color];
        }
        if (elevation >= stops[stops.length - 1].value) {
            return [...stops[stops.length - 1].color];
        }
        
        // Interpolate
        const t = (elevation - lower.value) / (upper.value - lower.value);
        return [
            Math.round(lower.color[0] + (upper.color[0] - lower.color[0]) * t),
            Math.round(lower.color[1] + (upper.color[1] - lower.color[1]) * t),
            Math.round(lower.color[2] + (upper.color[2] - lower.color[2]) * t)
        ];
    }

    /**
     * Calculate hillshade value for a point based on surrounding elevations
     * @param {Float32Array} elevations - Elevation data
     * @param {number} index - Current vertex index
     * @param {number} resolution - Grid resolution
     * @param {number} cellSize - Size of each cell in meters
     * @returns {number} Hillshade value (0-1, where 1 is fully lit)
     */
    calculateHillshade(elevations, index, resolution, cellSize = 30) {
        const row = Math.floor(index / resolution);
        const col = index % resolution;
        
        // Get neighboring elevations (with edge clamping)
        const getElev = (r, c) => {
            r = Math.max(0, Math.min(resolution - 1, r));
            c = Math.max(0, Math.min(resolution - 1, c));
            const val = elevations[r * resolution + c];
            return isNaN(val) ? 0 : val;
        };
        
        // Calculate slope using Horn's method
        const z1 = getElev(row - 1, col - 1);
        const z2 = getElev(row - 1, col);
        const z3 = getElev(row - 1, col + 1);
        const z4 = getElev(row, col - 1);
        const z6 = getElev(row, col + 1);
        const z7 = getElev(row + 1, col - 1);
        const z8 = getElev(row + 1, col);
        const z9 = getElev(row + 1, col + 1);
        
        // Compute gradients
        const dzdx = ((z3 + 2 * z6 + z9) - (z1 + 2 * z4 + z7)) / (8 * cellSize);
        const dzdy = ((z7 + 2 * z8 + z9) - (z1 + 2 * z2 + z3)) / (8 * cellSize);
        
        // Check for NaN
        if (isNaN(dzdx) || isNaN(dzdy)) {
            return 0.5; // Return neutral shade
        }
        
        // Get hillshade options with defaults
        const azimuth = this.hillshadeOptions?.azimuth ?? 315;
        const altitude = this.hillshadeOptions?.altitude ?? 45;
        
        // Convert light direction to radians
        const azimuthRad = (360 - azimuth + 90) * Math.PI / 180;
        const altitudeRad = altitude * Math.PI / 180;
        
        // Calculate slope and aspect
        const slope = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy));
        const aspect = Math.atan2(dzdy, -dzdx);
        
        // Calculate hillshade
        let hillshade = Math.sin(altitudeRad) * Math.cos(slope) +
                        Math.cos(altitudeRad) * Math.sin(slope) * Math.cos(azimuthRad - aspect);
        
        // Clamp to 0-1 and handle NaN
        if (isNaN(hillshade)) return 0.5;
        return Math.max(0, Math.min(1, hillshade));
    }

    /**
     * Apply hillshade to mesh colors
     * @param {THREE.Mesh} mesh - The mesh to apply hillshade to
     * @param {Float32Array} elevations - Original elevation data
     * @param {Object} [options] - Hillshade options (uses instance defaults if not provided)
     */
    applyHillshade(mesh, elevations, options = {}) {
        // Defensive checks
        if (!mesh?.geometry?.attributes?.color?.array) {
            console.warn('MeshFactory.applyHillshade: mesh has no color attribute');
            return;
        }
        if (!elevations || elevations.length === 0) {
            console.warn('MeshFactory.applyHillshade: no elevation data');
            return;
        }
        if (!mesh.userData?.bounds) {
            console.warn('MeshFactory.applyHillshade: mesh has no bounds in userData');
            return;
        }
        
        const resolution = Math.sqrt(elevations.length);
        const colors = mesh.geometry.attributes.color.array;
        const opts = { ...this.hillshadeOptions, ...options };
        
        // Estimate cell size from mesh
        const bounds = mesh.userData.bounds;
        const latScale = 111000; // meters per degree
        const cellSize = (bounds.north - bounds.south) * latScale / resolution;
        
        const numVertices = Math.min(elevations.length, colors.length / 3);
        const blend = opts.intensity ?? 0.5;
        
        for (let i = 0; i < numVertices; i++) {
            const row = Math.floor(i / resolution);
            const col = i % resolution;
            
            // Same flip as createMesh
            const flippedRow = (resolution - 1) - row;
            const flippedCol = (resolution - 1) - col;
            const elevIdx = flippedRow * resolution + flippedCol;
            
            const hillshade = this.calculateHillshade(elevations, elevIdx, resolution, cellSize);
            
            // Blend hillshade with existing color
            const shade = 0.5 + (hillshade - 0.5) * 2; // Enhance contrast
            const factor = 1 - blend + blend * shade;
            
            // Apply with clamping
            colors[i * 3] = Math.max(0, Math.min(1, colors[i * 3] * factor));
            colors[i * 3 + 1] = Math.max(0, Math.min(1, colors[i * 3 + 1] * factor));
            colors[i * 3 + 2] = Math.max(0, Math.min(1, colors[i * 3 + 2] * factor));
        }
        
        mesh.geometry.attributes.color.needsUpdate = true;
    }

    /**
     * Update mesh vertex colors with current color map (and optionally hillshade)
     * @param {THREE.Mesh} mesh - The mesh to update
     * @param {Float32Array} elevations - Original elevation data
     * @param {boolean} [applyHillshade=false] - Whether to apply hillshade after coloring
     */
    updateMeshColors(mesh, elevations, applyHillshade = null) {
        // Defensive checks
        if (!mesh?.geometry?.attributes?.color?.array) {
            console.warn('MeshFactory.updateMeshColors: mesh has no color attribute');
            return;
        }
        if (!elevations || elevations.length === 0) {
            console.warn('MeshFactory.updateMeshColors: no elevation data');
            return;
        }
        
        const resolution = Math.sqrt(elevations.length);
        const colors = mesh.geometry.attributes.color.array;
        const numVertices = Math.min(elevations.length, colors.length / 3);
        
        for (let i = 0; i < numVertices; i++) {
            const row = Math.floor(i / resolution);
            const col = i % resolution;
            
            // Same flip as createMesh
            const flippedRow = (resolution - 1) - row;
            const flippedCol = (resolution - 1) - col;
            const elevIdx = flippedRow * resolution + flippedCol;
            
            // Bounds check
            if (elevIdx >= elevations.length) continue;
            
            const elevation = elevations[elevIdx];
            const color = this.getColorForElevation(elevation);
            
            colors[i * 3] = color[0] / 255;
            colors[i * 3 + 1] = color[1] / 255;
            colors[i * 3 + 2] = color[2] / 255;
        }
        
        mesh.geometry.attributes.color.needsUpdate = true;
        
        // Apply hillshade if requested
        const doHillshade = applyHillshade !== null ? applyHillshade : this.hillshadeEnabled;
        if (doHillshade) {
            this.applyHillshade(mesh, elevations);
        }
    }

    /**
     * Create a mesh from tile data
     * @param {TileData} tileData - Tile elevation data
     * @param {ModelConfig} modelConfig - Model configuration for positioning
     * @returns {THREE.Mesh} The created mesh
     */
    createMesh(tileData, modelConfig) {
        const { elevations, resolution, bounds } = tileData;
        const THREE = this.THREE;
        
        // Get training bounds for relative positioning
        const trainingBounds = modelConfig?.bounds || {
            north: 39, south: 35, east: -120, west: -124
        };
        
        let width, height, x, z;
        
        if (this.useWebMercator) {
            // Web Mercator projection - guarantees perfect tile alignment
            // Convert tile bounds to Mercator coordinates
            const tileWestM = lonToMercatorX(bounds.west);
            const tileEastM = lonToMercatorX(bounds.east);
            const tileNorthM = latToMercatorY(bounds.north);
            const tileSouthM = latToMercatorY(bounds.south);
            
            // Convert training bounds to Mercator for reference point
            const refWestM = lonToMercatorX(trainingBounds.west);
            const refEastM = lonToMercatorX(trainingBounds.east);
            const refNorthM = latToMercatorY(trainingBounds.north);
            const refSouthM = latToMercatorY(trainingBounds.south);
            
            // Tile size in Mercator meters, scaled
            width = (tileEastM - tileWestM) * this.mercatorScale;
            height = (tileNorthM - tileSouthM) * this.mercatorScale;
            
            // Position relative to training bounds (in scaled Mercator coords)
            // X: distance from reference east edge (flipped for correct orientation)
            // Z: distance from reference south edge
            const tileCenterM_X = (tileWestM + tileEastM) / 2;
            const tileCenterM_Y = (tileSouthM + tileNorthM) / 2;
            
            x = (refEastM - tileCenterM_X) * this.mercatorScale;
            z = (tileCenterM_Y - refSouthM) * this.mercatorScale;
        } else {
            // Legacy mode: per-tile longitude scaling (can cause gaps)
            const centerLat = (bounds.north + bounds.south) / 2;
            const centerLon = (bounds.east + bounds.west) / 2;
            
            const latScale = 111.0;
            const lonScale = 111.0 * Math.cos(centerLat * Math.PI / 180);
            
            width = (bounds.east - bounds.west) * lonScale;
            height = (bounds.north - bounds.south) * latScale;
            
            x = (trainingBounds.east - centerLon) * lonScale;
            z = (centerLat - trainingBounds.south) * latScale;
        }
        
        // Create plane geometry (1x1, will be scaled)
        const geometry = new THREE.PlaneGeometry(1, 1, resolution - 1, resolution - 1);
        const positions = geometry.attributes.position.array;
        const colors = new Float32Array(positions.length);
        
        // Apply elevations and colors with ROW/COL FLIP
        // This is critical for correct orientation after rotation
        for (let i = 0; i < positions.length / 3; i++) {
            const row = Math.floor(i / resolution);
            const col = i % resolution;
            
            // FLIP ROW AND COL: After rotation.x = -Math.PI/2, the plane is upside-down in Z
            // And with X-axis coordinate flip, we need to mirror horizontally too
            const flippedRow = (resolution - 1) - row;
            const flippedCol = (resolution - 1) - col;
            const elevIdx = flippedRow * resolution + flippedCol;
            
            const elevation = elevations[elevIdx];
            
            // Scale X,Y to real size, set Z to elevation (in km with exaggeration)
            positions[i * 3] = positions[i * 3] * width;
            positions[i * 3 + 1] = positions[i * 3 + 1] * height;
            positions[i * 3 + 2] = (elevation / 1000) * this.verticalExaggeration;
            
            // Calculate color using public method
            const color = this.getColorForElevation(elevation);
            colors[i * 3] = color[0] / 255;
            colors[i * 3 + 1] = color[1] / 255;
            colors[i * 3 + 2] = color[2] / 255;
        }
        
        // Add colors to geometry
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geometry.attributes.position.needsUpdate = true;
        
        // Recompute normals after modifying positions
        geometry.computeVertexNormals();
        
        // Create material
        const material = this._createMaterial();
        
        // Create mesh
        const mesh = new THREE.Mesh(geometry, material);
        
        // Rotate from XY plane to XZ plane (terrain is horizontal)
        mesh.rotation.x = -Math.PI / 2;
        
        // Position in world space
        mesh.position.set(x, 0, z);
        
        // Store metadata
        mesh.userData = {
            bounds,
            resolution,
            elevationRange: tileData.elevationRange,
            modelId: modelConfig?.id
        };
        
        // Apply hillshade if enabled
        if (this.hillshadeEnabled) {
            this.applyHillshade(mesh, elevations);
        }
        
        return mesh;
    }

    /**
     * Create material for terrain mesh
     * @private
     * @returns {THREE.Material}
     */
    _createMaterial() {
        const THREE = this.THREE;
        
        return new THREE.MeshPhongMaterial({
            vertexColors: true,
            flatShading: true,
            side: THREE.DoubleSide,
            shininess: 5,
            ...this.materialOptions
        });
    }

    /**
     * Calculate world position for a tile
     * @private
     * @param {Object} bounds - Tile bounds
     * @param {ModelConfig} modelConfig - Model configuration
     * @returns {THREE.Vector3}
     */
    _calculateWorldPosition(bounds, modelConfig) {
        const THREE = this.THREE;
        
        // Get model's training bounds (for relative positioning)
        const trainingBounds = modelConfig?.bounds || {
            north: 39, south: 35, east: -120, west: -124
        };
        
        // Calculate tile center relative to model bounds
        const tileCenterLat = (bounds.north + bounds.south) / 2;
        const tileCenterLon = (bounds.east + bounds.west) / 2;
        
        const modelCenterLat = (trainingBounds.north + trainingBounds.south) / 2;
        const modelCenterLon = (trainingBounds.east + trainingBounds.west) / 2;
        
        // Convert to km offset from model center
        // Note: X is flipped for correct orientation in Three.js
        const x = -((tileCenterLon - modelCenterLon) * this.kmPerDegree);
        const z = (tileCenterLat - modelCenterLat) * this.kmPerDegree;
        
        return new THREE.Vector3(x, 0, z);
    }

    /**
     * Convert geographic coordinates to world coordinates
     * @param {number} lat - Latitude
     * @param {number} lon - Longitude
     * @param {ModelConfig} modelConfig - Model configuration
     * @returns {{x: number, y: number, z: number}}
     */
    geoToWorld(lat, lon, modelConfig) {
        const trainingBounds = modelConfig?.bounds || {
            north: 39, south: 35, east: -120, west: -124
        };
        
        if (this.useWebMercator) {
            // Convert to Mercator
            const pointM_X = lonToMercatorX(lon);
            const pointM_Y = latToMercatorY(lat);
            
            const refEastM = lonToMercatorX(trainingBounds.east);
            const refSouthM = latToMercatorY(trainingBounds.south);
            
            return {
                x: (refEastM - pointM_X) * this.mercatorScale,
                y: 0,
                z: (pointM_Y - refSouthM) * this.mercatorScale
            };
        } else {
            // Legacy mode
            const latScale = 111.0;
            const lonScale = 111.0 * Math.cos(lat * Math.PI / 180);
            
            return {
                x: (trainingBounds.east - lon) * lonScale,
                y: 0,
                z: (lat - trainingBounds.south) * latScale
            };
        }
    }

    /**
     * Set vertical exaggeration
     * @param {number} value - Exaggeration multiplier
     */
    setVerticalExaggeration(value) {
        this.verticalExaggeration = value;
    }

    /**
     * Set color map
     * @param {string|Array} colorMap - Color map name or custom stops
     */
    setColorMap(colorMap) {
        if (typeof colorMap === 'string') {
            this.colorStops = COLOR_MAPS[colorMap]?.stops || COLOR_MAPS.terrain.stops;
        } else if (Array.isArray(colorMap)) {
            this.colorStops = colorMap;
        }
    }

    /**
     * Set hillshade enabled state
     * @param {boolean} enabled - Whether hillshade is enabled
     */
    setHillshade(enabled) {
        this.hillshadeEnabled = enabled;
    }

    /**
     * Set hillshade options
     * @param {Object} options - Hillshade options (azimuth, altitude, intensity)
     */
    setHillshadeOptions(options) {
        this.hillshadeOptions = { ...this.hillshadeOptions, ...options };
    }

    /**
     * Update an existing mesh's elevation exaggeration (without regenerating)
     * @param {THREE.Mesh} mesh - Existing terrain mesh
     * @param {Float32Array} elevations - Original elevation data
     * @param {number} newExaggeration - New exaggeration value
     */
    updateMeshExaggeration(mesh, elevations, newExaggeration) {
        const positions = mesh.geometry.attributes.position.array;
        const resolution = Math.sqrt(elevations.length);
        
        for (let i = 0; i < elevations.length; i++) {
            positions[i * 3 + 2] = (elevations[i] / 1000) * newExaggeration;
        }
        
        mesh.geometry.attributes.position.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
    }

    /**
     * Dispose of a mesh and free resources
     * @param {THREE.Mesh} mesh
     */
    disposeMesh(mesh) {
        if (mesh.geometry) {
            mesh.geometry.dispose();
        }
        if (mesh.material) {
            if (Array.isArray(mesh.material)) {
                mesh.material.forEach(m => m.dispose());
            } else {
                mesh.material.dispose();
            }
        }
    }

    /**
     * Get available color map names
     * @returns {string[]}
     */
    static getColorMapNames() {
        return Object.keys(COLOR_MAPS);
    }
}

// Export utilities for external use
export { 
    COLOR_MAPS,
    EARTH_CIRCUMFERENCE,
    latToMercatorY,
    lonToMercatorX,
    tileToMercatorBounds
};
export default MeshFactory;