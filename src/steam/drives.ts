import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { envGet } from "../util/env.ts";
import { driveOf } from "../util/paths.ts";

/**
 * Steam records every library folder, mounted or not, in
 * steamapps/libraryfolders.vdf. Reading it lets the report name a drive that
 * is offline instead of silently losing every game installed on it.
 */
export function steamLibraryDrives(env: NodeJS.ProcessEnv = process.env): string[] {
  const roots = new Set<string>();

  for (const name of ["ProgramFiles(x86)", "ProgramFiles"]) {
    const base = envGet(env, name);
    if (!base) continue;
    const steam = join(base, "Steam");
    if (existsSync(join(steam, "steamapps"))) roots.add(steam);
  }

  for (const root of [...roots]) {
    const vdf = join(root, "steamapps", "libraryfolders.vdf");
    if (!existsSync(vdf)) continue;
    let text: string;
    try {
      text = readFileSync(vdf, "utf8");
    } catch {
      continue;
    }
    for (const match of text.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/g)) {
      const raw = match[1];
      if (!raw) continue;
      roots.add(raw.replace(/\\\\/g, "\\"));
    }
  }

  const drives = new Set<string>();
  for (const root of roots) {
    const drive = driveOf(root);
    if (drive) drives.add(drive);
  }
  return [...drives].sort();
}
