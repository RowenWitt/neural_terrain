/**
 * TileCoordinates - Utilities for converting between geographic coordinates and tile coordinates
 * 
 * Uses Web Mercator (EPSG:3857) tile scheme compatible with Google Maps, OpenStreetMap, etc.
 */

export class TileCoordinates {
    /**
     * Convert latitude/longitude to tile coordinates at a given zoom level
     * @param {number} lat - Latitude in degrees
     * @param {number} lon - Longitude in degrees  
     * @param {number} zoom - Zoom level (0-22)
     * @returns {{x: number, y: number, z: number}} Tile coordinates
     */
    static latLonToTile(lat, lon, zoom) {
        const n = Math.pow(2, zoom);
        const x = Math.floor((lon + 180) / 360 * n);
        const latRad = lat * Math.PI / 180;
        const y = Math.floor((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2 * n);
        return { x, y, z: zoom };
    }

    /**
     * Convert tile coordinates to bounding box in lat/lon
     * @param {number} x - Tile X coordinate
     * @param {number} y - Tile Y coordinate
     * @param {number} z - Zoom level
     * @returns {{north: number, south: number, east: number, west: number}} Bounding box
     */
    static tileToBounds(x, y, z) {
        const n = Math.pow(2, z);
        const west = x / n * 360 - 180;
        const east = (x + 1) / n * 360 - 180;
        const north = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
        const south = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 1) / n))) * 180 / Math.PI;
        return { north, south, east, west };
    }

    /**
     * Get all tiles that intersect with a bounding box at a given zoom level
     * @param {{north: number, south: number, east: number, west: number}} bounds - Geographic bounds
     * @param {number} zoom - Zoom level
     * @returns {Array<{x: number, y: number, z: number}>} Array of tile coordinates
     */
    static getTilesInBounds(bounds, zoom) {
        const nw = this.latLonToTile(bounds.north, bounds.west, zoom);
        const se = this.latLonToTile(bounds.south, bounds.east, zoom);
        
        const tiles = [];
        for (let x = nw.x; x <= se.x; x++) {
            for (let y = nw.y; y <= se.y; y++) {
                tiles.push({ x, y, z: zoom });
            }
        }
        return tiles;
    }

    /**
     * Get the center point of a tile in lat/lon
     * @param {number} x - Tile X coordinate
     * @param {number} y - Tile Y coordinate
     * @param {number} z - Zoom level
     * @returns {{lat: number, lon: number}} Center point
     */
    static getTileCenter(x, y, z) {
        const bounds = this.tileToBounds(x, y, z);
        return {
            lat: (bounds.north + bounds.south) / 2,
            lon: (bounds.east + bounds.west) / 2
        };
    }

    /**
     * Get the approximate size of a tile in kilometers
     * @param {number} lat - Latitude (affects tile width due to Mercator projection)
     * @param {number} z - Zoom level
     * @returns {{width: number, height: number}} Tile dimensions in km
     */
    static getTileSizeKm(lat, z) {
        const earthCircumference = 40075.016686; // km at equator
        const tilesAtZoom = Math.pow(2, z);
        
        // Width varies with latitude
        const widthAtEquator = earthCircumference / tilesAtZoom;
        const width = widthAtEquator * Math.cos(lat * Math.PI / 180);
        
        // Height is constant in Mercator
        const height = earthCircumference / tilesAtZoom;
        
        return { width, height };
    }

    /**
     * Calculate the parent tile at a lower zoom level
     * @param {number} x - Tile X coordinate
     * @param {number} y - Tile Y coordinate
     * @param {number} z - Current zoom level
     * @param {number} targetZoom - Target (lower) zoom level
     * @returns {{x: number, y: number, z: number}} Parent tile coordinates
     */
    static getParentTile(x, y, z, targetZoom) {
        if (targetZoom >= z) {
            throw new Error('Target zoom must be less than current zoom');
        }
        const scale = Math.pow(2, z - targetZoom);
        return {
            x: Math.floor(x / scale),
            y: Math.floor(y / scale),
            z: targetZoom
        };
    }

    /**
     * Get all child tiles at a higher zoom level
     * @param {number} x - Tile X coordinate
     * @param {number} y - Tile Y coordinate
     * @param {number} z - Current zoom level
     * @param {number} targetZoom - Target (higher) zoom level
     * @returns {Array<{x: number, y: number, z: number}>} Child tile coordinates
     */
    static getChildTiles(x, y, z, targetZoom) {
        if (targetZoom <= z) {
            throw new Error('Target zoom must be greater than current zoom');
        }
        const scale = Math.pow(2, targetZoom - z);
        const tiles = [];
        
        for (let dx = 0; dx < scale; dx++) {
            for (let dy = 0; dy < scale; dy++) {
                tiles.push({
                    x: x * scale + dx,
                    y: y * scale + dy,
                    z: targetZoom
                });
            }
        }
        return tiles;
    }

    /**
     * Create a unique string key for a tile
     * @param {number} x - Tile X coordinate
     * @param {number} y - Tile Y coordinate
     * @param {number} z - Zoom level
     * @param {string} [modelId] - Optional model identifier for multi-model support
     * @returns {string} Unique tile key
     */
    static getTileKey(x, y, z, modelId = null) {
        if (modelId) {
            return `${modelId}:${z}/${x}/${y}`;
        }
        return `${z}/${x}/${y}`;
    }

    /**
     * Parse a tile key back into coordinates
     * @param {string} key - Tile key
     * @returns {{x: number, y: number, z: number, modelId: string|null}} Parsed coordinates
     */
    static parseTileKey(key) {
        const modelMatch = key.match(/^([^:]+):(\d+)\/(\d+)\/(\d+)$/);
        if (modelMatch) {
            return {
                modelId: modelMatch[1],
                z: parseInt(modelMatch[2]),
                x: parseInt(modelMatch[3]),
                y: parseInt(modelMatch[4])
            };
        }
        
        const match = key.match(/^(\d+)\/(\d+)\/(\d+)$/);
        if (match) {
            return {
                modelId: null,
                z: parseInt(match[1]),
                x: parseInt(match[2]),
                y: parseInt(match[3])
            };
        }
        
        throw new Error(`Invalid tile key: ${key}`);
    }
}

export default TileCoordinates;