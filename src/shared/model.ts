/**
 * 3D models built with Blender. Claude writes a **recipe** (`models/<name>.model.json` in a film): plain data, never
 * code. The hub checks it with `ModelRecipeSchema`, then Kairos' own Python (`blender/`) builds `models/<name>.glb`
 * and `models/<name>.info.json`, and draws a picture sheet (`.kairos/models/<name>.png`).
 *
 * Recipe space is like three.js: metres, Y up, the model's front facing +Z, its feet on y = 0 (for a model that stands
 * on the floor), its middle over x = 0, z = 0. Angles are in degrees.
 */
import { z } from "zod";

/** A model's name: its file name in `models/`. */
export const MODEL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const ModelNameSchema = z
  .string()
  .regex(
    MODEL_NAME_PATTERN,
    "A model's name uses small letters, digits and dashes, like cafe-table.",
  );

const finite = (what: string) => z.number({ error: `${what} must be a number.` }).finite();
const length = (what: string) =>
  finite(what).positive(`${what} must be more than 0.`).max(500, `${what} can be at most 500 m.`);
const vec3 = (what: string) => z.tuple([finite(what), finite(what), finite(what)]);
const size3 = (what: string) => z.tuple([length(what), length(what), length(what)]);
const point2 = z.tuple([finite("A point"), finite("A point")]);
const color = z
  .string()
  .regex(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i, 'A colour is written like "#a0673c".');

/** Where a shape sits and how it turns, in the model's space. */
const placement = {
  /** Its middle (a lathe's or tube's own origin), in metres. */
  at: vec3("at").optional(),
  /** Turns about X, then Y, then Z, in degrees (as three.js does). */
  rotate: vec3("rotate").optional(),
  scale: size3("scale").optional(),
  /** How many sides round shapes get (default: about one per 2 cm of the circle, 12 to 64). */
  segments: z.number().int().min(3).max(128).optional(),
};

/** The shapes, each with what sizes it. */
const shapes = {
  box: { shape: z.literal("box"), size: size3("A box's size") },
  cylinder: {
    shape: z.literal("cylinder"),
    radius: length("A cylinder's radius"),
    height: length("A cylinder's height"),
  },
  cone: {
    shape: z.literal("cone"),
    radius: length("A cone's radius"),
    /** The radius at the top (0, a point, by default). */
    top: finite("A cone's top").min(0).optional(),
    height: length("A cone's height"),
  },
  sphere: {
    shape: z.literal("sphere"),
    radius: length("A sphere's radius").optional(),
    /** An egg or a pebble: width, height, depth. */
    size: size3("A sphere's size").optional(),
  },
  capsule: {
    shape: z.literal("capsule"),
    radius: length("A capsule's radius"),
    /** End to end. */
    height: length("A capsule's height"),
  },
  torus: {
    shape: z.literal("torus"),
    radius: length("A torus's radius"),
    thickness: length("A torus's thickness"),
  },
  lathe: {
    shape: z.literal("lathe"),
    /** [radius, y] points, bottom to top, turned around the Y axis (a vase, a lamp shade, a bottle). */
    profile: z.array(point2).min(2).max(200),
  },
  extrude: {
    shape: z.literal("extrude"),
    /** [x, y] points of an outline (a star, a sign, a gable wall), pushed out along Z, centred. */
    outline: z.array(point2).min(3).max(200),
    depth: length("An extrusion's depth"),
  },
  tube: {
    shape: z.literal("tube"),
    /** [x, y, z] points the tube follows (a pipe, a handle, a cable), in the model's space. */
    path: z.array(vec3("A path point")).min(2).max(200),
    radius: length("A tube's radius"),
    /** A smooth curve through the points (default), or straight lines between them (false). */
    smooth: z.boolean().optional(),
  },
};

/** Every shape, placed, with `extra` fields: one union keyed on `shape`. */
function shapeUnion<E extends z.ZodRawShape>(extra: E) {
  return z.discriminatedUnion(
    "shape",
    [
      z.object({ ...shapes.box, ...placement, ...extra }),
      z.object({ ...shapes.cylinder, ...placement, ...extra }),
      z.object({ ...shapes.cone, ...placement, ...extra }),
      z.object({ ...shapes.sphere, ...placement, ...extra }),
      z.object({ ...shapes.capsule, ...placement, ...extra }),
      z.object({ ...shapes.torus, ...placement, ...extra }),
      z.object({ ...shapes.lathe, ...placement, ...extra }),
      z.object({ ...shapes.extrude, ...placement, ...extra }),
      z.object({ ...shapes.tube, ...placement, ...extra }),
    ],
    {
      error: `A shape is one of: ${Object.keys(shapes).join(", ")}.`,
    },
  );
}

/** What can be cut out of a part: any shape, placed in the model's space. */
export const CutSchema = shapeUnion({});

