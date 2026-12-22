"""Measures a built model and finds its problems, in plain words for Claude.

Physics boxes use the films' convention (Blocky's shapes.js): { x, y, z, w, h, d, rot } in metres around the box's
middle, `rot` the turn about Y in radians (three.js' rotation.y). A point is inside when
|dx*cos(rot) - dz*sin(rot)| <= w/2 and |dx*sin(rot) + dz*cos(rot)| <= d/2.
"""

import math

import bmesh

from . import recipe as R
from . import space

TOUCH = 0.005  # parts closer than 5 mm touch
DEFAULT_BUDGET = {"normal": 20000, "low": 2000}


def _r(value, places=3):
    return round(float(value), places)


def yaw_of(obj):
    m = space.TO_RECIPE @ obj.matrix_world
    x_axis = m.col[0].xyz
    return math.atan2(-x_axis.z, x_axis.x)


def physics_box(obj, label):
    points = R.world_points(obj)
    rot = yaw_of(obj)
    c, s = math.cos(rot), math.sin(rot)
    local = [(p.x * c - p.z * s, p.y, p.x * s + p.z * c) for p in points]
    lo = [min(p[i] for p in local) for i in range(3)]
    hi = [max(p[i] for p in local) for i in range(3)]
    lx, ly, lz = ((lo[i] + hi[i]) / 2 for i in range(3))
    # Back from the turned frame to the model's.
    x = lx * c + lz * s
    z = -lx * s + lz * c
    if abs(rot) < 1e-4 or abs(abs(rot) - math.pi) < 1e-4:
        rot = 0.0
    return {
        "part": label,
        "x": _r(x),
        "y": _r(ly),
        "z": _r(z),
        "w": _r(hi[0] - lo[0]),
        "h": _r(hi[1] - lo[1]),
        "d": _r(hi[2] - lo[2]),
        "rot": _r(rot, 4),
    }


def open_edges(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    count = sum(1 for edge in bm.edges if edge.is_boundary)
    bm.free()
    return count


def triangles(objects):
    return sum(len(poly.vertices) - 2 for obj in objects for poly in obj.data.polygons)


def _touch(a, b):
    (alo, ahi), (blo, bhi) = a, b
    return all(alo[i] <= bhi[i] + TOUCH and blo[i] <= ahi[i] + TOUCH for i in range(3))


def _metres(value):
    value = abs(value)
    return f"{value * 100:.0f} cm" if value < 1 else f"{value:.2f} m"


def measure(recipe, copies):
    """Everything known before the parts are merged: per-part bounds, physics boxes, open shapes."""
    parts = []
    for copy in copies:
        points = R.world_points(copy.obj)
        parts.append(
            {
                "label": copy.label,
                "part": copy.part,
                "bounds": R.bounds(points),
                "box": physics_box(copy.obj, copy.label) if copy.physics else None,
                "open": open_edges(copy.obj),
            }
        )
    every = [p for part in parts for p in (part["bounds"][0], part["bounds"][1])]
    lo, hi = R.bounds(every)
    return {"parts": parts, "min": lo, "max": hi}


def problems(recipe, measured, tri_count):
    """(problems, warnings): problems should be fixed; warnings are worth a look."""
    found, warned = [], []
    lo, hi = measured["min"], measured["max"]
    size = hi - lo
    mount = recipe.get("mount", "floor")

    want = recipe.get("size")
    if want:
        for i, word in ((0, "wide"), (1, "tall"), (2, "deep")):
            target = float(want[i])
            if abs(size[i] - target) > max(0.01, target * 0.05):
                found.append(f"It is {_metres(size[i])} {word}, but the recipe's size says {_metres(target)}.")

    budget = int(recipe.get("budget") or DEFAULT_BUDGET["low" if recipe.get("detail") == "low" else "normal"])
    if tri_count > budget:
        found.append(f"It has {tri_count:,} triangles, over its budget of {budget:,}.")

    if mount == "floor":
        if lo.y < -0.01:
            found.append(f"It goes {_metres(lo.y)} below the ground (y = 0).")
        elif lo.y > 0.01:
            found.append(f"It floats {_metres(lo.y)} above the ground: its lowest point should be at y = 0.")
        if abs((lo.x + hi.x) / 2) > max(0.02, size.x * 0.25) or abs((lo.z + hi.z) / 2) > max(0.02, size.z * 0.25):
            warned.append("Its middle is not over x = 0, z = 0: films place a model by that point.")

    parts = measured["parts"]
    if mount != "free" and parts:
        if mount == "floor":
            anchored = [p["bounds"][0].y <= lo.y + 0.01 for p in parts]
        elif mount == "wall":
            anchored = [p["bounds"][0].z <= lo.z + 0.01 for p in parts]
        else:  # ceiling
            anchored = [p["bounds"][1].y >= hi.y - 0.01 for p in parts]
        held = set(i for i, ok in enumerate(anchored) if ok)
        grew = True
        while grew:
            grew = False
            for i, part in enumerate(parts):
                if i in held:
                    continue
                if any(_touch(part["bounds"], parts[j]["bounds"]) for j in held):
                    held.add(i)
                    grew = True
        loose = sorted({parts[i]["label"].split(".")[0] for i in range(len(parts)) if i not in held})
        where = {"floor": "the ground", "wall": "the back (the wall)", "ceiling": "the top (the ceiling)"}[mount]
        for label in loose:
            found.append(f'"{label}" floats: it touches nothing that leads to {where}.')

    for label in sorted({p["label"].split(".")[0] for p in parts if p["open"] > 0}):
        warned.append(f'"{label}" is an open shape (it has holes in its surface): close it if it can be seen inside.')
    return found, warned
