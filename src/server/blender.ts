/**
 * Blender on this computer: finding it (the PATH, the usual installs, Steam), checking its version, and running
 * Kairos' own Python tools in it (`blender/`), one job at a time.
 *
 * Only Kairos' tools ever run: a job is data (recipes, checked by the hub) passed in a temp JSON file, and Blender
 * starts clean every time (`--factory-startup`: no add-ons or preferences; `--disable-autoexec`: no scripts saved in
 * .blend files).
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { type BlenderInfo, MIN_BLENDER } from "../shared/model.ts";
import { cmdQuote } from "./claude-cli.ts";
import { endProcessTree } from "./claude-run.ts";

/** Kairos' Blender tools (Python). */
export const BLENDER_TOOLS_DIR = fileURLToPath(new URL("../../blender/", import.meta.url));

const pathOf = (platform: NodeJS.Platform) => (platform === "win32" ? win32 : posix);

/** How to start `program`: a .cmd or .bat (a wrapper someone points KAIROS_BLENDER to) goes through cmd.exe. */
function launch(
  program: string,
  args: string[],
): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(program)) {
    return {
      file: "cmd.exe",
      args: ["/d", "/s", "/c", `"${[program, ...args].map(cmdQuote).join(" ")}"`],
      verbatim: true,
    };
  }
  return { file: program, args, verbatim: false };
}

/** "Blender 5.3.1 (hash ...)" -> "5.3.1". */
export function parseBlenderVersion(output: string): string | null {
  return /Blender\s+(\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1] ?? null;
}

/** Is `version` (like "5.3.1") at least `min` ([5, 2])? */
export function versionAtLeast(version: string, min: readonly number[] = MIN_BLENDER): boolean {
  const parts = version.split(".").map(Number);
  for (let i = 0; i < min.length; i++) {
    const have = parts[i] ?? 0;
    if (have !== min[i]) return have > (min[i] ?? 0);
  }
  return true;
}

/** The library folders listed in Steam's libraryfolders.vdf ("path" "D:\\SteamLibrary"). */
export function parseSteamLibraries(vdf: string): string[] {
  return [...vdf.matchAll(/"path"\s+"([^"]+)"/g)].map((match) =>
    (match[1] ?? "").replace(/\\\\/g, "\\"),
  );
}

export interface FindOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  exists?: (path: string) => boolean;
  /** A folder's entries (for "Blender Foundation\Blender 5.3"), [] when it isn't there. */
  list?: (dir: string) => string[];
  /** A text file's content, null when it isn't there. */
  read?: (file: string) => string | null;
}

function defaults(options: FindOptions) {
  return {
    platform: options.platform ?? process.platform,
    env: options.env ?? process.env,
    home: options.home ?? homedir(),
    exists: options.exists ?? existsSync,
    list:
      options.list ??
      ((dir: string) => {
        try {
          return readdirSync(dir);
        } catch {
          return [];
        }
      }),
    read:
      options.read ??
      ((file: string) => {
        try {
          return readFileSync(file, "utf8");
        } catch {
          return null;
        }
      }),
  };
}

/** Steam's own folders, where it keeps libraryfolders.vdf and its first library. */
function steamRoots(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  const { join } = pathOf(platform);
  if (platform === "win32") {
    return [env["PROGRAMFILES(X86)"], env.PROGRAMFILES]
      .filter((root): root is string => Boolean(root))
      .map((root) => join(root, "Steam"));
  }
  if (platform === "darwin") return [join(home, "Library", "Application Support", "Steam")];
  return [
    join(home, ".steam", "steam"),
    join(home, ".local", "share", "Steam"),
    join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
  ];
}