const partFields = {
  name: z.string().min(1).max(60).optional(),
  material: z.string().min(1).max(40).optional(),
  /** Rounded edges, this wide (metres). */
  bevel: finite("bevel").min(0).max(1).optional(),
  bevelSegments: z.number().int().min(1).max(8).optional(),
  /** Smoother, rounder: 1 to 3. */
  subdivide: z.number().int().min(0).max(3).optional(),
  /** Smooth shading (true), flat (false), or smooth up to this angle in degrees. Round shapes are smooth by default. */
  smooth: z.union([z.boolean(), finite("smooth").min(0).max(180)]).optional(),
  /** Shapes cut out of this part (holes, panels, windows). */
  cut: z.array(CutSchema).max(20).optional(),
  /** Copies mirrored across the model's middle: ["x"] for left and right, ["x", "z"] for four corners. */
  mirror: z
    .array(z.enum(["x", "y", "z"]))
    .max(3)
    .optional(),
  /** Copies in a row or around (chairs around a table): `step` moves each copy, `turn` turns it about the model's middle. */
  repeat: z
    .object({
      count: z.number().int().min(1).max(100),
      step: vec3("repeat.step").optional(),
      turn: vec3("repeat.turn").optional(),
    })
    .optional(),
  /** A moving piece (a door, a lid): kept as its own mesh, turning around its group's pivot. */
  group: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,30}$/, "A group's name uses small letters, digits and dashes.")
    .refine((name) => name !== "body", '"body" is the name of everything not in a group.')
    .optional(),
  /** Leave it out of the physics boxes (thin decoration nobody bumps into). */
  physics: z.boolean().optional(),
};

export const PartSchema = shapeUnion(partFields);
export type ModelPart = z.infer<typeof PartSchema>;
/** The fields the checks below read, whatever the shape. */
interface PartView {
  shape: string;
  name?: string;
  material?: string;
  radius?: number;
  size?: unknown;
  mirror?: string[];
  repeat?: { count: number };
}

export const ModelMaterialSchema = z.object({
  color: color,
  roughness: finite("roughness").min(0).max(1).optional(),
  metalness: finite("metalness").min(0).max(1).optional(),
  /** Glows, this strongly (a lamp's bulb: 2 to 5). */
  emission: finite("emission").min(0).max(100).optional(),
  /** The glow's colour (default: `color`). */
  glow: color.optional(),
  /** 1 solid, 0 invisible (glass: about 0.3). */
  opacity: finite("opacity").min(0).max(1).optional(),
  /** A texture the film's engine draws itself (wood, plaster...), carried in the model. */
  texture: z
    .object({
      kind: z.string().min(1).max(40),
      seed: z.number().int().optional(),
      scale: finite("texture.scale").positive().optional(),
    })
    .optional(),
});
export type ModelMaterial = z.infer<typeof ModelMaterialSchema>;

export const ModelRecipeSchema = z
  .object({
    /** What it is, in a few words (for people reading the file). */
    description: z.string().max(500).optional(),
    /** Its real size, width × height × depth in metres: the build checks it. */
    size: size3("size").optional(),
    /** What holds it: the floor (default), a wall (its back), the ceiling (its top), or nothing (free). */
    mount: z.enum(["floor", "wall", "ceiling", "free"]).optional(),
    /** "low": fewer sides on round shapes and a smaller triangle budget (low-poly looks). */
    detail: z.enum(["normal", "low"]).optional(),
    /** Most triangles it may have (default 20,000; 2,000 for low detail). */
    budget: z.number().int().min(12).max(500_000).optional(),
    materials: z.record(z.string().min(1).max(40), ModelMaterialSchema).default({}),
    parts: z.array(PartSchema).min(1, "A recipe needs at least one part.").max(400),
    /** Moving pieces' pivots (the hinge of a door), by group name. */
    groups: z.record(z.string(), z.object({ pivot: vec3("pivot") })).optional(),
    /** Where someone sits: the seat's top, and which way they face (degrees about Y, 0 = +Z). */
    seats: z
      .array(z.object({ at: vec3("seat"), facing: finite("facing").optional() }))
      .max(50)
      .optional(),
    /** Named points (where a cup goes, where someone stands to use it). */
    spots: z.record(z.string(), vec3("spot")).optional(),
  })
  .superRefine((recipe, ctx) => {
    let copies = 0;
    recipe.parts.forEach((part, index) => {
      const p = part as unknown as PartView;
      const label = p.name ? `"${p.name}"` : `Part ${index + 1}`;
      if (p.material && !(p.material in recipe.materials)) {
        ctx.addIssue({
          code: "custom",
          path: ["parts", index, "material"],
          message: `${label} uses the material "${p.material}", which isn't in materials.`,
        });
      }
      if (p.shape === "sphere" && !p.radius && !p.size) {
        ctx.addIssue({
          code: "custom",
          path: ["parts", index],
          message: `${label} is a sphere: give it a radius or a size.`,
        });
      }
      const mirrors = 2 ** (p.mirror?.length ?? 0);
      copies += (p.repeat?.count ?? 1) * mirrors;
    });
    if (copies > 2000) {
      ctx.addIssue({
        code: "custom",
        path: ["parts"],
        message: `The recipe makes ${copies} parts with its copies: 2,000 at most.`,
      });
    }
  });
