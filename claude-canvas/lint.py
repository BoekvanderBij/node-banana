"""Layout check for one lane of a Node Banana canvas (fork-only, claude-canvas, 15 Dec 2026).

    python3 claude-canvas/lint.py --project <name> <lane letter or group id> [--map out.png]

Reads `state` and reports what makes a flow hard to read, so the layout is checked from data
instead of by eye. Rules (Boek, 15 Dec 2026):
  1. Every node title starts with the lane code: one capital letter + two digits ("M07 · ...").
  2. Numbers follow the data: every wire runs from a lower number to a higher one, no duplicates.
  3. Wires run left to right within a row; a wire down into a lower row may run left.
  4. Nothing overlaps.
  5. Every node of the lane is in one group, and that group holds nothing else.
  6. An image that feeds more than one input goes through a router; one that feeds one input wires straight in
     (README, "Routers").
  7. Wires are elbow lines (the project's edgeStyle is angular, op edge_style), and no wire runs behind another
     node, except a node of the wire's own row: both ends overlap in height (Boek, 21 Dec 2026).
  10. Nodes in one row share one top edge: tops closer than 250 px must match within 2 px (routers among
      routers: a router sits at its wire's height; routers stacked in one column are exempt).
  8. 200 px of clear canvas around the lane: no node of another lane or group inside it.
  11. Every image node is the standard width (state gives it as "std", 640): all images are the same width and
      only the height changes (Boek, 20 Dec 2026; src/claude-canvas/imageWidth.ts).
  9. One image per input: no two image wires on one input (a router holds one image too). Video, 3D, GIF,
     gallery, video stitch and ComfyUI nodes are exempt (src/claude-canvas/imageSlots.ts).
  12. A Crop feeding a Nano Banana node's image input (directly or through routers) has the shape that node
      returns, so the result pastes back without stretch (21 Dec 2026). The node's model comes from its
      selectedModel (state: `model`), its aspect from parameters.aspect_ratio: nano-banana-3 returns NB3's pixels,
      nano-banana-2-1 and nano-banana-pro 2.1's (scripts/_box.py ASPECTS); other models and aspect "auto" are
      skipped. A crop in a fixed shape must name that model (missing = nb21) and that aspect; a free or snap
      crop's box must be within 0.3% of the model's pixel ratio for the aspect.
--map draws the lane as boxes, titles and wires (readable at any zoom). --overview draws the whole canvas the way
the minimap does (same data: every node's place and measured size), with group names, the lane bright, the rest dim
and every wire that crosses from one group to another in red: those are the lines across the canvas. nb.py runs this
check after every batch that adds, wires, moves or groups nodes (15 Dec 2026), so a layout fault shows up in the
answer of the batch that made it. Sizes come from `state` (w, h); a tab on older code
reports none, and the check then uses the usual sizes per node type (marked "est.").
"""
import argparse, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def _aspects():
    """The model pixel tables from scripts/_box.py (same as src/claude-canvas/cropBox.ts), loaded by path so the
    scripts folder does not go on sys.path of nb.py, which imports this file."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("nb_box", os.path.join(HERE, "scripts", "_box.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.ASPECTS


ASPECTS = _aspects()
CODE = re.compile(r"^([A-Z])(\d{2})\b")
EST = {"sceneCamera": (640, 620), "prompt": (480, 300), "router": (220, 120), "imageInput": (640, 427), "nanoBanana": (640, 430),
       "imageCompare": (640, 477), "script": (640, 480), "cropBox": (640, 520), "maskChanges": (640, 830),
       "pasteBack": (640, 500), "note": (400, 200),
       "photocraftLink": (640, 790)}  # image nodes at the standard width, 640 (20 Dec 2026)


def state(project):
    env = dict(os.environ, NB_PROJECT=project) if project else os.environ
    out = subprocess.run([sys.executable, os.path.join(HERE, "nb.py"), "state"], capture_output=True, text=True, env=env)
    if out.returncode:
        sys.exit(out.stderr or out.stdout)
    return json.loads(out.stdout)


def curve(A, B, steps=20):
    """The wire from A's output to B's input as an elbow line (React Flow's smooth step), sampled along each leg."""
    sx, sy = A["x"] + A["w"], A["y"] + A["h"] / 2
    tx, ty = B["x"], B["y"] + B["h"] / 2
    if tx >= sx + 40:
        mx = (sx + tx) / 2
        corners = [(sx, sy), (mx, sy), (mx, ty), (tx, ty)]
    else:
        my = (sy + ty) / 2
        corners = [(sx, sy), (sx + 20, sy), (sx + 20, my), (tx - 20, my), (tx - 20, ty), (tx, ty)]
    pts = []
    for (x0, y0), (x1, y1) in zip(corners, corners[1:]):
        pts += [(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps) for i in range(steps + 1)]
    return pts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--project")
    ap.add_argument("lane", help="lane letter (M) or group id (group-26)")
    ap.add_argument("--map")
    ap.add_argument("--overview")
    a = ap.parse_args()
    s = state(a.project)
    r = check(s, a.lane)
    if r is None:
        sys.exit("No nodes in lane %s." % a.lane)
    report(r)
    if a.map:
        draw(r["lane"], r["edges"], r["nodes"], a.map)
        print("map:", a.map)
    if a.overview:
        overview(s, {n["id"] for n in r["lane"]}, a.overview)
        print("overview:", a.overview)


ALIGN_TOL, ALIGN_NEAR = 2, 250  # tops closer than ALIGN_NEAR are one row and must match within ALIGN_TOL px


def sized(n):
    if not n.get("w") or not n.get("h"):
        n["w"], n["h"] = EST.get(n["type"], (960, 700)); n["est"] = True
    return n


def check(s, key):
    """Layout problems of one lane: key = lane letter or group id. None when the lane has no nodes."""
    nodes = {n["id"]: sized(n) for n in s["nodes"]}
    if key.startswith("group-"):
        lane = [n for n in s["nodes"] if n.get("group") == key]
    else:
        lane = [n for n in s["nodes"] if CODE.match(n.get("title") or "") and CODE.match(n["title"]).group(1) == key]
    if not lane:
        return None
    ids = {n["id"] for n in lane}
    est = any(n.get("est") for n in lane)
    problems, skips = [], []
    if s.get("edgeStyle") == "curved":
        problems.append('wires are curved: send {"op": "edge_style", "style": "angular"}')
    num = {}
    for n in lane:
        m = CODE.match(n.get("title") or "")
        if not m:
            problems.append("no lane code: %s %r" % (n["id"], n.get("title")))
        else:
            num[n["id"]] = int(m.group(2))
    seen = {}
    for i, k in num.items():
        if k in seen:
            problems.append("number %02d used twice: %s, %s" % (k, seen[k], i))
        seen[k] = i
    for n in lane:  # rule 11
        if n.get("std") and n.get("w") and abs(n["w"] - n["std"]) > 1:
            problems.append("image node not at the standard width: %s is %d wide, all image nodes are %d" % (n["id"], n["w"], n["std"]))
    letters = {CODE.match(n["title"]).group(1) for n in lane if CODE.match(n.get("title") or "")}
    if len(letters) > 1:
        problems.append("more than one lane letter: %s" % sorted(letters))
    edges = [e for e in s["edges"] if e["from"] in ids or e["to"] in ids]
    name = lambda i: (nodes[i].get("title") or i).split(" · ")[0] if i in nodes else i
    for e in edges:
        f, t = e["from"], e["to"]
        if f not in ids or t not in ids:
            problems.append("wire leaves the lane: %s -> %s" % (name(f), name(t)))
            continue
        if f in num and t in num and num[f] >= num[t]:
            problems.append("number goes down along a wire: %s -> %s" % (name(f), name(t)))
        A, B = nodes[f], nodes[t]
        if A["x"] + A["w"] > B["x"] + 5 and A["y"] + A["h"] > B["y"]:
            problems.append("wire runs right to left: %s -> %s" % (name(f), name(t)))
        same_row = A["y"] < B["y"] + B["h"] and B["y"] < A["y"] + A["h"]  # may run behind its row's nodes (rule 7)
        for C in ([] if same_row else lane):
            if C["id"] in (f, t):
                continue
            if any(C["x"] + 10 < px < C["x"] + C["w"] - 10 and C["y"] + 10 < py < C["y"] + C["h"] - 10 for px, py in curve(A, B)):
                msg = "wire %s -> %s runs behind %s" % (name(f), name(t), name(C["id"]))
                if msg not in problems:
                    problems.append(msg)
    fan = {}
    for e in edges:
        if e["from"] in ids and e["to"] in ids and nodes[e["from"]]["type"] == "imageInput":
            fan.setdefault(e["from"], []).append(e["to"])
    for f, ts in fan.items():
        if len(ts) > 1 and any(nodes[t]["type"] != "router" for t in ts):
            problems.append("image feeds %d inputs without a router: %s" % (len(ts), name(f)))
    exempt = {"generateVideo", "generate3d", "gifEncoder", "outputGallery", "videoStitch", "comfyApp"}
    per_input = {}
    for e in edges:
        h = e.get("toHandle") or "image"
        if e["to"] in ids and nodes[e["to"]]["type"] not in exempt and (h.startswith("image") or h == "generic-input") \
                and (e.get("fromHandle") or "image").startswith("image"):
            per_input.setdefault((e["to"], "image" if h == "generic-input" else h), []).append(e["from"])
    for (t, h), fs in per_input.items():
        if len(fs) > 1:
            problems.append("%d images on one input: %s.%s <- %s" % (len(fs), name(t), h, ", ".join(name(f) for f in fs)))
    tops = sorted(lane, key=lambda n: n["y"])
    for i, A in enumerate(tops):
        for B in tops[i + 1:]:
            if (A["type"] == "router") != (B["type"] == "router"):
                continue  # a router sits at its wire's height, not on the row's top edge
            if A["type"] == B["type"] == "router" and abs(A["x"] - B["x"]) <= ALIGN_TOL:
                continue  # routers stacked in one column, one every 120
            dy = B["y"] - A["y"]
            if dy > ALIGN_NEAR:
                break
            if dy > ALIGN_TOL:
                problems.append("not aligned: %s and %s tops differ by %d px (same row: one top edge)" % (name(A["id"]), name(B["id"]), round(dy)))
    L = sorted(lane, key=lambda n: (n["x"], n["y"]))
    for i, A in enumerate(L):
        for B in L[i + 1:]:
            if A["x"] < B["x"] + B["w"] and B["x"] < A["x"] + A["w"] and A["y"] < B["y"] + B["h"] and B["y"] < A["y"] + A["h"]:
                problems.append("overlap: %s and %s" % (name(A["id"]), name(B["id"])))
    bx0 = min(n["x"] for n in lane) - 200; by0 = min(n["y"] for n in lane) - 200
    bx1 = max(n["x"] + n["w"] for n in lane) + 200; by1 = max(n["y"] + n["h"] for n in lane) + 200
    for n in s["nodes"]:
        if n["id"] in ids:
            continue
        w, h = n["w"], n["h"]
        if n["x"] < bx1 and bx0 < n["x"] + w and n["y"] < by1 and by0 < n["y"] + h:
            problems.append("too close to the lane: %s %r" % (n["id"], n.get("title")))
    problems.extend(crop_shape_problems(s, nodes, ids))  # rule 12
    groups = {n.get("group") for n in lane}
    if len(groups) != 1 or None in groups:
        problems.append("lane spread over groups: %s" % sorted(map(str, groups)))
    else:
        g = groups.pop()
        stray = [n["id"] for n in s["nodes"] if n.get("group") == g and n["id"] not in ids]
        if stray:
            problems.append("group %s also holds: %s" % (g, ", ".join(stray)))
    return {"key": key, "lane": lane, "edges": edges, "nodes": nodes, "problems": problems, "skips": skips, "est": est}


NB_MODELS = {"nano-banana-3": "nb3", "nano-banana-2-1": "nb21", "nano-banana-pro": "nb21"}  # model id -> shape table
SHAPE_TOL = 0.003  # a free or snap crop within 0.3% of the model's pixel ratio fits back without visible stretch


def crops_into(s, nodes, nid):
    """The Crop nodes whose crop (output `image`) reaches the main image input of node nid, directly or through routers."""
    found, seen = [], {nid}
    todo = [(nid, ("image",))]
    while todo:
        t, handles = todo.pop()
        for e in s["edges"]:
            if e["to"] != t or (e.get("toHandle") or "image") not in handles or e["from"] in seen:
                continue
            seen.add(e["from"])
            src = nodes.get(e["from"])
            if not src:
                continue
            if src["type"] == "cropBox" and (e.get("fromHandle") or "image") == "image":
                found.append(src)
            elif src["type"] == "router":
                todo.append((src["id"], ("image", "generic-input")))
    return found


def crop_shape_problems(s, nodes, ids):
    """Rule 12 for every Crop -> Nano Banana pair with either end among ids (a lane, or the nodes a batch touched), so
    changing the crop or the model's node both bring it up, also when the two sit in different lanes or none."""
    out = []
    for n in s["nodes"]:
        if n["type"] == "nanoBanana":
            out += [p for c, p in _crop_shape_pairs(s, nodes, nodes.get(n["id"], n)) if c in ids or n["id"] in ids]
    return out


def _crop_shape_pairs(s, nodes, n):
    """(crop id, problem) for each crop on one Nano Banana node's image input whose shape is not what the node returns."""
    model_id = (n.get("model") or "").split(":", 1)[-1]   # state gives selectedModel as provider:modelId
    model = NB_MODELS.get(model_id)
    aspect = (n.get("parameters") or {}).get("aspect_ratio") if isinstance(n.get("parameters"), dict) else None
    if not model or not aspect or aspect == "auto" or aspect not in ASPECTS[model]:
        return []
    pw, ph = ASPECTS[model][aspect]
    want = pw / ph
    out = []
    for c in crops_into(s, nodes, n["id"]):
        crop = c.get("crop") or {}
        mode, cmodel, b = crop.get("mode") or "free", crop.get("model") or "nb21", crop.get("box")
        ratio = (b["x1"] - b["x0"]) / (b["y1"] - b["y0"]) if b and b["y1"] != b["y0"] else None
        if mode in ("free", "snap"):
            bad = ratio is not None and abs(ratio / want - 1) > SHAPE_TOL
        else:
            bad = cmodel != model or mode != aspect
        if bad:
            out.append((c["id"], "crop shape does not match the model it feeds: %s (%s %s, box %s) -> %s (%s %s, returns %s)" % (
                c["id"], cmodel, mode, "%.4f" % ratio if ratio else "none", n["id"], model_id, aspect, "%.4f" % want)))
    return out


def report(r, out=sys.stdout):
    print("%d nodes, %d wires%s" % (len(r["lane"]), len(r["edges"]), " (sizes est.)" if r["est"] else ""), file=out)
    print("\n".join("- " + p for p in r["problems"]) if r["problems"] else "clean", file=out)
    if r["skips"]:
        print("skip wires along the row (allowed):\n" + "\n".join("  " + p for p in r["skips"]), file=out)


def lanes_of(s, ids):
    """The lanes the given nodes belong to: their lane letter, else their group, else the node itself."""
    keys = set()
    for n in s["nodes"]:
        if n["id"] in ids:
            m = CODE.match(n.get("title") or "")
            keys.add(m.group(1) if m else (n.get("group") or "node:" + n["id"]))
    return keys


def overview(s, bright, out):
    """The whole canvas as the minimap shows it, plus group names and the wires that cross between groups."""
    from PIL import Image, ImageDraw, ImageFont
    nodes = {n["id"]: sized(n) for n in s["nodes"]}
    if not nodes:
        return
    x0 = min(n["x"] for n in nodes.values()) - 400; y0 = min(n["y"] for n in nodes.values()) - 400
    x1 = max(n["x"] + n["w"] for n in nodes.values()) + 400; y1 = max(n["y"] + n["h"] for n in nodes.values()) + 400
    k = min(2400 / (x1 - x0), 2400 / (y1 - y0))
    im = Image.new("RGB", (int((x1 - x0) * k), int((y1 - y0) * k)), (24, 24, 26)); d = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 20)
    except OSError:
        font = ImageFont.load_default()
    P = lambda x, y: ((x - x0) * k, (y - y0) * k)
    names = {g["id"]: g.get("name") or g["id"] for g in s.get("groups", [])}
    boxes = {}
    for n in nodes.values():
        g = n.get("group")
        if g:
            b = boxes.setdefault(g, [n["x"], n["y"], n["x"] + n["w"], n["y"] + n["h"]])
            b[:] = [min(b[0], n["x"]), min(b[1], n["y"]), max(b[2], n["x"] + n["w"]), max(b[3], n["y"] + n["h"])]
    for g, b in boxes.items():
        d.rectangle([P(b[0] - 60, b[1] - 60), P(b[2] + 60, b[3] + 60)], outline=(110, 110, 118), width=2)
    for e in s["edges"]:
        A, B = nodes.get(e["from"]), nodes.get(e["to"])
        if A and B:
            cross = A.get("group") != B.get("group")
            hot = e["from"] in bright or e["to"] in bright
            if cross or hot:
                d.line([P(*q) for q in curve(A, B, 30)], fill=(235, 70, 60) if cross else (200, 200, 120), width=3 if cross else 1)
    for n in nodes.values():
        on = n["id"] in bright
        d.rectangle([P(n["x"], n["y"]), P(n["x"] + n["w"], n["y"] + n["h"])],
                    fill=(90, 150, 230) if on else (62, 62, 68), outline=(230, 230, 230) if on else None)
    for g, b in boxes.items():
        a = P(b[0] - 60, b[1] - 60)
        t = names.get(g, g)[:60]
        d.rectangle([a, (a[0] + d.textlength(t, font=font) + 8, a[1] + 24)], fill=(24, 24, 26))
        d.text((a[0] + 4, a[1] + 2), t, fill=(235, 235, 235), font=font)
    im.save(out)


