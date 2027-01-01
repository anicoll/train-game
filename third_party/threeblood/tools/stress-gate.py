#!/usr/bin/env python3
"""Run the shared stress gate for this repo's arms: threeblood, r188, threenative-web in a browser,
threeblood-native and threenative-native on the desktop. godot and threerust come from THREERUST.

    python3 tools/stress-gate.py capture <arm> <out.png> [--seconds 10] [--view close]
    python3 tools/stress-gate.py measure <arm> --run <n> [--now] [--settle 60] [--profile 15]
    python3 tools/stress-gate.py same <arm>

`measure` runs `same` first: an arm whose scene is not the r188 scene gets no row. `--checked` skips it
for the next runs of the same build.

The windows open on an invisible screen (tools/hidden-display). STRESS_VISIBLE=1 shows them. Do not mix both in one round.

ROWS, commit root and assets come from this repo; gate.py comes from THREERUST (~/projects/threerust).
"""
import importlib.util
import json
import os
import shlex
import shutil
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
THREERUST = os.path.expanduser(os.environ.get("THREERUST", "~/projects/threerust"))


def load_gate():
    path = os.path.join(THREERUST, "tools/gate.py")
    spec = importlib.util.spec_from_file_location("threerust_gate", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


gate = load_gate()


def launcher(arm, *command):
    directory = os.path.join(tempfile.gettempdir(), f"threeblood-stress-gate-{os.getuid()}")
    os.makedirs(directory, exist_ok=True)
    path = os.path.join(directory, arm)
    text = f"#!/bin/sh\nexec {shlex.join(command)} \"$@\"\n"
    current = open(path).read() if os.path.exists(path) else None
    if current != text:
        temp = f"{path}.{os.getpid()}"
        with open(temp, "w") as handle:
            handle.write(text)
        os.chmod(temp, 0o755)
        os.replace(temp, path)
    return path


def runnable(pid):
    children = {}
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/stat") as handle:
                ppid = int(handle.read().rsplit(")", 1)[1].split()[1])
        except (OSError, IndexError, ValueError):
            continue
        children.setdefault(ppid, []).append(int(entry))
    count = 0
    stack = [pid]
    while stack:
        current = stack.pop()
        for stat in os.listdir(f"/proc/{current}/task") if os.path.isdir(f"/proc/{current}/task") else []:
            try:
                with open(f"/proc/{current}/task/{stat}/stat") as handle:
                    if handle.read().rsplit(")", 1)[1].split()[0] in ("R", "D"):
                        count += 1
            except (OSError, IndexError):
                pass
        stack.extend(children.get(current, ()))
    return count


gate.ROOT = ROOT
gate.ROWS = os.path.join(ROOT, "docs/performance/rows")
gate.runnable = runnable
all_metrics = gate.metrics


def metrics(frames):
    """A frame without a GPU sample is unknown, not 0 ms. ThreeNative desktop samples about one frame in three."""
    row = all_metrics(frames)
    timed = [f for f in frames if f["GPUTime"] > 0]
    if len(timed) < len(frames):
        known = all_metrics(timed) if len(timed) >= gate.WINDOW else {"gpuP50": None, "gpuP95": None}
        row.update(gpuP50=known["gpuP50"], gpuP95=known["gpuP95"], gpuSampled=round(len(timed) / len(frames), 3))
    return row


gate.metrics = metrics
node, browser_arm = shutil.which("node") or "node", os.path.join(ROOT, "test/reference/arm.mjs")
native, threenative = os.path.join(ROOT, "dist-stress-native"), os.path.join(ROOT, "rivals/threenative")
for arm, command in {
        "threeblood": [node, browser_arm, "threeblood"],
        "r188": [node, browser_arm, "r188"],
        "threeblood-native": ["env", "STRESS_THREADS=1", f"{native}/threeblood-host", f"{native}/assets"],
        "threenative-web": [f"{threenative}/run-web"],
        "threenative-native": [f"{threenative}/run-native"]}.items():
    gate.ARMS[arm] = launcher(arm, *command)
# Thread variants of the same builds, so one-thread engines compare with one-thread engines.
# -mt: ThreeBlood runs Blood and the draw code on two threads, Godot uses its separate render thread.
# -1t: ThreeNative keeps its work on the game thread. Its desktop engine refuses zero job workers, so it has one.
godot = os.path.join(THREERUST, "rivals/godot/build/godot-gate.x86_64")
for arm, command in {
        "threeblood-mt": ["env", "STRESS_THREADS=2", gate.ARMS["threeblood"]],
        "threeblood-native-mt": ["env", "STRESS_THREADS=2", f"{native}/threeblood-host", f"{native}/assets"],
        "threenative-web-1t": ["env", "STRESS_THREADS=1", gate.ARMS["threenative-web"]],
        "threenative-native-1t": ["env", "TN_GPU_THREAD=0", "TN_RENDER_THREAD=0", "TN_JOB_WORKERS=1", gate.ARMS["threenative-native"]],
        # ThreeNative keeps static objects in saved shadow maps. -redraw draws all of them each frame, as the others do.
        "threenative-web-redraw": ["env", "STRESS_SHADOW_CACHE=0", gate.ARMS["threenative-web"]],
        "threenative-native-redraw": ["env", "STRESS_SHADOW_CACHE=0", gate.ARMS["threenative-native"]],
        # Godot 4.7.1 crashes on exit in this mode, after it wrote its files. The files decide.
        "godot-mt": ["sh", "-c", f'{shlex.quote(godot)} --resolution 1280x720 --render-thread separate "$@"; test -s "$STRESS_OUT"', "sh"],
}.items():
    gate.ARMS[arm] = launcher(arm, *command)


def same(arm):
    """Stops unless the arm draws the r188 scene. In the far view the humanoids cover 591 of 921,600
    pixels, so a picture without them still scores 99.9%. Those pixels get their own score."""
    import numpy as np
    from PIL import Image
    load = lambda path: np.asarray(Image.open(path).convert("RGB")).astype(int)
    golden = lambda name: load(os.path.join(ROOT, "test/stress/golden", name + ".png"))
    near = lambda a, b: abs(a - b).max(2) <= 8
    crowd = golden("crowd-t10")
    people = ~near(crowd, golden("static-t10"))
    with tempfile.TemporaryDirectory() as folder:
        shots = {}
        for view, seconds in (("orbit", 10), ("close", 10), ("close", 25))[:1 if arm.startswith("godot") else 3]:
            out = os.path.join(folder, f"{view}{seconds}.png")
            gate.main(["capture", arm, out, "--seconds", str(seconds), "--view", view])
            shots[view, seconds] = load(out)
    far = near(shots["orbit", 10], crowd)
    score = {"far": far.mean(), "people": far[people].mean()}
    if ("close", 10) in shots:
        score.update({"close": near(shots["close", 10], golden("close-t10")).mean(),
                      "close, 15 s later": near(shots["close", 25], golden("close-t25")).mean()})
    print(f"{arm} against r188:", ", ".join(f"{k} {100 * v:.2f}%" for k, v in score.items()))
    path = os.path.join(ROOT, "docs/performance/scene.json")
    scenes = json.load(open(path)) if os.path.exists(path) else {}
    scenes[arm] = {k: round(float(v), 4) for k, v in score.items()}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(scenes, open(path, "w"), indent=1)
    # Limits: far, close, people. A missing crowd scores 0% on people and about 81% on close.
    # ThreeNative refuses CSMShadowNode: its own shadow edges differ. Godot has another light model
    # and no close view. Both draw the same objects and poses (checked by eye, 2026-12-28).
    far_limit, close_limit, people_limit = {"godot": (0.83, 0, 0.85), "threenative-web": (0.99, 0.98, 0.9),
                                            "threenative-native": (0.99, 0.98, 0.9)}.get(
                                                arm.removesuffix("-mt").removesuffix("-1t").removesuffix("-redraw"), (0.99, 0.99, 0.9))
    close = min(score.get("close", 0), score.get("close, 15 s later", 0))
    if score["far"] < far_limit or close < close_limit or score["people"] < people_limit:
        raise SystemExit(f"gate: {arm} does not draw the r188 scene, no row")


if __name__ == "__main__":
    # The windows of the arms stay off the monitor. STRESS_VISIBLE=1 shows them.
    if len(sys.argv) > 1 and "HIDDEN_DISPLAY" not in os.environ and os.environ.get("STRESS_VISIBLE") != "1" and shutil.which("gamescope"):
        hidden = os.path.join(ROOT, "tools/hidden-display")
        os.execv(hidden, [hidden, sys.executable, *sys.argv])
    if sys.argv[2:3] in (["godot"], ["godot-mt"], ["threerust"]):
        gate.ROOT = THREERUST  # its assets and its commit
        gate.ARMS["threerust"] = os.environ.get("THREERUST_STRESS", gate.ARMS["threerust"])
    if sys.argv[1:2] == ["same"]:
        sys.exit(same(sys.argv[2]))
    # The first run of a session proves the scene, later runs of the same build do not repeat it.
    if sys.argv[1:2] == ["measure"] and "--checked" not in sys.argv:
        same(sys.argv[2])
    sys.exit(gate.main(sys.argv[1:]))
