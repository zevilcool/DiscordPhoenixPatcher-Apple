// SPDX-License-Identifier: GPL-3.0-or-later
const token = location.hash.slice(1) || sessionStorage.getItem("companion-token") || "";
if (token) sessionStorage.setItem("companion-token", token);
history.replaceState(null, "", "/");
const $ = id => document.getElementById(id);
let settings;
const descriptions = {
    ClearURLs: "Send/edit URL cleaning with the limited bundled tracking rules.",
    NoReplyMention: "Reply defaults with user, role and Shift exceptions. Requires native reply hooks.",
    SendTimestamps: "Convert backtick time shortcuts on send. The picker below copies markup.",
    Unindent: "Remove codeblock indentation on send/edit. Native display patches are unsupported.",
    TextReplace: "Ordered simple and regex rules on send. Rule-sharing channel is exempt."
};
async function api(path, method = "GET", value) {
    const response = await fetch(path, {
        method,
        headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json"
        },
        ...(value === undefined ? {} : { body: JSON.stringify(value) })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
}
function notify(message) {
    $("notice").textContent = message;
}
function render(value) {
    settings = value;
    $("plugins").replaceChildren();
    for (const [name, enabled] of Object.entries(settings.plugins)) {
        const row = document.createElement("div");
        row.className = "plugin";
        const label = document.createElement("label");
        label.className = "check";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = enabled;
        input.id = "plugin-" + name;
        label.append(input, document.createTextNode(name));
        const detail = document.createElement("p");
        detail.textContent = descriptions[name];
        row.append(label, detail);
        $("plugins").append(row);
    }
    for (const key of ["userList", "roleList"]) $(key).value = settings.noReplyMention[key];
    for (const key of ["shouldPingListed", "inverseShiftReply"]) $(key).checked = settings.noReplyMention[key];
    $("replaceMessageContents").checked = settings.sendTimestamps.replaceMessageContents;
    for (const key of ["stringRules", "regexRules"]) $(key).value = JSON.stringify(settings.textReplace[key], null, 2);
}
async function action(button, run) {
    button.disabled = true;
    try {
        await run();
    } catch (error) {
        notify(error.message);
    } finally {
        button.disabled = false;
    }
}
$("save").onclick = () =>
    action($("save"), async () => {
        const next = structuredClone(settings);
        for (const name of Object.keys(next.plugins)) next.plugins[name] = $("plugin-" + name).checked;
        for (const key of ["userList", "roleList"]) next.noReplyMention[key] = $(key).value;
        for (const key of ["shouldPingListed", "inverseShiftReply"]) next.noReplyMention[key] = $(key).checked;
        next.sendTimestamps.replaceMessageContents = $("replaceMessageContents").checked;
        for (const key of ["stringRules", "regexRules"]) next.textReplace[key] = JSON.parse($(key).value);
        render((await api("/api/settings", "PUT", next)).settings);
        notify("Saved. Previews use these settings. Restart an existing standalone host to apply them there.");
    });
$("preview").onclick = () =>
    action($("preview"), async () => {
        const result = await api("/api/preview", "POST", {
            kind: $("kind").value,
            channelId: $("channelId").value,
            messageId: "preview-edit",
            content: $("draft").value
        });
        $("output").textContent = result.result.cancel ? "Cancelled; draft retained." : result.result.content;
        notify("Preview only. Nothing was sent to Discord.");
    });
$("import").onchange = async event => {
    try {
        const file = event.target.files[0];
        if (!file) return;
        if (file.size > 1024 * 1024) throw new Error("Import exceeds 1 MiB");
        render((await api("/api/settings", "PUT", JSON.parse(await file.text()))).settings);
        notify("Imported and saved supported settings. Unsupported data is retained for export.");
    } catch (error) {
        notify(error.message);
    } finally {
        event.target.value = "";
    }
};
$("export").onclick = () =>
    action($("export"), async () => {
        const state = await api("/api/state");
        const url = URL.createObjectURL(
            new Blob([JSON.stringify(state.settings, null, 2)], { type: "application/json" })
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = "vencord-phoenix-settings.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
function timestamp() {
    const time = new Date($("date").value).getTime();
    $("timestamp").textContent = Number.isFinite(time)
        ? "<t:" + Math.round(time / 1000) + ":" + $("format").value + ">"
        : "Choose a date and time.";
}
const now = new Date();
$("date").value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
$("date").oninput = timestamp;
$("format").onchange = timestamp;
timestamp();
$("copy").onclick = () =>
    action($("copy"), async () => {
        if (!$("timestamp").textContent.startsWith("<t:")) throw new Error("Choose a valid date first");
        await navigator.clipboard.writeText($("timestamp").textContent);
        notify("Timestamp copied.");
    });
api("/api/state")
    .then(state => {
        render(state.settings);
        $("connection").textContent =
            state.connection + ". Settings and previews work locally; Phoenix is not connected.";
    })
    .catch(error => {
        $("connection").textContent = error.message;
    });