def draw(lane, edges, nodes, out):
    from PIL import Image, ImageDraw, ImageFont
    x0 = min(n["x"] for n in lane) - 100; y0 = min(n["y"] for n in lane) - 100
    x1 = max(n["x"] + n["w"] for n in lane) + 100; y1 = max(n["y"] + n["h"] for n in lane) + 100
    k = 2400 / (x1 - x0)
    im = Image.new("RGB", (2400, int((y1 - y0) * k)), (24, 24, 26)); d = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 18)
    except OSError:
        font = ImageFont.load_default()
    P = lambda x, y: ((x - x0) * k, (y - y0) * k)
    col = {"imageInput": (70, 110, 170), "router": (90, 90, 95), "prompt": (120, 100, 60)}
    for e in edges:
        if e["from"] in nodes and e["to"] in nodes:
            A, B = nodes[e["from"]], nodes[e["to"]]
            d.line([P(*q) for q in curve(A, B)], fill=(200, 200, 120), width=2)
    for n in lane:
        a, b = P(n["x"], n["y"]), P(n["x"] + n["w"], n["y"] + n["h"])
        d.rectangle([a, b], outline=(220, 220, 220), fill=col.get(n["type"], (60, 60, 64)))
        words, line, lines = (n.get("title") or n["id"]).split(), "", []
        for w in words:
            if d.textlength(line + " " + w, font=font) > (b[0] - a[0]) - 8 and line:
                lines.append(line); line = w
            else:
                line = (line + " " + w).strip()
        lines.append(line)
        for i, t in enumerate(lines[:4]):
            d.text((a[0] + 4, a[1] + 4 + 20 * i), t, fill=(255, 255, 255), font=font)
    im.save(out)


if __name__ == "__main__":
    main()
