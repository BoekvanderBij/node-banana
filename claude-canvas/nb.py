"""nb.py - Claude's command line for the open Node Banana canvas (see PLAN.md, README.md).

Standard library only. Every command prints JSON.

Several tabs can be open, each on its own project. Name yours on every command with
--project <name or path> (or set NB_PROJECT once); with one tab open it may be left out.

  python nb.py status                         every connected tab and its project
  python nb.py state                          nodes, edges, groups on the canvas
  python nb.py node <id>                      one node's full data
  python nb.py ops '<json list>' | -f file    any batch of ops (refs: "ref":"a" then "$a")
  python nb.py prompt <text> [--x X --y Y]    add a prompt node
  python nb.py model <id> <modelId> [--provider kie] [--param k=v ...]
  python nb.py connect <from> <to> [--handle image|text]
  python nb.py remove <id> [<id> ...]
  python nb.py fit [<id> ...]                 zoom Boek's view to these nodes
  python nb.py run <id> [<id> ...] --yes      COSTS MONEY: only after Boek's yes
  python nb.py stop
  python nb.py wait <id> [...] [--timeout 600] wait until these nodes are done
  python nb.py output <id> -o <file>          save a node's output image
  python nb.py save                           save the project file now; fails loudly when the save fails
  python nb.py verify                         save, then check the file on disk matches the canvas (before any reload)

A batch that runs paid nodes (run --yes, ops with "confirmed": true, extras.py run) refuses past the
job's budget and writes each paid node to the job's cost ledger (second-brain/meta/ledger.py). The job
is --job <folder with job.json>, else STUDIO_JOB, else the job.json above the tab's project folder;
with none, the run goes to the unassigned ledger.

Every answer ends with a save_status result. When the last save failed it is ok:false, nb.py
prints NOT SAVED on stderr and exits with code 3: stop and fix the save before anything else.
"""
import argparse, tempfile
import base64
import json
import os
import sys

# Titles and group names may hold characters the Windows console code page lacks (an arrow).
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ.get("NB_URL", "http://localhost:3000")
PROJECT = os.environ.get("NB_PROJECT") or None  # the tab to talk to; --project overrides
NOT_SAVED = None  # set when the tab reports that its last save failed
JOB = os.environ.get("STUDIO_JOB") or None  # the job folder for the cost ledger; --job overrides


def call(method, path, body=None, timeout=130):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8"))
        except Exception:
            return {"ok": False, "error": f"HTTP {e.code}"}
    except urllib.error.URLError as e:
        return {"ok": False, "error": f"Node Banana is not reachable at {BASE} ({e.reason}). Start it from the shortcut."}


def _refuse(msg):
    print(json.dumps({"ok": False, "error": msg}, indent=2, ensure_ascii=False))
    sys.exit(1)


def _ledger():
    """The cost ledger (second-brain/meta/ledger.py). Without it a paid run is refused."""
    import importlib.util
    for d in (os.environ.get("STUDIO_META"), os.path.expanduser("~/Files/second-brain/meta"), "D:/Files/second-brain/meta"):
        f = d and os.path.join(d, "ledger.py")
        if f and os.path.isfile(f):
            spec = importlib.util.spec_from_file_location("studio_ledger", f)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            return mod
    _refuse("Paid run refused: the cost ledger second-brain/meta/ledger.py was not found (set STUDIO_META to its folder).")


def ledger_gate(batch):
    """Before a batch that runs nodes with confirmed:true: price each node that has a model and test the
    job's budget. Returns (ledger, job, runs), or None when the batch starts no paid node."""
    want = [i for o in batch if isinstance(o, dict) and o.get("op") == "run" and o.get("confirmed") is True
            for i in (o.get("ids") or [])]
    if not want:
        return None
    st = one("state")
    nodes = {n["id"]: n for n in (st.get("nodes") or [])} if isinstance(st, dict) else {}
    tabs = call("GET", "/api/claude-canvas/ops").get("tabs") or []
    tab = next((t for t in tabs if PROJECT in (t.get("project"), t.get("path"))), tabs[0] if len(tabs) == 1 else {})
    runs = []
    for i in want:
        n = nodes.get(i)
        if n is None:  # a $ref or an unknown id: no model to price
            runs.append({"task": "nodebanana:%s:%s" % (tab.get("project"), i), "model": None})
            continue
        if not n.get("model"):
            continue  # free nodes (compare, crop, script) have no model
        p = n.get("parameters") or {}
        runs.append({"task": "nodebanana:%s:%s" % (tab.get("project"), i), "model": n["model"],
                     "resolution": p.get("resolution") or p.get("size") or p.get("mode"),
                     "seconds": p.get("duration"), "audio": bool(p.get("sound") or p.get("generate_audio"))})
    if not runs:
        return None
    L = _ledger()
    job = L.find_job(JOB, [tab.get("path")])
    L.gate(job, runs, _refuse)
    return L, job, runs


