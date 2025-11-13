import { EventEmitter } from "events";
//const { EventEmitter } = require("events");

// https://medium.com/trabe/synchronize-cache-updates-in-node-js-with-a-mutex-d5b395457138

export class Lock {
    protected _locked: boolean;
    protected _ee: EventEmitter;
    constructor() {
        this._locked = false;
        this._ee = new EventEmitter();
    }

    async acquire(): Promise<void> {
        return new Promise<void>(resolve => {
            // If nobody has the lock, take it and resolve immediately
            if (!this._locked) {
                // Safe because JS doesn't interrupt you on synchronous operations,
                // so no need for compare-and-swap or anything like that.
                this._locked = true;
                return resolve();
            }

            // Otherwise, wait until somebody releases the lock and try again
            const tryAcquire = () => {
                if (!this._locked) {
                    this._locked = true;
                    this._ee.removeListener("release", tryAcquire);
                    return resolve();
                }
            };
            this._ee.on("release", tryAcquire);
        });
    }

    release(): void {
        // Release the lock immediately
        this._locked = false;
        setImmediate(() => this._ee.emit("release"));
    }
}
