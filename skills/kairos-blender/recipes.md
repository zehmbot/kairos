# Recipes that build cleanly

Each of these was built with Kairos and has no problems. Copy one as a start, change the sizes and
materials, and build it again.

## A chair: mirrored legs, repeated slats, a seat

`models/cafe-chair.model.json`

```json
{
  "description": "A wooden café chair with three back slats",
  "size": [0.42, 0.9, 0.42],
  "materials": {
    "wood": { "color": "#b5835a", "roughness": 0.6, "texture": { "kind": "wood", "seed": 7 } }
  },
  "parts": [
    { "name": "seat", "shape": "box", "size": [0.42, 0.035, 0.42], "at": [0, 0.4325, 0], "bevel": 0.006, "material": "wood" },
    { "name": "front-leg", "shape": "cylinder", "radius": 0.016, "height": 0.42, "at": [0.18, 0.21, 0.18], "material": "wood", "mirror": ["x"] },
    { "name": "back-post", "shape": "box", "size": [0.035, 0.9, 0.035], "at": [0.18, 0.45, -0.19], "bevel": 0.004, "material": "wood", "mirror": ["x"] },
    { "name": "slat", "shape": "box", "size": [0.36, 0.05, 0.018], "at": [0, 0.6, -0.19], "bevel": 0.003, "material": "wood",
      "repeat": { "count": 3, "step": [0, 0.11, 0] } }
  ],
  "seats": [{ "at": [0, 0.45, 0], "facing": 0 }]
}
```

## A mug: a lathe with a wall, a tube handle

`models/mug.model.json`

```json
{
  "description": "A white mug with a handle",
  "size": [0.12, 0.1, 0.085],
  "mount": "floor",
  "materials": { "glaze": { "color": "#f4f1ea", "roughness": 0.25 } },
  "parts": [
    { "name": "cup", "shape": "lathe", "material": "glaze",
      "profile": [[0, 0], [0.039, 0], [0.042, 0.004], [0.042, 0.1], [0.038, 0.1], [0.038, 0.008], [0, 0.008]] },
    { "name": "handle", "shape": "tube", "radius": 0.007, "material": "glaze",
      "path": [[0.038, 0.082, 0], [0.068, 0.078, 0], [0.074, 0.05, 0], [0.066, 0.024, 0], [0.038, 0.022, 0]] }
  ],
  "spots": { "drink": [0, 0.1, 0] }
}
```

## A bookcase against a wall: repeated shelves

`models/bookcase.model.json`

```json
{
  "description": "A tall bookcase with six shelves",
  "size": [0.82, 1.93, 0.31],
  "mount": "wall",
  "materials": {
    "board": { "color": "#e9e2d0", "roughness": 0.55 },
    "back": { "color": "#cfc6b0", "roughness": 0.7 }
  },
  "parts": [
    { "name": "side", "shape": "box", "size": [0.02, 1.9, 0.3], "at": [0.39, 0.95, 0], "bevel": 0.003, "material": "board", "mirror": ["x"] },
    { "name": "back-panel", "shape": "box", "size": [0.78, 1.9, 0.01], "at": [0, 0.95, -0.145], "material": "back" },
    { "name": "shelf", "shape": "box", "size": [0.76, 0.02, 0.29], "at": [0, 0.05, 0.005], "bevel": 0.002, "material": "board",
      "repeat": { "count": 6, "step": [0, 0.36, 0] } },
    { "name": "top", "shape": "box", "size": [0.82, 0.03, 0.31], "at": [0, 1.915, 0], "bevel": 0.004, "material": "board" }
  ]
}
```

## A wall with a window: a cut, a frame, glass

`models/wall-window.model.json`

```json
{
  "description": "A 3 m piece of wall with a window",
  "size": [3, 2.6, 0.22],
  "materials": {
    "plaster": { "color": "#efe6d8", "roughness": 0.9, "texture": { "kind": "plaster", "seed": 2 } },
    "frame": { "color": "#f7f7f2", "roughness": 0.45 },
    "glass": { "color": "#bcd7e8", "roughness": 0.05, "opacity": 0.3 }
  },
  "parts": [
    { "name": "wall", "shape": "box", "size": [3, 2.6, 0.15], "at": [0, 1.3, 0], "material": "plaster",
      "cut": [{ "shape": "box", "size": [1.2, 1.2, 0.4], "at": [0, 1.5, 0] }] },
    { "name": "frame-side", "shape": "box", "size": [0.05, 1.3, 0.08], "at": [0.625, 1.5, 0.04], "bevel": 0.004, "material": "frame", "mirror": ["x"] },
    { "name": "frame-head", "shape": "box", "size": [1.3, 0.05, 0.08], "at": [0, 2.125, 0.04], "bevel": 0.004, "material": "frame" },
    { "name": "sill", "shape": "box", "size": [1.4, 0.04, 0.2], "at": [0, 0.88, 0.04], "bevel": 0.006, "material": "frame" },
    { "name": "mullion", "shape": "box", "size": [0.04, 1.2, 0.05], "at": [0, 1.5, 0.02], "material": "frame" },
    { "name": "pane", "shape": "box", "size": [1.2, 1.2, 0.01], "at": [0, 1.5, 0], "material": "glass", "physics": false }
  ]
}
```

