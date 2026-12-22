import { describe, expect, it } from "vitest";
import {
  blenderCandidates,
  findBlender,
  parseBlenderVersion,
  parseSteamLibraries,
  versionAtLeast,
} from "./blender.ts";

const VDF = `"libraryfolders"
{
	"0"
	{
		"path"		"C:\\\\Program Files (x86)\\\\Steam"
		"label"		""
	}
	"1"
	{
		"path"		"D:\\\\SteamLibrary"
	}
}`;

describe("finding Blender", () => {
  it("reads Blender's version and checks it is new enough", () => {
    expect(parseBlenderVersion("Blender 5.3.1 (hash 6dba84d904e6 built 2026-12-08)\n")).toBe(
      "5.3.1",
    );
    expect(parseBlenderVersion("Blender 4.5\n")).toBe("4.5");
    expect(parseBlenderVersion("command not found")).toBeNull();
    expect(versionAtLeast("5.3.1")).toBe(true);
    expect(versionAtLeast("5.2")).toBe(true);
    expect(versionAtLeast("5.1.9")).toBe(false);
    expect(versionAtLeast("4.5.11")).toBe(false);
    expect(versionAtLeast("6.0")).toBe(true);
  });

  it("reads Steam's library folders", () => {
    expect(parseSteamLibraries(VDF)).toEqual([
      "C:\\Program Files (x86)\\Steam",
      "D:\\SteamLibrary",
    ]);
  });

  it("looks on the PATH, in the installs (newest first) and in every Steam library", () => {
    const env = {
      PATH: "C:\\Tools;C:\\Windows",
      PROGRAMFILES: "C:\\Program Files",
      "PROGRAMFILES(X86)": "C:\\Program Files (x86)",
    };
    const candidates = blenderCandidates({
      platform: "win32",
      env,
      home: "C:\\Users\\you",
      list: (dir) =>
        dir === "C:\\Program Files\\Blender Foundation"
          ? ["Blender 5.2", "Blender 5.3", "readme.txt"]
          : [],
      read: (file) =>
        file === "C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf" ? VDF : null,
    });
    expect(candidates.slice(0, 4)).toEqual([
      "C:\\Tools\\blender.exe",
      "C:\\Windows\\blender.exe",
      "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe",
      "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe",
    ]);
    expect(candidates).toContain(
      "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Blender\\blender.exe",
    );
    expect(candidates).toContain("D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe");
    // A Steam copy is found when nothing else is installed.
    expect(
      findBlender({
        platform: "win32",
        env,
        home: "C:\\Users\\you",
        list: () => [],
        read: (file) =>
          file.endsWith("libraryfolders.vdf") && file.includes("(x86)") ? VDF : null,
        exists: (path) => path === "D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe",
      }),
    ).toBe("D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe");
  });

  it("knows the macOS and Linux places, and KAIROS_BLENDER wins", () => {
    const mac = blenderCandidates({
      platform: "darwin",
      env: {},
      home: "/Users/you",
      list: () => [],
      read: () => null,
    });
    expect(mac).toContain("/Applications/Blender.app/Contents/MacOS/Blender");
    expect(mac).toContain(
      "/Users/you/Library/Application Support/Steam/steamapps/common/Blender/Blender.app/Contents/MacOS/Blender",
    );
    const linux = blenderCandidates({
      platform: "linux",
      env: { PATH: "/usr/bin" },
      home: "/home/you",
      list: () => [],
      read: () => null,
    });
    expect(linux).toContain("/snap/bin/blender");
    expect(linux).toContain("/var/lib/flatpak/exports/bin/org.blender.Blender");
    expect(linux).toContain("/home/you/.steam/steam/steamapps/common/Blender/blender");
    expect(
      blenderCandidates({ platform: "linux", env: { KAIROS_BLENDER: "/opt/b/blender" } }),
    ).toEqual(["/opt/b/blender"]);
  });
});
