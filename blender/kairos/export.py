"""The model's files: `<name>.glb` (glTF binary, Y up) and `<name>.info.json` (what films and checks read)."""

import json
import os
import time

import bpy


def _replace(part, path):
    """Renames the finished file into place. Windows can lock a file for a moment (the preview reading the old
    model, an antivirus): try a few times."""
    for attempt in range(6):
        try:
            os.replace(part, path)
            return
        except PermissionError:
            if attempt == 5:
                raise
            time.sleep(0.05 * (attempt + 1))


def write_glb(objects, path):
    """Exports just these objects. Written under a hidden name, then renamed, so watchers see one change."""
    folder, name = os.path.split(path)
    part = os.path.join(folder, f".{name}.part.glb")
    for obj in bpy.context.scene.objects:
        obj.select_set(obj in objects)
    bpy.ops.export_scene.gltf(
        filepath=part,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_extras=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    _replace(part, path)


def write_json(data, path):
    folder, name = os.path.split(path)
    part = os.path.join(folder, f".{name}.part")
    with open(part, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2)
        handle.write("\n")
    _replace(part, path)
