/**
 * ProgressTracker.js
 * 
 * Tracks loading and generation progress with callbacks.
 */

/**
 * Progress stages
 */
export const ProgressStage = {
    INITIALIZING: 'initializing',
    LOADING_MODELS: 'loading-models',
    GENERATING_TILES: 'generating-tiles',
    COMPLETE: 'complete',
    ERROR: 'error'
};

/**
 * Tracks progress through various stages of terrain initialization
 */
export class ProgressTracker {
    constructor(callback = null) {
        console.log('ProgressTracker constructor called with callback:', typeof callback);
        
        this.callback = callback;
        
        // Current stage
        this.stage = ProgressStage.INITIALIZING;
        
        // Model loading progress
        this.modelsToLoad = 0;
        this.modelsLoaded = 0;
        this.currentModelId = null;
        
        // Tile generation progress
        this.tilesToGenerate = 0;
        this.tilesGenerated = 0;
        this.tilesInProgress = 0;
        
        // Overall progress (0-100)
        this.progress = 0;
        
        // Stage weights for overall progress
        this.stageWeights = {
            [ProgressStage.INITIALIZING]: 10,
            [ProgressStage.LOADING_MODELS]: 40,
            [ProgressStage.GENERATING_TILES]: 50
        };
        
        // Timing
        this.startTime = Date.now();
        this.stageStartTime = Date.now();
        
        console.log('ProgressTracker after init:', {
            stage: this.stage,
            progress: this.progress,
            startTime: this.startTime,
            modelsToLoad: this.modelsToLoad
        });
        
        // Initial notification
        this._notify();
    }
    
    /**
     * Start initialization stage
     */
    startInitialization() {
        this.stage = ProgressStage.INITIALIZING;
        this.stageStartTime = Date.now();
        this._notify();
    }
    
    /**
     * Start model loading stage
     * @param {number} modelCount - Number of models to load
     */
    startModelLoading(modelCount) {
        this.stage = ProgressStage.LOADING_MODELS;
        this.modelsToLoad = modelCount;
        this.modelsLoaded = 0;
        this.stageStartTime = Date.now();
        this._notify();
    }
    
    /**
     * Update model loading progress
     * @param {string} modelId - ID of model being loaded
     * @param {number} loaded - Number of models loaded so far
     */
    updateModelProgress(modelId, loaded = null) {
        this.currentModelId = modelId;
        
        if (loaded !== null) {
            this.modelsLoaded = loaded;
        } else {
            this.modelsLoaded++;
        }
        
        this._notify();
    }
    
    /**
     * Start tile generation stage
     * @param {number} tileCount - Number of tiles to generate
     */
    startTileGeneration(tileCount) {
        this.stage = ProgressStage.GENERATING_TILES;
        this.tilesToGenerate = tileCount;
        this.tilesGenerated = 0;
        this.tilesInProgress = 0;
        this.stageStartTime = Date.now();
        this._notify();
    }
    
    /**
     * Update tile generation progress
     * @param {number} generated - Number of tiles generated
     * @param {number} inProgress - Number of tiles currently generating
     */
    updateTileProgress(generated = null, inProgress = null) {
        if (generated !== null) {
            this.tilesGenerated = generated;
        }
        
        if (inProgress !== null) {
            this.tilesInProgress = inProgress;
        }
        
        this._notify();
    }
    
    /**
     * Increment tile count
     */
    incrementTile() {
        this.tilesGenerated++;
        this._notify();
    }
    
    /**
     * Mark as complete
     */
    complete() {
        this.stage = ProgressStage.COMPLETE;
        this.progress = 100;
        this._notify();
    }
    
    /**
     * Mark as error
     * @param {Error} error - Error that occurred
     */
    error(error) {
        this.stage = ProgressStage.ERROR;
        this.lastError = error;
        this._notify();
    }
    
    /**
     * Calculate overall progress (0-100)
     * @private
     */
    _calculateProgress() {
        let progress = 0;
        
        // Initialization
        if (this.stage !== ProgressStage.INITIALIZING) {
            progress += this.stageWeights[ProgressStage.INITIALIZING];
        }
        
        // Model loading
        if (this.stage === ProgressStage.LOADING_MODELS) {
            const modelProgress = this.modelsToLoad > 0
                ? (this.modelsLoaded / this.modelsToLoad)
                : 0;
            progress += this.stageWeights[ProgressStage.LOADING_MODELS] * modelProgress;
        } else if (this.stage === ProgressStage.GENERATING_TILES || this.stage === ProgressStage.COMPLETE) {
            progress += this.stageWeights[ProgressStage.LOADING_MODELS];
        }
        
        // Tile generation
        if (this.stage === ProgressStage.GENERATING_TILES) {
            const tileProgress = this.tilesToGenerate > 0
                ? (this.tilesGenerated / this.tilesToGenerate)
                : 0;
            progress += this.stageWeights[ProgressStage.GENERATING_TILES] * tileProgress;
        } else if (this.stage === ProgressStage.COMPLETE) {
            progress += this.stageWeights[ProgressStage.GENERATING_TILES];
        }
        
        return Math.min(100, Math.max(0, progress));
    }
    
    /**
     * Get current progress info
     */
    getProgressInfo() {
        // Debug: log what we're seeing
        console.log('ProgressTracker getProgressInfo - this:', {
            stage: this.stage,
            progress: this.progress,
            startTime: this.startTime,
            modelsToLoad: this.modelsToLoad
        });
        
        return {
            stage: this.stage,
            progress: this.progress,
            
            // Model loading
            modelsToLoad: this.modelsToLoad,
            modelsLoaded: this.modelsLoaded,
            currentModelId: this.currentModelId,
            
            // Tile generation
            tilesToGenerate: this.tilesToGenerate,
            tilesGenerated: this.tilesGenerated,
            tilesInProgress: this.tilesInProgress,
            
            // Timing
            elapsedTime: Date.now() - this.startTime,
            stageTime: Date.now() - this.stageStartTime,
            
            // Estimates
            estimatedTimeRemaining: this._estimateTimeRemaining()
        };
    }
    
    /**
     * Estimate time remaining
     * @private
     */
    _estimateTimeRemaining() {
        if (this.progress === 0) return null;
        
        const elapsed = Date.now() - this.startTime;
        const rate = this.progress / elapsed;
        const remaining = (100 - this.progress) / rate;
        
        return Math.max(0, remaining);
    }
    
    /**
     * Notify callback with current progress
     * @private
     */
    _notify() {
        this.progress = this._calculateProgress();
        
        console.log('ProgressTracker _notify - about to call callback with:', {
            hasCallback: !!this.callback,
            stage: this.stage,
            progress: this.progress
        });
        
        if (this.callback) {
            const info = this.getProgressInfo();
            console.log('ProgressTracker _notify - calling callback with info:', info);
            this.callback(info);
        }
    }
}