/** Every place Blender may be, in the order Kairos prefers: your choice, the PATH, the installs, Steam. */
export function blenderCandidates(options: FindOptions = {}): string[] {
  const { platform, env, home, list, read } = defaults(options);
  const { join } = pathOf(platform);
  const out: string[] = [];
  if (env.KAIROS_BLENDER) return [env.KAIROS_BLENDER];

  const exe = platform === "win32" ? "blender.exe" : "blender";
  const dirs = (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":").filter(Boolean);
  out.push(...dirs.map((dir) => join(dir, exe)));

  // Newest first: "Blender 5.3" before "Blender 5.2".
  const newestFirst = (names: string[]) =>
    names
      .filter((name) => /^blender\s*\d/i.test(name))
      .sort((a, b) => {
        const va = (/(\d+(?:\.\d+)*)/.exec(a)?.[1] ?? "0").split(".").map(Number);
        const vb = (/(\d+(?:\.\d+)*)/.exec(b)?.[1] ?? "0").split(".").map(Number);
        for (let i = 0; i < Math.max(va.length, vb.length); i++) {
          if ((va[i] ?? 0) !== (vb[i] ?? 0)) return (vb[i] ?? 0) - (va[i] ?? 0);
        }
        return 0;
      });

  let steamApp: string;
  if (platform === "win32") {
    for (const root of [env.PROGRAMFILES, env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs")]) {
      if (!root) continue;
      const foundation = join(root, "Blender Foundation");
      for (const name of newestFirst(list(foundation))) out.push(join(foundation, name, exe));
    }
    steamApp = join("steamapps", "common", "Blender", exe);
  } else if (platform === "darwin") {
    out.push(
      "/Applications/Blender.app/Contents/MacOS/Blender",
      join(home, "Applications", "Blender.app", "Contents", "MacOS", "Blender"),
    );
    steamApp = join(
      "steamapps",
      "common",
      "Blender",
      "Blender.app",
      "Contents",
      "MacOS",
      "Blender",
    );
  } else {
    out.push(
      "/snap/bin/blender",
      "/var/lib/flatpak/exports/bin/org.blender.Blender",
      join(home, ".local", "share", "flatpak", "exports", "bin", "org.blender.Blender"),
      "/usr/bin/blender",
      "/usr/local/bin/blender",
    );
    for (const name of newestFirst(list("/opt"))) out.push(join("/opt", name, "blender"));
    steamApp = join("steamapps", "common", "Blender", "blender");
  }

  // Steam: its own library first, then the others its libraryfolders.vdf lists.
  const libraries = new Set<string>();
  for (const root of steamRoots(platform, env, home)) {
    libraries.add(root);
    for (const file of [
      join(root, "steamapps", "libraryfolders.vdf"),
      join(root, "config", "libraryfolders.vdf"),
    ]) {
      const text = read(file);
      if (text) for (const library of parseSteamLibraries(text)) libraries.add(library);
    }
  }
  for (const library of libraries) out.push(join(library, steamApp));
  return [...new Set(out)];
}

/** The first Blender program that exists, or null. */
export function findBlender(options: FindOptions = {}): string | null {
  const { exists } = defaults(options);
  return (
    blenderCandidates(options).find((path) => {
      if (!exists(path)) return false;
      try {
        return options.exists ? true : statSync(path).isFile();
      } catch {
        return false;
      }
    }) ?? null
  );
}

/** Asks Blender its version (a second or two). Null when it doesn't answer like Blender. */
export function probeBlender(path: string | null): Promise<BlenderInfo | null> {
  if (!path) return Promise.resolve(null);
  return new Promise((resolve) => {
    const start = launch(path, ["--factory-startup", "--background", "--version"]);
    execFile(
      start.file,
      start.args,
      {
        timeout: 60_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        windowsVerbatimArguments: start.verbatim,
      },
      (error, stdout) => {
        const version = parseBlenderVersion(String(stdout ?? ""));
        if (!version) {
          if (error) console.warn(`Blender at ${path} didn't answer: ${error.message}`);
          resolve(null);
          return;
        }
        resolve({ path, version, ok: versionAtLeast(version) });
      },
    );
  });
}

/** A fingerprint of Kairos' Blender tools: when they change, every model is built again. */
export function builderHash(dir = BLENDER_TOOLS_DIR): string {
  const hash = createHash("sha256");
  const walk = (folder: string, prefix: string) => {
    for (const name of readdirSync(folder).sort()) {
      if (name.startsWith(".") || name === "__pycache__") continue;
      const full = posix.join(folder.replaceAll("\\", "/"), name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else if (name.endsWith(".py")) {
        hash.update(`${prefix}${name}\n`);
        hash.update(readFileSync(full));
      }
    }
  };
  walk(dir, "");
  return hash.digest("hex").slice(0, 16);
}

export class BlenderMissing extends Error {
  constructor(info: BlenderInfo | null) {
    super(
      info
        ? `Blender ${info.version} is too old: Kairos needs Blender ${MIN_BLENDER.join(".")} or newer. Update it, then use Check again on the Films page.`
        : "Blender isn't installed (or Kairos can't find it). Install Blender 5.2 or newer, then use Check again on the Films page.",
    );
    this.name = "BlenderMissing";
  }
}

export interface BlenderJob {
  /** The tool in `blender/`, like "build.py". */
  tool: string;
  /** The job's data: the tool reads it from a temp file. `result` is added: where the tool writes its answer. */
  data: Record<string, unknown>;
  limitMs: number;
  signal?: AbortSignal;
}

export interface BlenderRun {
  result: unknown;
  /** The end of what Blender printed (for logs). */
  log: string;
}

/**
 * Runs Kairos' Blender tools, one job at a time for the whole hub: Blender uses every core and much of the graphics
 * card, so two at once would only be slower.
 */
export class Blender {
  #info: () => Promise<BlenderInfo | null>;
  #toolsDir: string;
  #queue: Promise<unknown> = Promise.resolve();
  #running = new Set<ChildProcess>();

  constructor(options: { info: () => Promise<BlenderInfo | null>; toolsDir?: string }) {
    this.#info = options.info;
    this.#toolsDir = options.toolsDir ?? BLENDER_TOOLS_DIR;
  }

  info(): Promise<BlenderInfo | null> {
    return this.#info();
  }

  run(job: BlenderJob): Promise<BlenderRun> {
    const next = this.#queue.then(
      () => this.#run(job),
      () => this.#run(job),
    );
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #run(job: BlenderJob): Promise<BlenderRun> {
    job.signal?.throwIfAborted();
    const info = await this.#info();
    if (!info?.ok) throw new BlenderMissing(info);
    const stamp = `${process.pid}-${randomBytes(4).toString("hex")}`;
    const jobFile = posix.join(tmpdir().replaceAll("\\", "/"), `kairos-blender-${stamp}.json`);
    const resultFile = posix.join(
      tmpdir().replaceAll("\\", "/"),
      `kairos-blender-${stamp}.out.json`,
    );
    await writeFile(jobFile, JSON.stringify({ ...job.data, result: resultFile }));
    let log = "";
    try {
      const start = launch(info.path, [
        "--factory-startup",
        "--disable-autoexec",
        "-noaudio",
        "--background",
        "--python-exit-code",
        "1",
        "--python",
        posix.join(this.#toolsDir.replaceAll("\\", "/"), job.tool),
        "--",
        jobFile,
      ]);
      const child = spawn(start.file, start.args, {
        windowsHide: true,
        windowsVerbatimArguments: start.verbatim,
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.#running.add(child);
      const keep = (chunk: Buffer) => {
        log = (log + chunk.toString()).slice(-8000);
      };
      child.stdout?.on("data", keep);
      child.stderr?.on("data", keep);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        endProcessTree(child);
      }, job.limitMs);
      const abort = () => endProcessTree(child);
      job.signal?.addEventListener("abort", abort, { once: true });
      const code = await new Promise<number | null>((resolve) => {
        child.on("error", (error) => {
          log += error.message;
          resolve(null);
        });
        child.on("close", (exit) => resolve(exit));
      });
      clearTimeout(timer);
      job.signal?.removeEventListener("abort", abort);
      this.#running.delete(child);
      job.signal?.throwIfAborted();
      if (timedOut)
        throw new Error(
          `Blender took longer than ${Math.round(job.limitMs / 1000)} s and was stopped.`,
        );
      const text = await readFile(resultFile, "utf8").catch(() => null);
      if (code !== 0 || text === null) {
        const last = log.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" ").slice(0, 400);
        throw new Error(`Blender stopped with an error${last ? `: ${last}` : "."}`);
      }
      return { result: JSON.parse(text), log };
    } finally {
      await rm(jobFile, { force: true });
      await rm(resultFile, { force: true });
    }
  }

  /** Ends any Blender still running (the hub is closing). */
  close(): void {
    for (const child of this.#running) endProcessTree(child);
    this.#running.clear();
  }
}
