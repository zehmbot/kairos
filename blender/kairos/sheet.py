"""The model sheet: four views on one picture, for Claude to look at.

Top left: the front. Top right: the right side. Bottom left: three-quarters from the front right, a little above.
Bottom right: from above, with the front at the bottom. A grey 1.8 m figure stands to the model's left when the model
is 60 cm or bigger (small things fill the views instead), and the ground has a grid (10 cm, 50 cm or 1 m squares).
It is drawn with Workbench (flat studio light, the materials' colours, outlines): quick, and clear about the shape.
"""

import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Vector

from . import recipe as R
from . import space

VIEW = 512
GAP = 4
FIGURE_HEIGHT = 1.8


def _material(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1.0)
    return mat


def _add(mesh_spec, name, at, material):
    mesh = R.shape_mesh(mesh_spec, name)
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.matrix_world = space.TO_BLENDER @ Matrix.Translation(Vector(at))
    return obj


def _figure(x, z):
    """A plain 1.8 m person: legs, body and head, for scale."""
    grey = _material("figure", (0.32, 0.34, 0.38))
    parts = [
        ({"shape": "capsule", "radius": 0.075, "height": 0.86}, (x - 0.1, 0.43, z)),
        ({"shape": "capsule", "radius": 0.075, "height": 0.86}, (x + 0.1, 0.43, z)),
        ({"shape": "capsule", "radius": 0.2, "height": 0.7}, (x, 1.18, z)),
        ({"shape": "sphere", "radius": 0.12}, (x, FIGURE_HEIGHT - 0.12, z)),
    ]
    return [_add(spec, f"figure{i}", at, grey) for i, (spec, at) in enumerate(parts)]


def _grid(lo, hi, step):
    pad = step * 2
    x0, x1 = math.floor((lo.x - pad) / step) * step, math.ceil((hi.x + pad) / step) * step
    z0, z1 = math.floor((lo.z - pad) / step) * step, math.ceil((hi.z + pad) / step) * step
    floor = _material("floor", (0.82, 0.83, 0.85))
    line = _material("grid", (0.62, 0.64, 0.68))
    width = step * 0.02
    objs = [
        _add(
            {"shape": "box", "size": [x1 - x0, 0.002, z1 - z0]},
            "floor",
            ((x0 + x1) / 2, -0.002, (z0 + z1) / 2),
            floor,
        )
    ]
    n = 0
    x = x0
    while x <= x1 + 1e-6 and n < 80:
        objs.append(_add({"shape": "box", "size": [width, 0.001, z1 - z0]}, f"gx{n}", (x, -0.0005, (z0 + z1) / 2), line))
        x += step
        n += 1
    z = z0
    while z <= z1 + 1e-6 and n < 160:
        objs.append(_add({"shape": "box", "size": [x1 - x0, 0.001, width]}, f"gz{n}", ((x0 + x1) / 2, -0.0005, z), line))
        z += step
        n += 1
    return objs


def _camera(name, position, target, ortho_scale=None, lens=50.0):
    data = bpy.data.cameras.new(name)
    if ortho_scale:
        data.type = "ORTHO"
        data.ortho_scale = ortho_scale
    else:
        data.lens = lens
    data.clip_start = 0.01
    data.clip_end = 1000
    cam = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(cam)
    # Aimed in Blender space, where up is Z (to_track_quat keeps the camera's Y toward it).
    eye = space.TO_BLENDER @ Vector(position)
    direction = space.TO_BLENDER @ Vector(target) - eye
    if abs(direction.normalized().z) > 0.999:
        # Straight down: Blender's own camera pose, with the model's back (Blender +Y) at the top of the picture.
        rotation = Matrix.Identity(4)
    else:
        rotation = direction.to_track_quat("-Z", "Y").to_matrix().to_4x4()
    cam.matrix_world = Matrix.Translation(eye) @ rotation
    return cam


def _setup_render(scene):
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x = VIEW
    scene.render.resolution_y = VIEW
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.view_settings.view_transform = "Standard"
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.color_type = "MATERIAL"
    shading.show_cavity = True
    shading.cavity_type = "BOTH"
    shading.show_object_outline = True
    shading.object_outline_color = (0.1, 0.1, 0.12)
    shading.show_specular_highlight = True
    scene.display.render_aa = "16"
    world = bpy.data.worlds.new("sheet") if not scene.world else scene.world
    world.color = (0.93, 0.94, 0.96)
    scene.world = world


def draw(model_lo, model_hi, path):
    """Adds the figure, the grid and the cameras, renders the four views and tiles them into `path`."""
    scene = bpy.context.scene
    size = model_hi - model_lo
    biggest = max(size.x, size.y, size.z)
    lo, hi = model_lo.copy(), model_hi.copy()
    if biggest >= 0.6:
        x = model_lo.x - 0.45
        _figure(x, (model_lo.z + model_hi.z) / 2)
        lo.x = min(lo.x, x - 0.3)
        lo.y = min(lo.y, 0.0)
        hi.y = max(hi.y, FIGURE_HEIGHT)
    step = 0.1 if biggest < 0.6 else (0.5 if biggest < 6 else 1.0)
    _grid(lo, hi, step)
    _setup_render(scene)

    centre = (lo + hi) / 2
    extent = hi - lo
    far = max(extent) * 4 + 5
    pad = 1.18
    radius = extent.length / 2
    views = [
        _camera("front", (centre.x, centre.y, centre.z + far), centre, max(extent.x, extent.y) * pad),
        _camera("side", (centre.x + far, centre.y, centre.z), centre, max(extent.z, extent.y) * pad),
    ]
    lens = 50.0
    fov = 2 * math.atan(18 / lens)
    distance = radius / math.sin(fov / 2) * 1.05
    # From the front right: the figure stands on the left, behind the model rather than in front of it.
    toward = Vector((0.75, 0.55, 1.0)).normalized()
    views.append(_camera("three-quarter", tuple(centre + toward * distance), centre, None, lens))
    views.append(_camera("top", (centre.x, centre.y + far, centre.z), centre, max(extent.x, extent.z) * pad))

    folder = os.path.dirname(path)
    tiles = []
    for i, cam in enumerate(views):
        scene.camera = cam
        shot = os.path.join(folder, f".sheet-{os.getpid()}-{i}.png")
        scene.render.filepath = shot
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(shot)
        pixels = np.empty(VIEW * VIEW * 4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        tiles.append(pixels.reshape(VIEW, VIEW, 4))
        bpy.data.images.remove(image)
        os.remove(shot)

    side = VIEW * 2 + GAP
    sheet = np.full((side, side, 4), 0.35, dtype=np.float32)
    sheet[:, :, 3] = 1.0
    # Image rows go from the bottom up: the first two views go in the upper half.
    sheet[VIEW + GAP :, :VIEW] = tiles[0]
    sheet[VIEW + GAP :, VIEW + GAP :] = tiles[1]
    sheet[:VIEW, :VIEW] = tiles[2]
    sheet[:VIEW, VIEW + GAP :] = tiles[3]
    image = bpy.data.images.new("kairos-sheet", side, side, alpha=False)
    image.pixels.foreach_set(sheet.ravel())
    part = os.path.join(folder, f".{os.path.basename(path)}.part.png")
    image.filepath_raw = part
    image.file_format = "PNG"
    image.save()
    bpy.data.images.remove(image)
    os.replace(part, path)
