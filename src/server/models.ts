/**
 * A film's 3D models: recipes in `models/<name>.model.json` (Claude writes them), built by Blender into
 * `models/<name>.glb` + `models/<name>.info.json`, with a picture sheet in `.kairos/models/<name>.png`.
 *
 * A model is up to date when its info's `hash` matches its recipe and Kairos' builder. A build that failed is
 * remembered in `.kairos/models.json` (with the recipe's hash), so the same broken recipe isn't tried again by
 * itself. Recipes are checked here first (`ModelRecipeSchema`), so Blender only ever gets valid data.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  MODEL_NAME_PATTERN,
  type ModelBuildReport,
  type ModelBuildResult,
  type ModelInfo,
  ModelInfoSchema,
  type ModelRecipe,
  ModelRecipeSchema,
  type ModelSummary,
  recipeProblems,
} from "../shared/model.ts";
import { writeFileAtomic } from "./atomic-write.ts";
import type { Blender } from "./blender.ts";

export const MODELS_DIR = "models";
const RECIPE_SUFFIX = ".model.json";

export function modelFiles(dir: string, name: string) {
  return {
    recipe: join(dir, MODELS_DIR, `${name}${RECIPE_SUFFIX}`),
    glb: join(dir, MODELS_DIR, `${name}.glb`),
    info: join(dir, MODELS_DIR, `${name}.info.json`),
    sheet: join(dir, ".kairos", "models", `${name}.png`),
  };
}

const stateFile = (dir: string) => join(dir, ".kairos", "models.json");

/** The models a film has recipes for, by name. */
export async function recipeNames(dir: string): Promise<string[]> {
  const entries = await readdir(join(dir, MODELS_DIR)).catch(() => [] as string[]);
  return entries
    .filter((entry) => entry.endsWith(RECIPE_SUFFIX))
    .map((entry) => entry.slice(0, -RECIPE_SUFFIX.length))
    .filter((name) => MODEL_NAME_PATTERN.test(name))
    .sort();
}

export type ReadRecipe =
  | { ok: true; recipe: ModelRecipe; hash: string }
  | { ok: false; error: string };

