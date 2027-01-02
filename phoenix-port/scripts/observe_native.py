# SPDX-License-Identifier: GPL-3.0-or-later
"""Bounded LLDB observations. No expression evaluation or application data reads."""
import hashlib
import json
import os
from pathlib import Path
import shlex
import time

PIN = "4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437"
PHASES = {"baseline", "typing", "send", "edit", "reply", "cancel", "channelChange"}
LIMIT = 500
ACTIVE = None


def digest(path):
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def load_candidates(path, binary):
    data = json.loads(path.read_text())
    if data.get("fixtureSHA256") != PIN or digest(binary) != PIN:
        raise ValueError("Expected the original pinned Phoenix executable")
    candidates = data.get("candidates", [])
    if not 1 <= len(candidates) <= 8:
        raise ValueError("Expected 1..8 bounded observation candidates")
    seen = set()
    with binary.open("rb") as stream:
        for candidate in candidates:
            address, offset, length = (candidate.get(k) for k in ("address", "offset", "size"))
            if not all(type(n) is int for n in (address, offset, length)) or address % 4 or offset < 0 or not 4 <= length <= 65536 or address in seen:
                raise ValueError("Invalid candidate range")
            stream.seek(offset)
            region = stream.read(length)
            if len(region) != length or hashlib.sha256(region).hexdigest() != candidate.get("sha256"):
                raise ValueError("Candidate bytes do not match the static audit")
            seen.add(address)
    return candidates


def frame_metadata(frame, target):
    address = frame.GetPCAddress()
    module = frame.GetModule()
    if not address.IsValid() or not module.IsValid():
        return {"unresolved": True}
    return {"module": module.GetFileSpec().GetFilename(),
            "uuid": module.GetUUIDString(), "fileAddress": address.GetFileAddress()}


class Observation:
    def __init__(self, target, output, candidates):
        self.target = target
        self.pid = target.GetProcess().GetProcessID()
        self.output = output
        self.breakpoints = {}
        self.phase = "baseline"
        self.data = {"schemaVersion": 1, "kind": "lldb-observation", "fixtureSHA256": PIN,
                     "nativeHooksVerified": False, "capabilities": [], "startedAt": time.time(),
                     "state": "recording", "maxHits": LIMIT, "candidates": candidates, "marks": [], "hits": []}

    def write(self):
        temporary = self.output.with_name(self.output.name + ".tmp")
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "w") as stream:
                json.dump(self.data, stream, indent=2)
                stream.write("\n")
            os.replace(temporary, self.output)
        finally:
            temporary.unlink(missing_ok=True)

    def disable(self):
        for ident in self.breakpoints:
            self.target.FindBreakpointByID(ident).SetEnabled(False)

    def capture(self, frame, location):
        bp = location.GetBreakpoint()
        thread = frame.GetThread()
        if bp.GetID() not in self.breakpoints or thread.GetProcess().GetProcessID() != self.pid:
            return True
        if len(self.data["hits"]) >= LIMIT:
            self.disable()
            return False
        self.data["hits"].append({"phase": self.phase, "time": time.time(),
            "candidate": self.breakpoints[bp.GetID()], "threadId": thread.GetThreadID(),
            "frames": [frame_metadata(thread.GetFrameAtIndex(i), self.target) for i in range(min(thread.GetNumFrames(), 12))]})
        if len(self.data["hits"]) == LIMIT:
            self.data["state"] = "limit-reached"
            self.disable()
        if len(self.data["hits"]) % 25 == 0 or len(self.data["hits"]) == LIMIT:
            self.write()
        return False


def on_hit(frame, location, internal_dict):
    if ACTIVE is None:
        return True
    try:
        return ACTIVE.capture(frame, location)
    except Exception:
        ACTIVE.disable()
        return True


def start(debugger, command, exe_ctx, result, internal_dict):
    global ACTIVE
    import lldb
    observation = None
    created_output = None
    try:
        if ACTIVE is not None:
            raise ValueError("Stop the current observation first")
        args = shlex.split(command)
        if len(args) != 1:
            raise ValueError('Usage: vp-observe-start "/absolute/path/report.json"')
        target = debugger.GetSelectedTarget()
        process = target.GetProcess()
        if not target.IsValid() or not process.IsValid() or process.GetState() != lldb.eStateStopped:
            raise ValueError("Select an authorized Phoenix debugging session and pause it first")
        binary = Path(target.GetExecutable().fullpath).resolve(strict=True)
        manifest = Path(__file__).resolve().parent.parent / "native/candidates.json"
        candidates = load_candidates(manifest, binary)
        output = Path(args[0]).expanduser().absolute()
        if not output.parent.is_dir():
            raise ValueError("The report directory must already exist")
        fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.close(fd)
        created_output = output
        observation = Observation(target, output, candidates)
        for candidate in candidates:
            address = target.ResolveFileAddress(candidate["address"])
            if not address.IsValid() or Path(address.GetModule().GetFileSpec().fullpath).resolve() != binary:
                raise ValueError("Candidate did not resolve in the pinned main executable")
            loaded = address.GetLoadAddress(target)
            if loaded == lldb.LLDB_INVALID_ADDRESS:
                raise ValueError("Executable is not loaded")
            bp = target.BreakpointCreateByAddress(loaded)
            if not bp.IsValid() or bp.GetNumLocations() != 1:
                if bp.IsValid():
                    target.BreakpointDelete(bp.GetID())
                raise ValueError("Unable to set an unambiguous observation breakpoint")
            observation.breakpoints[bp.GetID()] = candidate["address"]
            bp.SetScriptCallbackFunction(__name__ + ".on_hit")
        observation.write()
        ACTIVE = observation
        result.PutCString("Observation ready. Continue manually; vp-mark labels test actions; vp-observe-stop saves and removes probes.")
    except Exception as error:
        if observation:
            for ident in observation.breakpoints:
                observation.target.BreakpointDelete(ident)
        if created_output:
            created_output.unlink(missing_ok=True)
        result.SetError(str(error))


def mark(debugger, command, exe_ctx, result, internal_dict):
    try:
        if ACTIVE is None or command.strip() not in PHASES:
            raise ValueError("Active observation required; phase: " + ", ".join(sorted(PHASES)))
        if len(ACTIVE.data["marks"]) >= 100:
            raise ValueError("Mark limit reached")
        ACTIVE.phase = command.strip()
        ACTIVE.data["marks"].append({"phase": ACTIVE.phase, "time": time.time()})
        ACTIVE.write()
        result.PutCString("Phase: " + ACTIVE.phase)
    except Exception as error:
        result.SetError(str(error))


def stop(debugger, command, exe_ctx, result, internal_dict):
    global ACTIVE
    if ACTIVE is None:
        result.SetError("No active observation")
        return
    observation = ACTIVE
    for ident in observation.breakpoints:
        observation.target.BreakpointDelete(ident)
    ACTIVE = None
    observation.data["state"] = "stopped"
    observation.data["stoppedAt"] = time.time()
    try:
        observation.write()
        result.PutCString("Saved metadata-only observation: " + str(observation.output))
    except Exception as error:
        result.SetError(str(error))


def __lldb_init_module(debugger, internal_dict):
    for command, function in [("vp-observe-start", "start"), ("vp-mark", "mark"), ("vp-observe-stop", "stop")]:
        debugger.HandleCommand("command script add -f " + __name__ + "." + function + " " + command)
