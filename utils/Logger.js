/**
 * Logger - Configurable logging for Neural Terrain
 * 
 * Levels (in order of verbosity):
 *   'none'    - No logging
 *   'error'   - Errors only
 *   'warn'    - Errors + warnings
 *   'info'    - Errors + warnings + info (default for production)
 *   'debug'   - All above + debug messages
 *   'verbose' - Everything including per-tile logs
 */

const LOG_LEVELS = {
    none: 0,
    error: 1,
    warn: 2,
    info: 3,
    debug: 4,
    verbose: 5
};

export class Logger {
    /**
     * @param {Object} options
     * @param {string} [options.level='info'] - Log level
     * @param {string} [options.prefix=''] - Prefix for all messages
     */
    constructor(options = {}) {
        this.level = LOG_LEVELS[options.level] ?? LOG_LEVELS.info;
        this.prefix = options.prefix || '';
    }

    /**
     * Set log level
     * @param {string} level - 'none', 'error', 'warn', 'info', 'debug', 'verbose'
     */
    setLevel(level) {
        this.level = LOG_LEVELS[level] ?? LOG_LEVELS.info;
    }

    /**
     * Error - always shown unless level is 'none'
     */
    error(...args) {
        if (this.level >= LOG_LEVELS.error) {
            console.error(this.prefix, ...args);
        }
    }

    /**
     * Warning - shown at 'warn' level and above
     */
    warn(...args) {
        if (this.level >= LOG_LEVELS.warn) {
            console.warn(this.prefix, ...args);
        }
    }

    /**
     * Info - shown at 'info' level and above
     * Use for: initialization, major state changes
     */
    info(...args) {
        if (this.level >= LOG_LEVELS.info) {
            console.log(this.prefix, ...args);
        }
    }

    /**
     * Debug - shown at 'debug' level and above
     * Use for: LOD transitions, cancellations, cache stats
     */
    debug(...args) {
        if (this.level >= LOG_LEVELS.debug) {
            console.log(this.prefix, ...args);
        }
    }

    /**
     * Verbose - shown only at 'verbose' level
     * Use for: per-tile logs, frequent updates
     */
    verbose(...args) {
        if (this.level >= LOG_LEVELS.verbose) {
            console.log(this.prefix, ...args);
        }
    }

    /**
     * Create a child logger with a sub-prefix
     * @param {string} subPrefix
     * @returns {Logger}
     */
    child(subPrefix) {
        const child = new Logger({ level: this.levelName, prefix: this.prefix });
        child.level = this.level;
        child.prefix = this.prefix ? `${this.prefix}[${subPrefix}]` : `[${subPrefix}]`;
        return child;
    }

    /**
     * Get current level name
     */
    get levelName() {
        return Object.entries(LOG_LEVELS).find(([_, v]) => v === this.level)?.[0] || 'info';
    }
}

// Default shared logger instance
export const defaultLogger = new Logger({ level: 'info', prefix: '🏔️' });

export default Logger;