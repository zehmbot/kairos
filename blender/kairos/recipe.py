"""Recipe -> Blender objects.

A recipe is plain data (checked first by ModelRecipeSchema in src/shared/model.ts): materials and parts. Each part is
one shape with its size, where it sits (`at`, its middle), how it turns (`rotate`, degrees) and its finish (`bevel`,
`subdivide`, `smooth`, `cut`). `mirror` and `repeat` add copies. Every object is placed in Blender space at once
(space.TO_BLENDER), and `Built` keeps, for each copy, what the export and the checks need.
"""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from . import space

CURVED = {"cylinder", "cone", "sphere", "capsule", "torus", "lathe", "tube"}
SMOOTH_ANGLE = 35.0


class RecipeError(Exception):
    """Something in the recipe can't be built: the message says what, in plain words."""


class Copy:
    """One built part, or one of its copies, as an object in the scene."""

    def __init__(self, obj, part, index, label):
        self.obj = obj
        self.part = part
        self.index = index
        self.label = label

    @property
    def group(self):
        return self.part.get("group")

    @property
    def physics(self):
        return self.part.get("physics", True)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def parse_color(value):
    """'#rrggbb' (sRGB, as people write colours) -> linear RGB, as Blender and glTF store them."""
    text = str(value).strip().lstrip("#")
    if len(text) == 3:
        text = "".join(ch * 2 for ch in text)
    if len(text) != 6:
        raise RecipeError(f'"{value}" is not a colour like "#a0673c"')
    rgb = [int(text[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return [srgb_to_linear(c) for c in rgb]


def make_material(name, spec):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    rgb = parse_color(spec.get("color", "#cccccc"))
    opacity = float(spec.get("opacity", 1.0))
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = float(spec.get("roughness", 0.6))
    bsdf.inputs["Metallic"].default_value = float(spec.get("metalness", 0.0))
    emission = float(spec.get("emission", 0.0))
    if emission > 0:
        glow = parse_color(spec["glow"]) if spec.get("glow") else rgb
        bsdf.inputs["Emission Color"].default_value = (*glow, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission
    if opacity < 1.0:
        bsdf.inputs["Alpha"].default_value = opacity
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
    else:
        # Closed, solid things are seen from outside only: single-sided in the glTF (faster, and correct).
        mat.use_backface_culling = True
    # The picture sheet (Workbench) shows the viewport colour.
    mat.diffuse_color = (*rgb, opacity)
    mat.roughness = float(spec.get("roughness", 0.6))
    mat.metallic = float(spec.get("metalness", 0.0))
    # What the film's engine adds itself (code-made textures), carried in the glTF as extras.
    extras = {}
    if spec.get("texture"):
        extras["texture"] = dict(spec["texture"])
    if extras:
        mat["kairos"] = extras
    return mat


def default_segments(radius, low=False):
    """About one side per centimetre of the circle, 16 to 64: small props are seen in close-ups too. Low-detail
    recipes get a quarter of that, 6 to 16."""
    n = max(16, min(64, round(2 * math.pi * max(radius, 0.001) / 0.01)))
    if low:
        n = max(6, min(16, n // 4))
    return int(n)


def _lathe(bm, profile, segments, closed=False):
    """Turns a profile [[r, y], ...] (in the XY plane) all the way around the Y axis."""
    verts = [bm.verts.new((float(r), float(y), 0.0)) for r, y in profile]
    edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
    if closed:
        edges.append(bm.edges.new((verts[-1], verts[0])))
    bmesh.ops.spin(
        bm,
        geom=verts + edges,
        cent=(0.0, 0.0, 0.0),
        axis=(0.0, 1.0, 0.0),
        angle=2 * math.pi,
        steps=segments,
        use_merge=True,
        use_duplicate=False,
    )
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)


def _capsule_profile(radius, height, steps):
    half = max(height / 2 - radius, 0.0)
    points = []
    for i in range(steps + 1):
        a = -math.pi / 2 + (math.pi / 2) * i / steps
        points.append((radius * math.cos(a), -half + radius * math.sin(a)))
    for i in range(steps + 1):
        a = (math.pi / 2) * i / steps
        points.append((radius * math.cos(a), half + radius * math.sin(a)))
    return points


def shape_mesh(spec, name, low=False):
    """The shape's mesh, around its own middle (Y up). Tubes are built from a curve instead (shape_object)."""
    kind = spec["shape"]
    bm = bmesh.new()
    up = Matrix.Rotation(-math.pi / 2, 4, "X")  # bmesh builds round things along Z: stand them up along Y.
    if kind == "box":
        w, h, d = (float(v) for v in spec["size"])
        bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((w, h, d, 1.0)))
    elif kind in ("cylinder", "cone"):
        r = float(spec["radius"])
        top = r if kind == "cylinder" else float(spec.get("top", 0.0))
        n = int(spec.get("segments") or default_segments(max(r, top), low))
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=n,
            radius1=r,
            radius2=top,
            depth=float(spec["height"]),
            matrix=up,
        )
    elif kind == "sphere":
        if spec.get("size"):
            w, h, d = (float(v) / 2 for v in spec["size"])
        else:
            w = h = d = float(spec["radius"])
        n = int(spec.get("segments") or default_segments(max(w, h, d), low))
        bmesh.ops.create_uvsphere(
            bm, u_segments=n, v_segments=max(4, n // 2), radius=1.0, matrix=up
        )
        bmesh.ops.scale(bm, vec=(w, h, d), verts=bm.verts)
    elif kind == "capsule":
        r = float(spec["radius"])
        n = int(spec.get("segments") or default_segments(r, low))
        _lathe(bm, _capsule_profile(r, max(float(spec["height"]), 2 * r), max(3, n // 4)), n)
    elif kind == "torus":
        big = float(spec["radius"])
        t = float(spec["thickness"]) / 2
        ring = int(spec.get("segments") or default_segments(big, low))
        tube = max(8, ring // 2)
        profile = [
            (big + t * math.cos(2 * math.pi * i / tube), t * math.sin(2 * math.pi * i / tube))
            for i in range(tube)
        ]
        _lathe(bm, profile, ring, closed=True)
    elif kind == "lathe":
        profile = spec["profile"]
        widest = max(float(p[0]) for p in profile)
        n = int(spec.get("segments") or default_segments(widest, low))
        _lathe(bm, profile, n)
    elif kind == "extrude":
        outline = [(float(x), float(y)) for x, y in spec["outline"]]
        area = sum(
            outline[i][0] * outline[(i + 1) % len(outline)][1]
            - outline[(i + 1) % len(outline)][0] * outline[i][1]
            for i in range(len(outline))
        )
        if area < 0:
            outline.reverse()
        depth = float(spec["depth"])
        verts = [bm.verts.new((x, y, -depth / 2)) for x, y in outline]
        face = bm.faces.new(verts)
        made = bmesh.ops.extrude_face_region(bm, geom=[face])
        moved = [g for g in made["geom"] if isinstance(g, bmesh.types.BMVert)]
        bmesh.ops.translate(bm, vec=(0.0, 0.0, depth), verts=moved)
    else:
        bm.free()
        raise RecipeError(f'"{name}": unknown shape "{kind}"')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def tube_object(spec, name, matrix, low=False):
    """A tube along a path of points (model space), round in section, with closed ends."""
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    radius = float(spec["radius"])
    curve.bevel_depth = radius
    # The section has 4 + 2 * resolution sides: 16 (smooth up close), or 6 for low detail.
    curve.bevel_resolution = 1 if low else 6
    curve.use_fill_caps = True
    points = spec["path"]
    smooth = spec.get("smooth", True) and len(points) > 2
    spline = curve.splines.new("NURBS" if smooth else "POLY")
    spline.points.add(len(points) - 1)
    for point, value in zip(spline.points, points):
        point.co = (float(value[0]), float(value[1]), float(value[2]), 1.0)
    if smooth:
        spline.order_u = 3
        spline.use_endpoint_u = True
        spline.resolution_u = 4 if low else 12
    obj = bpy.data.objects.new(name, curve)
    bpy.context.scene.collection.objects.link(obj)
    obj.matrix_world = space.TO_BLENDER @ matrix
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph))
    bpy.data.objects.remove(obj)
    bpy.data.curves.remove(curve)
    # The caps come as separate faces: weld them to the tube so it's one closed shape.
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def part_matrix(spec):
    return space.transform(spec.get("at"), spec.get("rotate"), spec.get("scale"))


def _smooth(mesh, spec):
    """Curved shapes are smooth, flat ones flat; edges sharper than the angle stay sharp."""
    choice = spec.get("smooth")
    if choice is None:
        choice = spec["shape"] in CURVED or bool(spec.get("bevel")) or bool(spec.get("subdivide"))
    if choice is False:
        mesh.shade_flat()
        return
    angle = SMOOTH_ANGLE if choice is True else float(choice)
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=math.radians(angle))


def build_part(spec, name, materials, low=False):
    """One part as an object, with its cuts, bevel and subdivision applied. Returns the object."""
    matrix = part_matrix(spec)
    scene = bpy.context.scene
    if spec["shape"] == "tube":
        mesh = tube_object(spec, name, Matrix.Identity(4), low)
    else:
        mesh = shape_mesh(spec, name, low)
    _smooth(mesh, spec)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.matrix_world = space.TO_BLENDER @ matrix
    material = spec.get("material")
    if material:
        if material not in materials:
            raise RecipeError(f'"{name}" uses the material "{material}", which the recipe doesn\'t have')
        mesh.materials.append(materials[material])

    cutters = []
    for i, cut in enumerate(spec.get("cut") or []):
        cut_name = f"{name}.cut{i}"
        if cut["shape"] == "tube":
            cut_mesh = tube_object(cut, cut_name, Matrix.Identity(4), low)
        else:
            cut_mesh = shape_mesh(cut, cut_name, low)
        cutter = bpy.data.objects.new(cut_name, cut_mesh)
        scene.collection.objects.link(cutter)
        # Cuts are placed in the model's space, like parts.
        cutter.matrix_world = space.TO_BLENDER @ part_matrix(cut)
        cutter.hide_render = True
        cutter.display_type = "WIRE"
        modifier = obj.modifiers.new(cut_name, "BOOLEAN")
        modifier.operation = "DIFFERENCE"
        modifier.object = cutter
        modifier.solver = "EXACT"
        cutters.append(cutter)
    if spec.get("bevel"):
        bevel = obj.modifiers.new("bevel", "BEVEL")
        bevel.width = float(spec["bevel"])
        bevel.segments = int(spec.get("bevelSegments", 1 if low else 3))
        bevel.limit_method = "ANGLE"
        bevel.angle_limit = math.radians(30)
        bevel.use_clamp_overlap = True
        bevel.harden_normals = True
    if spec.get("subdivide"):
        sub = obj.modifiers.new("subdivide", "SUBSURF")
        sub.levels = int(spec["subdivide"])
        sub.render_levels = int(spec["subdivide"])

    if obj.modifiers:
        depsgraph = bpy.context.evaluated_depsgraph_get()
        applied = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph))
        obj.modifiers.clear()
        old = obj.data
        obj.data = applied
        applied.name = name
        bpy.data.meshes.remove(old)
    for cutter in cutters:
        cut_mesh = cutter.data
        bpy.data.objects.remove(cutter)
        bpy.data.meshes.remove(cut_mesh)
    return obj


AXES = {"x": 0, "y": 1, "z": 2}


def copy_matrices(spec):
    """The extra copies a part asks for (mirror, repeat), as recipe-space matrices that go before the part's own."""
    copies = [Matrix.Identity(4)]
    repeat = spec.get("repeat")
    if repeat:
        step = space.vec(repeat.get("step"))
        turn = repeat.get("turn") or [0, 0, 0]
        for i in range(1, int(repeat["count"])):
            rot = space.euler([float(a) * i for a in turn]).to_matrix().to_4x4()
            copies.append(Matrix.Translation(step * i) @ rot)
    for axis in spec.get("mirror") or []:
        flip = Matrix.Identity(4)
        flip[AXES[axis]][AXES[axis]] = -1.0
        copies = copies + [flip @ m for m in copies]
    return copies


def build(recipe):
    """Builds every part of the recipe. Returns (copies, materials)."""
    low = recipe.get("detail") == "low"
    materials = {name: make_material(name, spec) for name, spec in (recipe.get("materials") or {}).items()}
    copies = []
    for index, spec in enumerate(recipe["parts"]):
        name = spec.get("name") or f"part{index + 1}"
        obj = build_part(spec, name, materials, low)
        base = obj.matrix_world.copy()
        extra = copy_matrices(spec)
        for n, matrix in enumerate(extra):
            if n == 0:
                copies.append(Copy(obj, spec, index, name))
                continue
            twin = obj.copy()
            twin.data = obj.data.copy()
            twin.name = f"{name}.{n}"
            bpy.context.scene.collection.objects.link(twin)
            # In recipe space: the copy's move/turn/flip, then the part's own placement. A mirrored copy has a
            # negative scale; joining (finish.py) turns its faces the right way out.
            twin.matrix_world = space.TO_BLENDER @ matrix @ space.TO_RECIPE @ base
            copies.append(Copy(twin, spec, index, f"{name}.{n}"))
    return copies, materials


def world_points(obj):
    """The object's vertices in recipe space."""
    matrix = space.TO_RECIPE @ obj.matrix_world
    return [matrix @ v.co for v in obj.data.vertices]


def bounds(points):
    if not points:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    lo = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return lo, hi