def ops(batch, timeout_ms=30000):
    paid = ledger_gate(batch)
    out = call("POST", "/api/claude-canvas/ops", {"ops": batch, "timeoutMs": timeout_ms, "project": PROJECT},
               timeout=timeout_ms / 1000 + 10)
    if out.get("warning"):
        print("warning: " + out["warning"], file=sys.stderr)
    global NOT_SAVED
    for r in out.get("results") or []:
        if r.get("op") == "save_status" and not r.get("ok"):
            NOT_SAVED = r.get("error")
            print("NOT SAVED: " + str(NOT_SAVED), file=sys.stderr)
    if paid and any(r.get("op") == "run" and r.get("ok") for r in out.get("results") or []):
        L, job, runs = paid
        script = os.path.basename(sys.argv[0]) + next((" " + x for x in sys.argv[1:] if x in ("run", "ops")), "")
        for r in runs:
            L.record(job, r, script)
    return out


def one(op, **args):
    out = ops([dict(op=op, **args)])
    if out.get("results"):
        r = out["results"][0]
        return r.get("result") if r.get("ok") else {"ok": False, "error": r.get("error")}
    return out


def value(v):
    try:
        return json.loads(v)
    except ValueError:
        return v


def save_output(res, path):
    img = res.get("outputImage")
    ref = res.get("outputImageRef")
    if isinstance(img, str) and img.startswith("data:"):
        open(path, "wb").write(base64.b64decode(img.split(",", 1)[1]))
    elif isinstance(img, str) and img.startswith(("http://", "https://", "/")):
        url = img if img.startswith("http") else BASE + img
        with urllib.request.urlopen(url, timeout=120) as r:
            open(path, "wb").write(r.read())
    elif ref and res.get("projectPath"):
        folder = os.path.join(res["projectPath"], "generations")
        hits = [f for f in os.listdir(folder) if f.startswith(str(ref))] if os.path.isdir(folder) else []
        if not hits:
            return {"ok": False, "error": f"Output ref {ref} not found in {folder}."}
        with open(os.path.join(folder, hits[0]), "rb") as src:
            open(path, "wb").write(src.read())
    else:
        return {"ok": False, "error": "This node has no output image yet.", "status": res.get("status"), "nodeError": res.get("error")}
    return {"ok": True, "saved": os.path.abspath(path)}


LAYOUT_OPS = {"add_node", "connect", "move_node", "layout", "group", "add_to_group", "resize", "normalize", "update_node"}


def layout_check(batch, out):
    """After a batch that places, wires or groups nodes: check every lane it touched (lint.py) and draw the canvas
    overview, so a layout fault is in the answer of the batch that made it (Boek, 15 Dec 2026)."""
    if not any(o.get("op") in LAYOUT_OPS for o in batch) or not isinstance(out, dict):
        return
    ids = set()
    for o in batch:
        for k in ("id", "from", "to"):
            if isinstance(o.get(k), str):
                ids.add(o[k])
        for v in (o.get("ids") or []) + [n.get("id") for n in (o.get("nodes") or []) if isinstance(n, dict)]:
            if isinstance(v, str):
                ids.add(v)
    for r in out.get("results") or []:
        if r.get("op") == "add_node" and isinstance(r.get("result"), dict):
            ids.add(r["result"].get("id"))
    st = one("state")
    if not isinstance(st, dict) or "nodes" not in st:
        return
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import lint
    keys = lint.lanes_of(st, ids)
    report, bright = {}, set()
    for key in sorted(keys):
        if key.startswith("node:"):
            nodes = {n["id"]: lint.sized(n) for n in st["nodes"]}  # a Crop/Nano Banana pair is checked outside lanes too
            report[key[5:]] = ["not in a lane: no lane code and no group"] + lint.crop_shape_problems(st, nodes, {key[5:]})
            bright.add(key[5:])
            continue
        r = lint.check(st, key)
        if r:
            report[key] = r["problems"] or ["clean"]
            bright |= {n["id"] for n in r["lane"]}
    tag = "".join(c if c.isalnum() else "-" for c in (PROJECT or st.get("project") or "canvas"))
    path = os.path.join(tempfile.gettempdir(), "nb-overview-%s.png" % tag)
    try:
        lint.overview(st, bright, path)
    except Exception as e:  # the map is a help; the check above is the gate
        path = "overview failed: %s" % e
    out["layout"] = {"lanes": report, "overview": path}
    bad = sum(1 for v in report.values() if v != ["clean"])
    print(("LAYOUT: %d lane(s) not clean, see \"layout\" and look at %s" % (bad, path)) if bad
          else "layout: clean (%s)" % ", ".join(sorted(report)), file=sys.stderr)