/** The recipe, checked, and its hash with the builder's (whitespace and key order don't count). */
export async function readRecipe(dir: string, name: string, builder: string): Promise<ReadRecipe> {
  const text = await readFile(modelFiles(dir, name).recipe, "utf8").catch(() => null);
  if (text === null)
    return { ok: false, error: `There is no recipe models/${name}${RECIPE_SUFFIX}.` };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `The recipe isn't valid JSON: ${(error as Error).message}` };
  }
  const parsed = ModelRecipeSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      error: `The recipe has problems:\n- ${recipeProblems(parsed.error).join("\n- ")}`,
    };
  }
  const hash = createHash("sha256")
    .update(builder)
    .update("\n")
    .update(stableJson(parsed.data))
    .digest("hex")
    .slice(0, 16);
  return { ok: true, recipe: parsed.data, hash };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function readInfo(dir: string, name: string): Promise<ModelInfo | null> {
  const text = await readFile(modelFiles(dir, name).info, "utf8").catch(() => null);
  if (text === null) return null;
  try {
    const parsed = ModelInfoSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

interface Failure {
  hash: string;
  error: string;
  at: string;
}
interface ModelsState {
  failed: Record<string, Failure>;
}

async function readState(dir: string): Promise<ModelsState> {
  try {
    const json = JSON.parse(await readFile(stateFile(dir), "utf8")) as Partial<ModelsState>;
    return { failed: json.failed && typeof json.failed === "object" ? json.failed : {} };
  } catch {
    return { failed: {} };
  }
}

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

export interface FilmRef {
  id: string;
  dir: string;
}

export interface ModelsOptions {
  blender: Blender;
  /** The builder's fingerprint (`builderHash`). */
  builder: string;
  /** A film's models changed (built, failed, or started building). */
  onChange?: (id: string) => void;
  /** Quiet time after a film's files change before its models build by themselves. */
  delayMs?: number;
}

/** Builds films' models, keeps track of where each stands, and builds changed recipes by themselves. */
export class Models {
  #options: ModelsOptions;
  /** Per film: the build running now (builds of one film wait for each other). */
  #chains = new Map<string, Promise<unknown>>();
  #building = new Map<string, Set<string>>();
  #timers = new Map<string, NodeJS.Timeout>();
  #closed = false;

  constructor(options: ModelsOptions) {
    this.#options = options;
  }

  /** Blender as found now (null: not installed). */
  blenderInfo() {
    return this.#options.blender.info();
  }

  async list(film: FilmRef): Promise<ModelSummary[]> {
    const state = await readState(film.dir);
    const building = this.#building.get(film.id) ?? new Set();
    const out: ModelSummary[] = [];
    for (const name of await recipeNames(film.dir)) {
      const files = modelFiles(film.dir, name);
      const [recipe, info, sheet] = await Promise.all([
        readRecipe(film.dir, name, this.#options.builder),
        readInfo(film.dir, name),
        exists(files.sheet),
      ]);
      const measured = info
        ? {
            problems: info.problems,
            warnings: info.warnings,
            size: info.size,
            triangles: info.triangles,
          }
        : { problems: [], warnings: [] };
      if (!recipe.ok) {
        out.push({ name, state: "broken", error: recipe.error, ...measured, sheet });
        continue;
      }
      const failed = state.failed[name];
      const summary: ModelSummary = building.has(name)
        ? { name, state: "building", ...measured, sheet }
        : info?.hash === recipe.hash
          ? { name, state: "ready", ...measured, sheet }
          : failed?.hash === recipe.hash
            ? { name, state: "failed", error: failed.error, ...measured, sheet }
            : { name, state: info ? "outdated" : "new", ...measured, sheet };
      out.push(summary);
    }
    return out;
  }

  /**
   * Builds the film's models that aren't built from their recipe (or only `names`, or all of those again with
   * `force`). Waits for a build of the same film already running. Throws `BlenderMissing` without Blender.
   */
  build(
    film: FilmRef,
    options: { names?: string[]; force?: boolean; auto?: boolean } = {},
  ): Promise<ModelBuildReport> {
    const before = this.#chains.get(film.id) ?? Promise.resolve();
    const next = before.then(
      () => this.#build(film, options),
      () => this.#build(film, options),
    );
    this.#chains.set(
      film.id,
      next.catch(() => undefined),
    );
    return next;
  }

  async #build(
    film: FilmRef,
    options: { names?: string[]; force?: boolean; auto?: boolean },
  ): Promise<ModelBuildReport> {
    const { builder } = this.#options;
    const all = await recipeNames(film.dir);
    const names = options.names ?? all;
    const state = await readState(film.dir);
    const results: ModelBuildResult[] = [];
    const jobs: { name: string; hash: string; recipe: ModelRecipe }[] = [];
    for (const name of names) {
      if (!all.includes(name)) {
        results.push({
          name,
          outcome: "failed",
          error: `There is no recipe models/${name}${RECIPE_SUFFIX}.`,
        });
        continue;
      }
      const recipe = await readRecipe(film.dir, name, builder);
      if (!recipe.ok) {
        results.push({ name, outcome: "failed", error: recipe.error });
        continue;
      }
      const info = await readInfo(film.dir, name);
      if (!options.force && info?.hash === recipe.hash) {
        results.push({ name, outcome: "ready", info });
        continue;
      }
      // By itself, Kairos doesn't try a recipe that already failed: Claude (or a change) asks again.
      if (options.auto && state.failed[name]?.hash === recipe.hash) continue;
      jobs.push({ name, hash: recipe.hash, recipe: recipe.recipe });
    }
    if (jobs.length === 0) return { blender: null, results };

    const building = this.#building.get(film.id) ?? new Set<string>();
    this.#building.set(film.id, building);
    for (const job of jobs) building.add(job.name);
    this.#options.onChange?.(film.id);
    await mkdir(join(film.dir, MODELS_DIR), { recursive: true });
    await mkdir(join(film.dir, ".kairos", "models"), { recursive: true });

    let version: string | null = null;
    try {
      const run = await this.#options.blender.run({
        tool: "build.py",
        data: {
          builds: jobs.map((job) => {
            const { glb, info, sheet } = modelFiles(film.dir, job.name);
            return {
              name: job.name,
              hash: job.hash,
              builder,
              recipe: job.recipe,
              glb,
              info,
              sheet,
            };
          }),
        },
        limitMs: Math.min(10 * 60_000, 90_000 + jobs.length * 45_000),
      });
      const answer = run.result as {
        blender?: string;
        builds?: { name: string; ok: boolean; error?: string; seconds?: number; info?: unknown }[];
      };
      version = answer.blender ?? null;
      await writeFileAtomic(join(film.dir, ".kairos", "models", "build.log"), run.log).catch(
        () => {},
      );
      const failed = { ...state.failed };
      for (const job of jobs) {
        const built = answer.builds?.find((entry) => entry.name === job.name);
        const info = built?.ok ? ModelInfoSchema.safeParse(built.info) : null;
        if (built?.ok && info?.success) {
          delete failed[job.name];
          results.push({
            name: job.name,
            outcome: "built",
            seconds: built.seconds,
            info: info.data,
          });
        } else {
          const error = built?.error ?? "Blender didn't say what happened to it.";
          failed[job.name] = { hash: job.hash, error, at: new Date().toISOString() };
          results.push({ name: job.name, outcome: "failed", error, seconds: built?.seconds });
        }
      }
      await writeFileAtomic(stateFile(film.dir), `${JSON.stringify({ failed }, null, 2)}\n`);
    } finally {
      for (const job of jobs) building.delete(job.name);
      this.#options.onChange?.(film.id);
    }
    // In the order asked.
    results.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
    return { blender: version, results };
  }

  /** A film's files changed: once it has been quiet for a moment, build its changed recipes. */
  changed(film: FilmRef): void {
    if (this.#closed) return;
    clearTimeout(this.#timers.get(film.id));
    const timer = setTimeout(() => {
      this.#timers.delete(film.id);
      void this.#autoBuild(film);
    }, this.#options.delayMs ?? 1500);
    timer.unref?.();
    this.#timers.set(film.id, timer);
  }

  async #autoBuild(film: FilmRef): Promise<void> {
    if ((await recipeNames(film.dir)).length === 0) return;
    const info = await this.#options.blender.info();
    if (!info?.ok) return;
    const list = await this.list(film);
    if (!list.some((model) => model.state === "new" || model.state === "outdated")) return;
    await this.build(film, { auto: true }).catch((error: Error) =>
      console.warn(`Building the models of ${film.id}: ${error.message}`),
    );
  }

  close(): void {
    this.#closed = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
  }
}
