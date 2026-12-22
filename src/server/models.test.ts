import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ModelRecipeSchema } from "../shared/model.ts";
import { Blender, BlenderMissing, builderHash, findBlender, probeBlender } from "./blender.ts";
import { installFakeBlender } from "./fake-blender.ts";
import { Models, modelFiles, readRecipe } from "./models.ts";

let root: string;
let fake: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "kairos-models-"));
  fake = await installFakeBlender(root);
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const TABLE = {
  size: [0.8, 0.75, 0.8],
  materials: { wood: { color: "#a0673c" } },
  parts: [
    {
      name: "top",
      shape: "cylinder",
      radius: 0.4,
      height: 0.04,
      at: [0, 0.73, 0],
      material: "wood",
    },
    {
      name: "leg",
      shape: "cylinder",
      radius: 0.03,
      height: 0.71,
      at: [0, 0.355, 0],
      material: "wood",
    },
  ],
};

let n = 0;
async function film(recipes: Record<string, unknown>) {
  const dir = join(root, `film-${++n}`);
  await mkdir(join(dir, "models"), { recursive: true });
  for (const [name, recipe] of Object.entries(recipes)) {
    await writeFile(
      join(dir, "models", `${name}.model.json`),
      typeof recipe === "string" ? recipe : JSON.stringify(recipe, null, 2),
    );
  }
  return { id: `film-${n}`, dir };
}

const models = (path: string | null = fake, changes: string[] = []) =>
  new Models({
    blender: new Blender({
      info: async () => (path ? { path, version: "5.3.1", ok: true } : null),
    }),
    builder: "test-builder",
    onChange: (id) => changes.push(id),
    delayMs: 20,
  });

describe("recipes", () => {
  it("checks recipes and says what's wrong in plain words", () => {
    expect(ModelRecipeSchema.safeParse(TABLE).success).toBe(true);
    const bad = ModelRecipeSchema.safeParse({
      parts: [
        { shape: "cylinder", radius: 0, height: 1, material: "steel" },
        { shape: "sphere" },
        { shape: "blob" },
      ],
    });
    expect(bad.success).toBe(false);
    const messages = bad.error?.issues.map((issue) => issue.message).join("\n") ?? "";
    expect(messages).toContain("A cylinder's radius must be more than 0.");
    expect(messages).toContain("A shape is one of: box, cylinder, cone, sphere");
    // Once the shapes are right, the materials are checked too.
    const unknown = ModelRecipeSchema.safeParse({
      parts: [{ name: "leg", shape: "cylinder", radius: 0.1, height: 1, material: "steel" }],
    });
    expect(unknown.error?.issues[0]?.message).toBe(
      '"leg" uses the material "steel", which isn\'t in materials.',
    );
  });

  it("refuses too many copies", () => {
    const many = ModelRecipeSchema.safeParse({
      parts: [1, 2, 3].map(() => ({
        shape: "box",
        size: [1, 1, 1],
        repeat: { count: 100 },
        mirror: ["x", "y", "z"],
      })),
    });
    expect(many.success).toBe(false);
    expect(many.error?.issues[0]?.message).toContain("2400 parts");
  });

  it("hashes what the recipe says, not how it is written", async () => {
    const a = await film({ table: TABLE });
    const b = await film({ table: JSON.stringify(TABLE) });
    const ra = await readRecipe(a.dir, "table", "x");
    const rb = await readRecipe(b.dir, "table", "x");
    expect(ra.ok && rb.ok && ra.hash === rb.hash).toBe(true);
    const other = await readRecipe(a.dir, "table", "y");
    expect(ra.ok && other.ok && ra.hash !== other.hash).toBe(true);
  });
});

