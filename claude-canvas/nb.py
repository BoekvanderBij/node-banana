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
  python nb.py save                           save the project file now
"""
import argparse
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


def ops(batch, timeout_ms=30000):
    out = call("POST", "/api/claude-canvas/ops", {"ops": batch, "timeoutMs": timeout_ms, "project": PROJECT},
               timeout=timeout_ms / 1000 + 10)
    if out.get("warning"):
        print("warning: " + out["warning"], file=sys.stderr)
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


class _Sub(argparse.ArgumentParser):
    """Every command also takes --project, before or after its own arguments."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.add_argument("--project", default=argparse.SUPPRESS, help="project name or path of the tab to use")


def main():
    global PROJECT
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--project", default=argparse.SUPPRESS, help="project name or path of the tab to use (env NB_PROJECT)")
    sub = p.add_subparsers(dest="cmd", required=True, parser_class=_Sub)
    sub.add_parser("status")
    sub.add_parser("state")
    s = sub.add_parser("node"); s.add_argument("id")
    s = sub.add_parser("ops"); s.add_argument("json", nargs="?"); s.add_argument("-f", "--file"); s.add_argument("--timeout", type=int, default=30)
    s = sub.add_parser("prompt"); s.add_argument("text"); s.add_argument("--x", type=float, default=0); s.add_argument("--y", type=float, default=0); s.add_argument("--title")
    s = sub.add_parser("model"); s.add_argument("id"); s.add_argument("modelId"); s.add_argument("--provider", default="kie"); s.add_argument("--param", action="append", default=[])
    s = sub.add_parser("connect"); s.add_argument("src"); s.add_argument("dst"); s.add_argument("--handle", default="image")
    s = sub.add_parser("remove"); s.add_argument("ids", nargs="+")
    s = sub.add_parser("fit"); s.add_argument("ids", nargs="*")
    s = sub.add_parser("run"); s.add_argument("ids", nargs="+"); s.add_argument("--yes", action="store_true")
    sub.add_parser("stop")
    s = sub.add_parser("wait"); s.add_argument("ids", nargs="+"); s.add_argument("--timeout", type=int, default=600)
    s = sub.add_parser("output"); s.add_argument("id"); s.add_argument("-o", "--out", required=True)
    sub.add_parser("save")
    a = p.parse_args()
    PROJECT = getattr(a, "project", None) or PROJECT

    if a.cmd == "status":
        out = call("GET", "/api/claude-canvas/ops" + ("?project=" + urllib.parse.quote(PROJECT) if PROJECT else ""))
    elif a.cmd == "state":
        out = one("state")
    elif a.cmd == "node":
        out = one("get_node", id=a.id)
    elif a.cmd == "ops":
        raw = open(a.file, encoding="utf-8").read() if a.file else (a.json if a.json else sys.stdin.read())
        batch = json.loads(raw)
        out = ops(batch if isinstance(batch, list) else batch["ops"], a.timeout * 1000)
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
        res = one("output", id=a.id)
        out = save_output(res, a.out) if isinstance(res, dict) and "outputImage" in res else res
    elif a.cmd == "save":
        out = one("save")
    print(json.dumps(out, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
