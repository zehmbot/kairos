"""Kairos builds models in Blender: the entry the hub runs (src/server/blender.ts).

    blender --factory-startup --disable-autoexec --background --python-exit-code 1 --python build.py -- job.json

The job is JSON:
    { "result": "<path>", "builds": [ { "name", "recipe", "glb", "info", "sheet" (or null), "hash", "builder" } ] }
Recipes arrive already checked by the hub (ModelRecipeSchema). Each build starts from an empty scene. The result is
    { "blender": "5.3.1", "builds": [ { "name", "ok", "error"?, "seconds", "info"? } ] }
A build that fails doesn't stop the others.
"""

import json
import os
import sys
import time
import traceback

# Kairos folders stay clean: no compiled __pycache__ next to the tools.
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402

from kairos import checks, export, finish, sheet  # noqa: E402
from kairos import recipe as R  # noqa: E402


def _r(value):
    return round(float(value), 3)


def build_one(job):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    recipe = job["recipe"]
    copies, _ = R.build(recipe)
    if not copies:
        raise R.RecipeError("The recipe has no parts.")
    measured = checks.measure(recipe, copies)
    pivots = {part["group"]: None for part in recipe["parts"] if part.get("group")}
    pivots.update({name: group.get("pivot") for name, group in (recipe.get("groups") or {}).items()})
    finished = finish.merge(copies, pivots)
    tri_count = checks.triangles(finished)
    found, warned = checks.problems(recipe, measured, tri_count)
    export.write_glb(finished, job["glb"])

    lo, hi = measured["min"], measured["max"]
    info = {
        "kairos": "model-info/1",
        "name": job["name"],
        "hash": job["hash"],
        "builder": job["builder"],
        "blender": bpy.app.version_string,
        "size": [_r(hi.x - lo.x), _r(hi.y - lo.y), _r(hi.z - lo.z)],
        "bounds": {"min": [_r(v) for v in lo], "max": [_r(v) for v in hi]},
        "mount": recipe.get("mount", "floor"),
        "triangles": tri_count,
        "materials": sorted((recipe.get("materials") or {}).keys()),
        "meshes": [obj.name for obj in finished],
        "groups": {name: {"pivot": pivot or [0, 0, 0]} for name, pivot in pivots.items()},
        "boxes": [part["box"] for part in measured["parts"] if part["box"]],
        "seats": recipe.get("seats") or [],
        "spots": recipe.get("spots") or {},
        "problems": found,
        "warnings": warned,
    }
    export.write_json(info, job["info"])
    if job.get("sheet"):
        os.makedirs(os.path.dirname(job["sheet"]), exist_ok=True)
        sheet.draw(lo, hi, job["sheet"])
    return info


def main():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if not args:
        raise SystemExit("build.py needs a job file: blender ... --python build.py -- job.json")
    with open(args[0], encoding="utf-8") as handle:
        job = json.load(handle)
    results = []
    for one in job["builds"]:
        started = time.monotonic()
        try:
            info = build_one(one)
            results.append({"name": one["name"], "ok": True, "seconds": round(time.monotonic() - started, 2), "info": info})
        except R.RecipeError as error:
            results.append({"name": one["name"], "ok": False, "error": str(error), "seconds": round(time.monotonic() - started, 2)})
        except Exception as error:  # noqa: BLE001 - one bad recipe must not stop the others
            last = traceback.format_exc().strip().splitlines()[-1]
            results.append(
                {
                    "name": one["name"],
                    "ok": False,
                    "error": f"Blender could not build it: {error or last}",
                    "seconds": round(time.monotonic() - started, 2),
                }
            )
            traceback.print_exc()
    export.write_json({"blender": bpy.app.version_string, "builds": results}, job["result"])


main()
