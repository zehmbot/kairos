"""After building: world-scale UVs, then the parts merged into as few meshes as the model needs.

Every part not in a `group` goes into one mesh, "body", with one material slot per material: the glTF then has one
primitive (one draw call in the film) per material. Each group (a door, a lid, flames) stays a mesh of its own, its
origin at the group's pivot, so the film can turn or move it.
"""

import bpy
from mathutils import Matrix

from . import space

BODY = "body"


def add_uvs(obj, name="UVMap"):
    """Box-projected UVs in metres (1 UV unit = 1 m), from the recipe-space position: a texture keeps its scale on
    every part, whatever its size."""
    mesh = obj.data
    matrix = space.TO_RECIPE @ obj.matrix_world
    normal_matrix = matrix.to_3x3().inverted_safe().transposed()
    layer = mesh.uv_layers.get(name) or mesh.uv_layers.new(name=name)
    points = [matrix @ v.co for v in mesh.vertices]
    for poly in mesh.polygons:
        n = (normal_matrix @ poly.normal).normalized()
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop_index in poly.loop_indices:
            p = points[mesh.loops[loop_index].vertex_index]
            if ax >= ay and ax >= az:
                uv = (-p.z if n.x > 0 else p.z, p.y)
            elif ay >= az:
                uv = (p.x, -p.z if n.y > 0 else p.z)
            else:
                uv = (p.x if n.z > 0 else -p.x, p.y)
            layer.data[loop_index].uv = uv


def join(objects, name, pivot=None):
    """Joins objects into a new one named `name`, its origin at `pivot` (recipe space, default the model's origin)."""
    mesh = bpy.data.meshes.new(name)
    target = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(target)
    # Only a move, no turn: the glTF node is then just its pivot, and the vertices are in the model's own axes.
    target.matrix_world = Matrix.Translation(space.TO_BLENDER @ space.vec(pivot))
    with bpy.context.temp_override(
        active_object=target,
        object=target,
        selected_objects=[target, *objects],
        selected_editable_objects=[target, *objects],
    ):
        bpy.ops.object.join()
    target.name = name
    target.data.name = name
    return target


def merge(copies, pivots):
    """Returns the finished objects: "body" first, then each group by name."""
    for copy in copies:
        add_uvs(copy.obj)
    groups = {}
    for copy in copies:
        groups.setdefault(copy.group or BODY, []).append(copy.obj)
    finished = []
    for group, objects in groups.items():
        pivot = None if group == BODY else pivots.get(group)
        finished.append(join(objects, group, pivot))
    finished.sort(key=lambda obj: (obj.name != BODY, obj.name))
    return finished