class _Sub(argparse.ArgumentParser):
    """Every command also takes --project, before or after its own arguments."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.add_argument("--project", default=argparse.SUPPRESS, help="project name or path of the tab to use")
        self.add_argument("--job", default=argparse.SUPPRESS, help="job folder (holds job.json) for the cost ledger")


def main():
    global PROJECT, JOB
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--project", default=argparse.SUPPRESS, help="project name or path of the tab to use (env NB_PROJECT)")
    p.add_argument("--job", default=argparse.SUPPRESS, help="job folder (holds job.json) for the cost ledger (env STUDIO_JOB)")
    sub = p.add_subparsers(dest="cmd", required=True, parser_class=_Sub)
    sub.add_parser("status")
    sub.add_parser("state")
    s = sub.add_parser("node"); s.add_argument("id")
    s = sub.add_parser("ops"); s.add_argument("json", nargs="?"); s.add_argument("-f", "--file"); s.add_argument("--timeout", type=int, default=30); s.add_argument("--no-layout-check", action="store_true")
    s = sub.add_parser("prompt"); s.add_argument("text"); s.add_argument("--x", type=float, default=0); s.add_argument("--y", type=float, default=0); s.add_argument("--title")
    s = sub.add_parser("model"); s.add_argument("id"); s.add_argument("modelId"); s.add_argument("--provider", default="kie"); s.add_argument("--param", action="append", default=[])
    s = sub.add_parser("connect"); s.add_argument("src"); s.add_argument("dst"); s.add_argument("--handle", default="image")
    s = sub.add_parser("remove"); s.add_argument("ids", nargs="+")
    s = sub.add_parser("fit"); s.add_argument("ids", nargs="*")
    s = sub.add_parser("run"); s.add_argument("ids", nargs="+"); s.add_argument("--yes", action="store_true")
    sub.add_parser("stop")
    s = sub.add_parser("wait"); s.add_argument("ids", nargs="+"); s.add_argument("--timeout", type=int, default=600)
    s = sub.add_parser("output"); s.add_argument("id"); s.add_argument("-o", "--out", required=True); s.add_argument("--handle", help="one of several outputs, e.g. image-room on a 3D camera node")
    sub.add_parser("save")
    sub.add_parser("verify")
    a = p.parse_args()
    PROJECT = getattr(a, "project", None) or PROJECT
    JOB = getattr(a, "job", None) or JOB

    if a.cmd == "status":
        out = call("GET", "/api/claude-canvas/ops" + ("?project=" + urllib.parse.quote(PROJECT) if PROJECT else ""))
    elif a.cmd == "state":
        out = one("state")
    elif a.cmd == "node":
        out = one("get_node", id=a.id)
    elif a.cmd == "ops":
        raw = open(a.file, encoding="utf-8").read() if a.file else (a.json if a.json else sys.stdin.read())
        batch = json.loads(raw)
        batch = batch if isinstance(batch, list) else batch["ops"]
        out = ops(batch, a.timeout * 1000)
        if not a.no_layout_check:
            layout_check(batch, out)
    elif a.cmd == "prompt":
        out = one("add_node", type="prompt", x=a.x, y=a.y, data={"prompt": a.text}, title=a.title)
    elif a.cmd == "model":
        params = dict((kv.split("=", 1)[0], value(kv.split("=", 1)[1])) for kv in a.param)
        out = one("set_model", id=a.id, modelId=a.modelId, provider=a.provider, params=params)
    elif a.cmd == "connect":
        out = one("connect", **{"from": a.src, "to": a.dst, "fromHandle": a.handle})
    elif a.cmd == "remove":
        out = ops([{"op": "remove_node", "id": i} for i in a.ids])
    elif a.cmd == "fit":
        out = one("fit", ids=a.ids)
    elif a.cmd == "run":
        # The tab refuses paid nodes without confirmed:true; free nodes (Script, Resize) run as they are
        out = one("run", ids=a.ids, confirmed=bool(a.yes))
    elif a.cmd == "stop":
        out = one("stop")
    elif a.cmd == "wait":
        end = time.time() + a.timeout
        while True:
            st = one("state")
            if not isinstance(st, dict) or "nodes" not in st:
                out = st
                break
            nodes = {n["id"]: n for n in st["nodes"]}
            busy = [i for i in a.ids if nodes.get(i, {}).get("status") == "loading"]
            if not busy and not (st.get("running") and set(st.get("runningNodes") or []) & set(a.ids)):
                out = {i: {"status": nodes.get(i, {}).get("status"), "error": nodes.get(i, {}).get("error"),
                           "hasOutput": nodes.get(i, {}).get("hasOutput", False)} for i in a.ids}
                break
            if time.time() > end:
                out = {"ok": False, "error": "timeout", "stillRunning": busy}
                break
            time.sleep(4)
    elif a.cmd == "output":
        res = one("output", id=a.id, **({"handle": a.handle} if a.handle else {}))
        out = save_output(res, a.out) if isinstance(res, dict) and "outputImage" in res else res
    elif a.cmd == "save":
        out = one("save")
    elif a.cmd == "verify":
        out = ops([{"op": "save"}, {"op": "verify"}])
    print(json.dumps(out, indent=2, ensure_ascii=False))
    if NOT_SAVED:
        sys.exit(3)


if __name__ == "__main__":
    main()
