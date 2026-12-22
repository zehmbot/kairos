/**
 * A fake `blender` for tests: it answers `--version` like Blender 5.3.1 and, for a build job, writes each model's
 * files (a tiny .glb, the .info.json, a sheet) and the result, as blender/build.py does. A recipe whose description
 * is "fail" fails. `FAKE_BLENDER_LOG` (a file) gets one line per job.
 */
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

const PROGRAM = `
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("Blender 5.3.1 (hash fake)\\n");
  process.exit(0);
}
const job = JSON.parse(readFileSync(args[args.indexOf("--") + 1], "utf8"));
if (process.env.FAKE_BLENDER_LOG) appendFileSync(process.env.FAKE_BLENDER_LOG, JSON.stringify({ args, names: job.builds.map((b) => b.name) }) + "\\n");
const builds = job.builds.map((b) => {
  if (b.recipe.description === "fail") return { name: b.name, ok: false, error: "It broke.", seconds: 0.1 };
  const info = {
    kairos: "model-info/1", name: b.name, hash: b.hash, builder: b.builder, blender: "5.3.1",
    size: [1, 1, 1], bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, mount: b.recipe.mount ?? "floor",
    triangles: 12 * b.recipe.parts.length, materials: Object.keys(b.recipe.materials ?? {}), meshes: ["body"],
    groups: {}, boxes: [], seats: [], spots: {}, problems: [], warnings: [],
  };
  mkdirSync(dirname(b.glb), { recursive: true });
  writeFileSync(b.glb, "glTF");
  writeFileSync(b.info, JSON.stringify(info));
  if (b.sheet) { mkdirSync(dirname(b.sheet), { recursive: true }); writeFileSync(b.sheet, "PNG"); }
  return { name: b.name, ok: true, seconds: 0.1, info };
});
writeFileSync(job.result, JSON.stringify({ blender: "5.3.1", builds }));
`;

/** Writes the fake into `dir` and returns the program to run in place of `blender`. */
export async function installFakeBlender(dir: string): Promise<string> {
  const program = join(dir, "fake-blender.mjs");
  await writeFile(program, PROGRAM);
  if (process.platform === "win32") {
    const launcher = join(dir, "fake-blender.cmd");
    await writeFile(launcher, `@echo off\r\n"${process.execPath}" "${program}" %*\r\n`);
    return launcher;
  }
  const launcher = join(dir, "fake-blender");
  await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "${program}" "$@"\n`);
  await chmod(launcher, 0o755);
  return launcher;
}
