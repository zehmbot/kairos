"""Recipe space and Blender space.

Recipes are in metres, Y up, with the model's front facing +Z, like three.js and glTF. Blender is Z up. Everything is
built in recipe space, then turned into Blender space with TO_BLENDER: (x, y, z) -> (x, -z, y). The front then faces
Blender's -Y, which is the "front" view. The glTF exporter's Y-up conversion turns it back exactly.
"""

import math

from mathutils import Euler, Matrix, Vector

TO_BLENDER = Matrix.Rotation(math.radians(90), 4, "X")
TO_RECIPE = TO_BLENDER.inverted()


def vec(values, default=(0.0, 0.0, 0.0)):
    if values is None:
        return Vector(default)
    return Vector((float(values[0]), float(values[1]), float(values[2])))


def euler(degrees):
    """Turns as three.js does ('XYZ' order), in degrees."""
    if degrees is None:
        return Euler((0.0, 0.0, 0.0), "XYZ")
    return Euler(tuple(math.radians(float(d)) for d in degrees), "XYZ")


def transform(at=None, rotate=None, scale=None):
    """The part's matrix in recipe space: scale, then turn, then move."""
    s = vec(scale, (1.0, 1.0, 1.0))
    scale_matrix = Matrix.Diagonal((s.x, s.y, s.z, 1.0))
    return Matrix.Translation(vec(at)) @ euler(rotate).to_matrix().to_4x4() @ scale_matrix