describe("building models", () => {
  it("builds new recipes once, then knows they are up to date", async () => {
    const changes: string[] = [];
    const m = models(fake, changes);
    const f = await film({ table: TABLE, lamp: { ...TABLE, description: "a lamp" } });
    expect((await m.list(f)).map((model) => [model.name, model.state])).toEqual([
      ["lamp", "new"],
      ["table", "new"],
    ]);
    const report = await m.build(f);
    expect(report.blender).toBe("5.3.1");
    expect(report.results.map((result) => [result.name, result.outcome])).toEqual([
      ["lamp", "built"],
      ["table", "built"],
    ]);
    expect(existsSync(modelFiles(f.dir, "table").glb)).toBe(true);
    expect(existsSync(modelFiles(f.dir, "table").sheet)).toBe(true);
    expect(changes.length).toBeGreaterThanOrEqual(2);
    const list = await m.list(f);
    expect(list.every((model) => model.state === "ready" && model.sheet)).toBe(true);

    // Nothing changed: nothing is built again (unless forced).
    const again = await m.build(f);
    expect(again.blender).toBeNull();
    expect(again.results.map((result) => result.outcome)).toEqual(["ready", "ready"]);
    const forced = await m.build(f, { names: ["table"], force: true });
    expect(forced.results.map((result) => result.outcome)).toEqual(["built"]);

    // A changed recipe is out of date.
    await writeFile(
      modelFiles(f.dir, "table").recipe,
      JSON.stringify({ ...TABLE, size: [0.9, 0.75, 0.9] }),
    );
    expect((await m.list(f)).find((model) => model.name === "table")?.state).toBe("outdated");
  });

  it("remembers a failed build, and doesn't retry it by itself", async () => {
    const log = join(root, "fail-log.jsonl");
    process.env.FAKE_BLENDER_LOG = log;
    try {
      const m = models();
      const f = await film({ broken: { ...TABLE, description: "fail" } });
      const report = await m.build(f);
      expect(report.results[0]).toMatchObject({
        name: "broken",
        outcome: "failed",
        error: "It broke.",
      });
      const [model] = await m.list(f);
      expect(model).toMatchObject({ state: "failed", error: "It broke." });
      const state = JSON.parse(await readFile(join(f.dir, ".kairos", "models.json"), "utf8"));
      expect(state.failed.broken.error).toBe("It broke.");
      // The background build skips it; asking again tries again.
      m.changed(f);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const runs = (await readFile(log, "utf8")).trim().split("\n").length;
      expect(runs).toBe(1);
      await m.build(f);
      expect((await readFile(log, "utf8")).trim().split("\n")).toHaveLength(2);
    } finally {
      delete process.env.FAKE_BLENDER_LOG;
    }
  });

  it("builds changed recipes by itself", async () => {
    const m = models();
    const f = await film({ table: TABLE });
    m.changed(f);
    let state = "";
    for (let i = 0; i < 80 && state !== "ready"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      state = (await m.list(f))[0]?.state ?? "";
    }
    expect(state).toBe("ready");
  });

  it("never sends a broken recipe to Blender", async () => {
    const m = models();
    const f = await film({ bad: "{ nope", worse: { parts: [{ shape: "box" }] } });
    const list = await m.list(f);
    expect(list.map((model) => model.state)).toEqual(["broken", "broken"]);
    expect(list[0]?.error).toContain("isn't valid JSON");
    const report = await m.build(f);
    expect(report.blender).toBeNull();
    expect(report.results.every((result) => result.outcome === "failed")).toBe(true);
    expect(report.results[1]?.error).toContain("parts[0]");
  });

  it("says when Blender is missing", async () => {
    const m = models(null);
    const f = await film({ table: TABLE });
    await expect(m.build(f)).rejects.toBeInstanceOf(BlenderMissing);
    expect((await m.list(f))[0]?.state).toBe("new");
  });
});

// The real thing, when Blender is installed (KAIROS_BLENDER, the PATH, the usual installs or Steam).
const realBlender = findBlender();
describe.skipIf(!realBlender)("building with the real Blender", () => {
  it("builds a model, its info, its physics boxes and its picture", async () => {
    const info = await probeBlender(realBlender);
    if (!info?.ok) return;
    const m = new Models({
      blender: new Blender({ info: async () => info }),
      builder: builderHash(),
    });
    const f = await film({
      door: {
        materials: { paint: { color: "#b13e53" }, frame: { color: "#f4f4f4" } },
        groups: { leaf: { pivot: [-0.45, 0, 0] } },
        parts: [
          {
            name: "jamb",
            shape: "box",
            size: [0.08, 2.1, 0.12],
            at: [-0.49, 1.05, 0],
            material: "frame",
            mirror: ["x"],
          },
          {
            name: "head",
            shape: "box",
            size: [1.06, 0.08, 0.12],
            at: [0, 2.14, 0],
            material: "frame",
          },
          {
            name: "panel",
            shape: "box",
            size: [0.9, 2.06, 0.045],
            at: [0, 1.03, 0],
            bevel: 0.006,
            material: "paint",
            group: "leaf",
            cut: [{ shape: "box", size: [0.3, 0.6, 0.02], at: [0, 1.5, 0.025] }],
          },
          { name: "lamp", shape: "sphere", radius: 0.05, at: [0.8, 2.4, 0.3], material: "frame" },
        ],
      },
    });
    const report = await m.build(f);
    const result = report.results[0];
    expect(result?.outcome, result?.error).toBe("built");
    expect(result?.info?.meshes).toEqual(["body", "leaf"]);
    expect(result?.info?.groups.leaf?.pivot).toEqual([-0.45, 0, 0]);
    expect(result?.info?.size[1]).toBeCloseTo(2.45, 2);
    expect(result?.info?.boxes.map((box) => box.part)).toEqual([
      "jamb",
      "jamb.1",
      "head",
      "panel",
      "lamp",
    ]);
    expect(result?.info?.problems).toEqual([
      '"lamp" floats: it touches nothing that leads to the ground.',
    ]);
    const glb = await readFile(modelFiles(f.dir, "door").glb);
    expect(glb.subarray(0, 4).toString()).toBe("glTF");
    const png = await readFile(modelFiles(f.dir, "door").sheet);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
  }, 120_000);
});
