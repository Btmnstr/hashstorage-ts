type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

function use_console_log(level: LogLevel) {
    const consoleMethod =
        level === 'DEBUG'
            ? console.debug
            : level === 'INFO'
              ? console.info
              : level === 'WARN'
                ? console.warn
                : console.error;

    return (message: string, context?: Record<string, any>): void => {
        if (context) {
            consoleMethod(`[${level}] ${message}`, JSON.stringify(context));
        } else {
            consoleMethod(`[${level}] ${message}`);
        }
    };
}

/**
 * Logger interface for structured logging.
 *
 * All logging methods accept a message string and an optional context object
 * containing structured data to be logged alongside the message.
 */
export interface Logger {
    /**
     * Log a debug message with optional context.
     *
     * Debug messages are typically used for detailed diagnostic information
     * that is useful during development and troubleshooting.
     */
    debug(message: string, context?: Record<string, any>): void;

    /**
     * Log an informational message with optional context.
     *
     * Info messages are used for normal operational messages that
     * track the general flow of the application.
     */
    info(message: string, context?: Record<string, any>): void;

    /**
     * Log a warning message with optional context.
     *
     * Warnings indicate potential issues or unexpected conditions
     * that don't prevent the operation from completing.
     */
    warn(message: string, context?: Record<string, any>): void;

    /**
     * Log an error message with optional context.
     *
     * Error messages indicate failures or exceptions that
     * prevented an operation from completing successfully.
     */
    error(message: string, context?: Record<string, any>): void;
}

/**
 * Console-based logger implementation.
 *
 * Logs all messages to the console with appropriate log levels.
 * Context objects are serialized as single-line JSON.
 * Use this for verbose/debug logging during development.
 */
export class ConsoleLogger implements Logger {
    debug = use_console_log('DEBUG');
    info = use_console_log('INFO');
    warn = use_console_log('WARN');
    error = use_console_log('ERROR');
}

/**
 * Warnings-only logger implementation.
 *
 * Logs only warnings and errors, silently discards debug and info messages.
 * This is the recommended default for production and testing, as it keeps
 * output clean during normal operations while still surfacing issues.
 */
export class WarningsLogger implements Logger {
    debug = (_message: string, _context?: Record<string, any>): void => {};
    info = (_message: string, _context?: Record<string, any>): void => {};
    warn = use_console_log('WARN');
    error = use_console_log('ERROR');
}

/**
 * No-op logger implementation.
 *
 * Discards all log messages including warnings and errors.
 * Use this when you need complete silence, such as in specific test scenarios.
 */
export class NoOpLogger implements Logger {
    debug = (_message: string, _context?: Record<string, any>): void => {};
    info = (_message: string, _context?: Record<string, any>): void => {};
    warn = (_message: string, _context?: Record<string, any>): void => {};
    error = (_message: string, _context?: Record<string, any>): void => {};
}