## A desk lamp: a lathe base, a tube arm, a glowing bulb

`models/desk-lamp.model.json`

```json
{
  "description": "A small desk lamp with a glowing bulb",
  "materials": {
    "metal": { "color": "#3b5dc9", "roughness": 0.35, "metalness": 0.6 },
    "bulb": { "color": "#fff3d0", "emission": 4, "glow": "#ffd27a" }
  },
  "parts": [
    { "name": "base", "shape": "lathe", "material": "metal", "profile": [[0, 0], [0.08, 0], [0.08, 0.015], [0.06, 0.03], [0, 0.03]] },
    { "name": "arm", "shape": "tube", "radius": 0.008, "material": "metal", "path": [[0, 0.02, 0], [0, 0.25, 0.01], [0.04, 0.37, 0.05]] },
    { "name": "shade", "shape": "cone", "radius": 0.07, "top": 0.025, "height": 0.09, "at": [0.05, 0.34, 0.06], "material": "metal" },
    { "name": "bulb", "shape": "sphere", "radius": 0.025, "at": [0.05, 0.31, 0.06], "material": "bulb", "physics": false }
  ]
}
```

## A door that opens: a group turning on its hinge

`models/front-door.model.json`

```json
{
  "description": "A front door in its frame; the leaf swings on its left hinge",
  "size": [1.06, 2.18, 0.14],
  "materials": {
    "paint": { "color": "#b13e53", "roughness": 0.5 },
    "frame": { "color": "#f4f4f4", "roughness": 0.5 },
    "brass": { "color": "#ffcd75", "roughness": 0.3, "metalness": 1 }
  },
  "groups": { "leaf": { "pivot": [-0.45, 0, 0] } },
  "parts": [
    { "name": "jamb", "shape": "box", "size": [0.08, 2.1, 0.12], "at": [-0.49, 1.05, 0], "material": "frame", "mirror": ["x"] },
    { "name": "head", "shape": "box", "size": [1.06, 0.08, 0.12], "at": [0, 2.14, 0], "material": "frame" },
    { "name": "panel", "shape": "box", "size": [0.9, 2.09, 0.045], "at": [0, 1.045, 0], "bevel": 0.006, "material": "paint", "group": "leaf",
      "cut": [
        { "shape": "box", "size": [0.3, 0.6, 0.02], "at": [-0.2, 1.5, 0.025] },
        { "shape": "box", "size": [0.3, 0.6, 0.02], "at": [0.2, 1.5, 0.025] },
        { "shape": "box", "size": [0.3, 0.7, 0.02], "at": [-0.2, 0.6, 0.025] },
        { "shape": "box", "size": [0.3, 0.7, 0.02], "at": [0.2, 0.6, 0.025] }
      ] },
    { "name": "knob", "shape": "sphere", "radius": 0.03, "at": [0.33, 1.0, 0.05], "material": "brass", "group": "leaf" }
  ]
}
```

## A low-poly tree: detail low, few sides

`models/pine.model.json`

```json
{
  "description": "A low-poly pine tree",
  "detail": "low",
  "materials": {
    "bark": { "color": "#5d4037", "roughness": 0.9 },
    "needles": { "color": "#257179", "roughness": 0.8 }
  },
  "parts": [
    { "name": "trunk", "shape": "cylinder", "radius": 0.15, "height": 1.2, "segments": 7, "at": [0, 0.6, 0], "material": "bark" },
    { "name": "lower", "shape": "cone", "radius": 1.2, "height": 1.8, "segments": 8, "at": [0, 1.7, 0], "material": "needles" },
    { "name": "middle", "shape": "cone", "radius": 0.95, "height": 1.5, "segments": 8, "at": [0, 2.6, 0], "rotate": [0, 22, 0], "material": "needles" },
    { "name": "crown", "shape": "cone", "radius": 0.65, "height": 1.2, "segments": 8, "at": [0, 3.4, 0], "material": "needles" }
  ]
}
```
