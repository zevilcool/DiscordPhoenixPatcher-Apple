// SPDX-License-Identifier: GPL-3.0-or-later
import { readFile } from "node:fs/promises";

import { importSettings, loadSettings, saveSettings } from "./settings.js";

const [command, source, destination] = process.argv.slice(2);
if ((command !== "import" && command !== "export") || !source || !destination) {
    console.error("Usage: node dist/manage.js import|export SOURCE_JSON DESTINATION_JSON");
    process.exitCode = 2;
} else if (command === "import") {
    const input = await readFile(source);
    if (input.length > 1024 * 1024) throw new Error("Settings file too large");
    await saveSettings(destination, importSettings(JSON.parse(input.toString("utf8"))));
    console.log("Imported supported settings; unsupported data retained for export. Restart the host to apply.");
} else {
    await saveSettings(destination, await loadSettings(source));
    console.log("Exported Phoenix settings and retained import data.");
}
