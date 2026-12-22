---
name: kairos-blender
description: Building 3D models for Kairos films with Blender - furniture, props, buildings, whole pieces of a place - by writing recipes (plain JSON) that Kairos builds into .glb files, then checking them on their picture sheet. Use whenever a film needs a 3D thing that doesn't exist yet, the user asks for a model, a prop, furniture or "made in Blender", or a film has a models/ folder.
---

# 3D models with Blender

Kairos builds models with Blender for you. You never write Python and never run Blender: you write a **recipe**,
`models/<name>.model.json` in the film folder (plain JSON: materials and parts), and Kairos' own builder turns it
into:

- `models/<name>.glb`: the model, ready for three.js (Y up, metres, front facing +Z);
- `models/<name>.info.json`: its real size, physics boxes, seats, spots, moving groups, triangle count, problems;
- a picture sheet you see with `kairos_build`: four views next to a grey 1.8 m person, on a grid.

Names use small letters, digits and dashes: `cafe-table`, `front-door`. Example recipes are in
[recipes.md](recipes.md).

## The loop

1. **Decide what it must read as** at the size the film shows it. A chair in the background needs its silhouette;
   a mug in a close-up needs a rim, a handle and a bevel. Find its real size first (table below).
2. **Write the recipe**, a few parts at a time.
3. **`kairos_build`** with its name. Kairos also builds a saved recipe by itself a moment later, but the tool shows
   you the result.
4. **Look at all four views**: front (top left), right side (top right), three-quarter from the front right (bottom
   left), from above with the front at the bottom (bottom right). Compare it with the person and the grid. Read every
   problem and note.
5. **Fix and build again** until it reads right and has no problems. Then use it in the film.

Never edit `.glb` or `.info.json` by hand: change the recipe. A recipe the hub can't read is listed with what's
wrong, by part (`parts[2].radius: ...`).

## Recipe space

Like three.js: **metres**, **Y up**, the model's **front faces +Z**. A model that stands on the floor has its lowest
point at y = 0 and its middle over x = 0, z = 0 (films place it by that point). Angles are in **degrees**.
Every part's `at` is its **middle** (a lathe's or a tube's own origin), in the model's space.

## The recipe

```json
{
  "description": "A round café table with a black iron foot",
  "size": [0.8, 0.75, 0.8],
  "mount": "floor",
  "materials": {
    "wood": { "color": "#a0673c", "roughness": 0.55, "texture": { "kind": "wood", "seed": 3 } },
    "iron": { "color": "#2b2d33", "roughness": 0.4, "metalness": 0.8 }
  },
  "parts": [
    { "name": "top", "shape": "cylinder", "radius": 0.4, "height": 0.035, "at": [0, 0.7325, 0], "bevel": 0.008, "material": "wood" },
    { "name": "column", "shape": "cylinder", "radius": 0.03, "height": 0.68, "at": [0, 0.375, 0], "material": "iron" },
    { "name": "foot", "shape": "box", "size": [0.56, 0.035, 0.06], "at": [0, 0.0175, 0], "bevel": 0.008, "material": "iron",
      "repeat": { "count": 2, "turn": [0, 90, 0] } }
  ]
}
```

**Top level**
- `size` [w, h, d]: its real size. The build checks it (5%, or 1 cm).
- `mount`: what holds it. `floor` (default: it must reach y = 0), `wall` (its back, the lowest z, is the wall),
  `ceiling` (its top), `free` (nothing: a thing in the air, a prop held in a hand).
