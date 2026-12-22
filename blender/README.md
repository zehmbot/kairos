# Kairos' Blender tools

Python that Kairos runs inside Blender (5.2 LTS or newer), started by the hub (`src/server/blender.ts`):

```
blender --factory-startup --disable-autoexec --background --python-exit-code 1 --python blender/build.py -- <job.json>
```

Only these files ever run in Blender. Claude writes **recipes** (`models/<name>.model.json` in a film, plain data,
checked by `ModelRecipeSchema` in `src/shared/model.ts`), and these tools read them: nothing in a film folder is run
as code.

- `build.py`: the entry. It reads a job (a list of recipes to build and where each result goes), builds each one,
  and writes one JSON result.
- `kairos/recipe.py`: recipe → Blender objects. Shapes, bevels, cuts, copies, materials.
- `kairos/space.py`: recipes are Y-up metres with the front facing +Z, like three.js. Blender is Z-up.
- `kairos/finish.py`: applies modifiers, adds world-scale UVs, merges the parts by material, keeps moving groups.
- `kairos/export.py`: `.glb` + `.info.json` (size, physics boxes, seats, spots, groups, triangles).
- `kairos/checks.py`: floating parts, wrong size, over budget, below the ground, open shapes.
- `kairos/sheet.py`: four views on one picture, next to a 1.8 m figure, for Claude to look at.

Outputs are written to hidden names first and then renamed, so the film's live preview reloads only once, when a
model is ready.