export type ModelRecipe = z.infer<typeof ModelRecipeSchema>;

/** A physics box, in the films' convention: its middle, its size, its turn about Y (radians, like rotation.y). */
export const ModelBoxSchema = z.object({
  part: z.string(),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  w: z.number(),
  h: z.number(),
  d: z.number(),
  rot: z.number(),
});

/** `models/<name>.info.json`, written by the build. */
export const ModelInfoSchema = z.object({
  kairos: z.literal("model-info/1"),
  name: z.string(),
  /** The recipe and the builder it was built from: a different one means it's out of date. */
  hash: z.string(),
  builder: z.string(),
  blender: z.string(),
  size: z.tuple([z.number(), z.number(), z.number()]),
  bounds: z.object({
    min: z.tuple([z.number(), z.number(), z.number()]),
    max: z.tuple([z.number(), z.number(), z.number()]),
  }),
  mount: z.string(),
  triangles: z.number(),
  materials: z.array(z.string()),
  meshes: z.array(z.string()),
  groups: z.record(z.string(), z.object({ pivot: z.tuple([z.number(), z.number(), z.number()]) })),
  boxes: z.array(ModelBoxSchema),
  seats: z.array(z.unknown()),
  spots: z.record(z.string(), z.unknown()),
  problems: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

/**
 * Where a model stands: `ready` (built from this recipe), `outdated` (the recipe changed), `new` (never built),
 * `building`, `failed` (the last build of this recipe failed), or `broken` (the recipe can't be read).
 */
export const ModelStateSchema = z.enum([
  "ready",
  "outdated",
  "new",
  "building",
  "failed",
  "broken",
]);
export type ModelState = z.infer<typeof ModelStateSchema>;

export const ModelSummarySchema = z.object({
  name: z.string(),
  state: ModelStateSchema,
  /** Why it failed, or what's wrong with the recipe. */
  error: z.string().optional(),
  problems: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  size: z.tuple([z.number(), z.number(), z.number()]).optional(),
  triangles: z.number().optional(),
  /** It has a picture sheet. */
  sheet: z.boolean().default(false),
});
export type ModelSummary = z.infer<typeof ModelSummarySchema>;

/** GET /api/films/:id/models */
export const FilmModelsSchema = z.object({
  /** Blender can build here (found, and new enough). */
  blender: z.boolean(),
  models: z.array(ModelSummarySchema),
});
export type FilmModels = z.infer<typeof FilmModelsSchema>;

/** POST /api/films/:id/models/build */
export const BuildModelsSchema = z.object({
  /** Only these (default: every model that isn't built from its recipe). */
  names: z.array(ModelNameSchema).max(50).optional(),
  /** Build them again even when they're up to date. */
  force: z.boolean().optional(),
});

export const ModelBuildResultSchema = z.object({
  name: z.string(),
  /** built now, already ready, or failed (`error`). */
  outcome: z.enum(["built", "ready", "failed"]),
  error: z.string().optional(),
  seconds: z.number().optional(),
  info: ModelInfoSchema.optional(),
});
export type ModelBuildResult = z.infer<typeof ModelBuildResultSchema>;

export const ModelBuildReportSchema = z.object({
  blender: z.string().nullable(),
  results: z.array(ModelBuildResultSchema),
});
export type ModelBuildReport = z.infer<typeof ModelBuildReportSchema>;

/** Blender on this computer (null: not found). `ok`: new enough (5.2 or newer). */
export const BlenderInfoSchema = z.object({
  path: z.string(),
  version: z.string(),
  ok: z.boolean(),
});
export type BlenderInfo = z.infer<typeof BlenderInfoSchema>;

/** The oldest Blender Kairos builds with: 5.2 LTS. */
export const MIN_BLENDER: readonly [number, number] = [5, 2];

/** Turns zod's complaints about a recipe into short lines Claude can act on. */
export function recipeProblems(error: z.ZodError): string[] {
  return error.issues.slice(0, 12).map((issue) => {
    const where = issue.path.length
      ? issue.path
          .map((part) => (typeof part === "number" ? `[${part}]` : `.${String(part)}`))
          .join("")
      : "";
    return where ? `${where.replace(/^\./, "")}: ${issue.message}` : issue.message;
  });
}
