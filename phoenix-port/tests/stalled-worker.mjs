// SPDX-License-Identifier: GPL-3.0-or-later
import { parentPort } from "node:worker_threads";
parentPort.on("message", () => {
    while (true) {}
});
parentPort.postMessage({ ready: true });
