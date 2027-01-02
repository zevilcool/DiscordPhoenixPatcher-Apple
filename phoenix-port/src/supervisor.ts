import { performance } from "node:perf_hooks";
// SPDX-License-Identifier: GPL-3.0-or-later
import { Worker, type WorkerOptions } from "node:worker_threads";

import { DEADLINE_MS, type Event, type Result } from "./types.js";

export class Supervisor {
    private worker?: Worker;
    private pending = new Map<
        number,
        {
            resolve(value: unknown): void;
            reject(error: Error): void;
            timer: NodeJS.Timeout;
            expires: number;
        }
    >();
    private nextId = 0;
    ready = false;
    constructor(
        private options: WorkerOptions,
        private url = new URL("./worker.js", import.meta.url),
        private deadline = DEADLINE_MS
    ) {}

    async start() {
        if (this.worker) throw new Error("Worker already running");
        const worker = (this.worker = new Worker(this.url, this.options));
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
                reject(new Error("Plugin initialization timed out"));
                this.fail();
            }, 5000);
            worker.on("message", message => {
                if (this.worker !== worker) return;
                if (message.ready) {
                    clearTimeout(timer);
                    this.ready = true;
                    resolve();
                    return;
                }
                if (!this.ready && message.error) {
                    clearTimeout(timer);
                    reject(new Error(message.error));
                    this.fail();
                    return;
                }
                const pending = this.pending.get(message.id);
                if (!pending) return;
                clearTimeout(pending.timer);
                this.pending.delete(message.id);
                if (performance.now() >= pending.expires) {
                    pending.reject(new Error("Plugin deadline exceeded; retry after reconnecting"));
                    this.fail();
                } else if (message.error) pending.reject(new Error(message.error));
                else pending.resolve(message.result);
            });
            worker.on("error", () => {
                clearTimeout(timer);
                reject(new Error("Plugin worker failed"));
                if (this.worker === worker) this.fail();
            });
            worker.on("exit", () => {
                clearTimeout(timer);
                reject(new Error("Plugin worker exited"));
                if (this.worker === worker) this.fail();
            });
        });
    }

    transform(event: Event): Promise<Result> {
        return this.request<Result>("transform", event);
    }

    request<T>(op: string, event: unknown): Promise<T> {
        if (!this.ready || !this.worker) return Promise.reject(new Error("Plugin host is unavailable"));
        if (this.pending.size >= 32) return Promise.reject(new Error("Plugin host is busy"));
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => this.fail(), this.deadline);
            this.pending.set(id, { resolve: value => resolve(value as T), reject, timer, expires: performance.now() + this.deadline });
            this.worker!.postMessage({ id, op, event });
        });
    }

    fail() {
        this.ready = false;
        const worker = this.worker;
        this.worker = undefined;
        for (const p of this.pending.values()) {
            clearTimeout(p.timer);
            p.reject(new Error("Plugin deadline exceeded or host stopped; draft must be retained"));
        }
        this.pending.clear();
        void worker?.terminate();
    }
}