- `detail`: `low` for low-poly looks (fewer sides on round shapes, budget 2,000 triangles). Default budget: 20,000.
- `budget`: most triangles it may have.
- `materials`: by name. `color` ("#rrggbb", as you'd pick it), `roughness` 0 to 1 (0.5 default-ish; 0.1 glossy,
  0.9 chalky), `metalness` 0 to 1, `emission` (a glowing bulb: 2 to 5) with `glow` (its colour), `opacity` (glass
  about 0.3), `texture` ({ kind, seed, scale }: a texture the film's engine draws itself, carried in the model).
- `groups`: moving pieces' pivots, `{ "lid": { "pivot": [0, 0.4, -0.2] } }`.
- `seats`: `[{ "at": [x, y, z], "facing": 0 }]`, the seat's top and the way a sitter faces (degrees about Y, 0 = +Z).
- `spots`: named points, `{ "cup": [0.1, 0.75, 0] }`.

**Shapes** (each part has one; sizes in metres)

| shape | sized by | good for |
|---|---|---|
| `box` | `size` [w, h, d] | tables, shelves, walls, boards |
| `cylinder` | `radius`, `height` (along Y) | legs, poles, cans, round tops |
| `cone` | `radius` (bottom), `top` (radius at the top, default 0), `height` | lamp shades, roofs, pots |
| `sphere` | `radius`, or `size` [w, h, d] for an egg or a pebble | knobs, heads, bushes |
| `capsule` | `radius`, `height` (end to end) | rounded posts, cushions, arms |
| `torus` | `radius` (to the tube's middle), `thickness` | rings, rims, handles, tyres |
| `lathe` | `profile` [[radius, y], ...] bottom to top, turned around Y | vases, bottles, mugs, lamp bases |
| `extrude` | `outline` [[x, y], ...] in the XY plane, `depth` along Z (centred) | stars, signs, gable walls, cut-out letters |
| `tube` | `path` [[x, y, z], ...] (model space), `radius`, `smooth` (default true) | pipes, cables, handles, frames |

**Every part**
- `at` [x, y, z], `rotate` [x, y, z] degrees (X, then Y, then Z, like three.js), `scale` [x, y, z].
- `material`: a name from `materials`.
- `name`: say what it is. Problems name parts, and you'll read them.
- `bevel`: rounded edges this wide (2 to 10 mm on furniture; see below). `bevelSegments` (default 3).
- `subdivide` 1 to 3: smoother and rounder (cushions, soft shapes). Costs triangles: 4× per level.
- `smooth`: round shapes are smooth and boxes flat by default; `true`, `false`, or an angle in degrees.
- `segments`: sides of a round shape (default about one per 2 cm of its circle, 12 to 64).
- `cut`: shapes taken out of this part (holes, panels, a window in a wall), placed in the model's space like parts.
- `mirror`: `["x"]` copies it to the other side (left and right legs); `["x", "z"]` makes four corners. Mirrors
  across the model's middle, so model one leg at `[0.35, ...]` and get `[-0.35, ...]` for free.
- `repeat`: `{ "count": 5, "step": [0, 0.3, 0] }` for a row (shelves, slats, steps); `"turn": [0, 72, 0]` turns
  each copy about the model's middle (chairs around a table, spokes).
- `group`: a moving piece (a door leaf, a lid, a drawer), kept as its own mesh that turns around its group's pivot.
- `physics: false`: leave it out of the physics boxes (thin decoration nobody bumps into).

## What reads well

- **Real sizes first.** A wrong size is the first thing that looks fake next to people. Check against the grey
  person every time.
- **Bevel what catches light.** Real edges are never razor sharp: a 3 to 8 mm bevel on furniture, 1 to 3 mm on
  small props, 1 to 3 cm on buildings and big blocks makes a highlight run along every edge. It is the cheapest
  "this is real" there is.
- **Solid beats skeletal.** Thin rods and empty frames read as a cage from a distance. Give things body: a thick
  tabletop, a chunky frame, a filled volume.
- **Everything touches.** A part floating a few millimetres off reads as a mistake in a close-up; the build reports
  any part that touches nothing leading to the floor (or the wall, or the ceiling). Overlap joints by a few
  millimetres rather than leaving gaps.
- **Detail where the camera looks.** Spend parts on the silhouette and the front; the back of a cupboard against a
  wall needs nothing.
- **Few materials, chosen colours.** Two to four materials per thing. Pick colours that belong to the film's
  palette; vary the roughness (wood 0.5 to 0.7, painted metal 0.3 to 0.5, plastic 0.4, fabric 0.85, glass 0.05).
- **Name things for the film.** Moving pieces go in `group`s with a clear pivot (a door's hinge side, a lid's back
  edge).

## Real sizes (metres)

| thing | size |
|---|---|
| adult | 1.6 to 1.85 tall; shoulders 0.45 wide |
| door | 0.8 to 0.9 wide × 2.0 to 2.1 tall; handle at 1.0 |
| ceiling | 2.4 to 2.7 high; a storey about 2.9 floor to floor |
| table / desk | 0.72 to 0.76 high; café table 0.6 to 0.8 across |
| counter / kitchen worktop | 0.9 high, 0.6 deep |
| bar counter | 1.05 to 1.1 high |
| chair | seat 0.45 high, 0.42 to 0.46 wide; back to 0.85 to 0.95 |
| sofa | seat 0.42 to 0.45 high, 0.85 to 0.95 deep; back 0.8 to 0.9 |
| bed | top of the mattress 0.5 to 0.6; single 0.9 × 2.0, double 1.4 to 1.6 × 2.0 |
| bookcase | 1.8 to 2.0 tall, 0.3 deep; shelves 0.3 to 0.35 apart |
| window | sill at 0.9; 1.0 to 1.4 tall |
| mug | 0.08 to 0.1 across, 0.1 tall |
| street lamp | 4 to 6 tall |
| car | 4.2 to 4.6 long, 1.8 wide, 1.45 tall |
| tree | 5 to 15 tall; trunk 0.2 to 0.5 across |

## Using a model in a film

```js
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

let table;
window.READY = (async () => {
  table = (await new GLTFLoader().loadAsync("models/cafe-table.glb")).scene;
  scene.add(table);
})();
```

- The scene's children are `body` (everything not in a group) and one mesh per group, already at its pivot: turn a
  group's mesh to open a door (`table.getObjectByName("leaf").rotation.y = ...`), always from `t`.
- Materials come in as `MeshStandardMaterial`, with the colours, roughness, metalness and glow of the recipe. A
  material's `texture` is in `material.userData.kairos.texture` for an engine that draws its own.
- `models/<name>.info.json` gives the physics boxes (`{ x, y, z, w, h, d, rot }` in metres around their middle,
  `rot` the turn about Y in radians), the seats and the spots.
- The model reloads in the preview when it's rebuilt, like any file.

## Don'ts

- Don't write Python or Blender scripts for Kairos, and don't edit `.glb` / `.info.json`: Kairos only builds recipes.
- Don't copy a real brand's product, logo or a known character. Make your own design.
- Don't leave problems unread: fix them, or say why one is fine (a lamp hanging from the ceiling is `mount:
  "ceiling"`, not a floating part).
