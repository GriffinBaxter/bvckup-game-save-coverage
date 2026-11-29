import type { AuditResult } from "./types.ts";
import { audit } from "./coverage/audit.ts";
import { scanJobs } from "./bvckup/jobs.ts";
import { scanSaves } from "./ludusavi/cli.ts";
import { steamLibraryDrives } from "./steam/drives.ts";

export interface ScanOptions {
  configDir?: string | undefined;
  ludusaviBinary?: string | undefined;
  fixturePath?: string | undefined;
  onPhase?: ((phase: string) => void) | undefined;
  now?: Date | undefined;
}

export async function runScan(options: ScanOptions = {}): Promise<AuditResult> {
  const phase = options.onPhase ?? (() => {});

  phase("Reading Bvckup jobs");
  const jobScan = scanJobs({ configDir: options.configDir });

  phase("Asking Ludusavi for save paths");
  const saves = await scanSaves({
    binary: options.ludusaviBinary,
    fixturePath: options.fixturePath,
  });

  phase("Resolving coverage");
  const result = audit({
    jobs: jobScan.jobs,
    games: saves.games,
    configDir: jobScan.configDir,
    searchedConfigDirs: jobScan.searched,
    ludusavi: saves.command
      ? {
          command: saves.command,
          version: saves.version,
          gameCount: saves.games.length,
        }
      : null,
    expectedDrives: steamLibraryDrives(),
    warnings: [...jobScan.warnings, ...saves.warnings],
    now: options.now,
  });

  phase("Done");
  return result;
}
