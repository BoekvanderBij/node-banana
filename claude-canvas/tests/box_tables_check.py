"""Checks that the shape tables of the Crop node and the Python scripts agree (fork-only, claude-canvas).

    python3 claude-canvas/tests/box_tables_check.py

Compares NB_ASPECTS and NB3_ASPECTS in src/claude-canvas/cropBox.ts with ASPECTS in
claude-canvas/scripts/_box.py, and every `nb-` and `nb3-` ratio name in _box.py with its model's
table. Prints PASS or the differences; exit code 1 when they differ. Free, no browser.
"""
import os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "claude-canvas", "scripts"))
from _box import ASPECTS, RATIOS  # noqa: E402


def ts_table(src, name):
    m = re.search(r"export const %s: Aspect\[\] = \[(.*?)\];" % name, src, re.S)
    if not m:
        sys.exit("FAIL  %s not found in cropBox.ts" % name)
    rows = re.findall(r'name: "([^"]+)", w: (\d+), h: (\d+)', m.group(1))
    return {n: (int(w), int(h)) for n, w, h in rows}


src = open(os.path.join(ROOT, "src", "claude-canvas", "cropBox.ts"), encoding="utf-8").read()
ts = {"nb21": ts_table(src, "NB_ASPECTS"), "nb3": ts_table(src, "NB3_ASPECTS")}
faults = []
for model, table in ts.items():
    if table != ASPECTS[model]:
        faults.append("%s: cropBox.ts %s != _box.py %s" % (model, table, ASPECTS[model]))
for name, r in RATIOS.items():
    prefix, _, aspect = name.rpartition("-")
    model = {"nb": "nb21", "nb3": "nb3"}.get(prefix)
    if model and ts[model].get(aspect) != r:
        faults.append("%s in _box.py is %s, cropBox.ts %s %s is %s" % (name, r, model, aspect, ts[model].get(aspect)))
if not any(n.startswith("nb3-") for n in RATIOS):
    faults.append("_box.py has no nb3- ratios")
print("\n".join("FAIL  " + f for f in faults) if faults else "PASS  cropBox.ts and _box.py tables agree (%s)" % ", ".join(
    "%s: %d aspects" % (k, len(v)) for k, v in ts.items()))
sys.exit(1 if faults else 0)
