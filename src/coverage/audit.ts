import { existsSync, statSync } from "node:fs";
import { win32 } from "node:path";
import type {
  AuditResult,
  BvckupJob,
  DriveReport,
  GameSaves,
  PathVerdict,
  Verdict,
} from "../types.ts";
import { canonicalPath, driveOf, isUncPath, normalizePath } from "../util/paths.ts";
import { evaluateJobPath } from "./filters.ts";

export interface AuditInput {
  jobs: BvckupJob[];
  games: GameSaves[];
  configDir: string | null;
  searchedConfigDirs: string[];
  ludusavi: { command: string; version: string | null; gameCount: number } | null;
  /** Drives that should exist, even when no save path or job mentions them. */
  expectedDrives?: string[];
  warnings?: string[];
  now?: Date;
  pathExists?: (path: string) => boolean;
  driveAvailable?: (drive: string) => boolean;
  pathIsDirectory?: (path: string) => boolean;
}

const RANK: Record<Verdict, number> = { missing: 0, uncertain: 1, covered: 2 };

function suggestedStep(judgement: {
  verdict: Verdict;
  reason: string;
  drive: string | null;
  coveredDrive: boolean;
  matchedRule: string | null;
}): string {
  if (judgement.verdict === "covered") return "";
  if (judgement.matchedRule) {
    return "Narrow or remove the excluding rule, or add an include rule for this folder.";
  }
  if (judgement.verdict === "uncertain") {
    return "Confirm this one by hand, the job's rules do not give a clear answer.";
  }
  if (judgement.drive && !judgement.coveredDrive) {
    return `No job covers ${judgement.drive}. Add a job for that drive, or move this folder somewhere already backed up.`;
  }
  return "No job source contains this folder. Add a job, or widen an existing source to a parent folder.";
}

function bestOf(
  path: string,
  job: BvckupJob,
): { verdict: Verdict; reason: string; matchedRule: string | null } {
  return evaluateJobPath(path, job);
}

function judgePath(
  game: string,
  path: string,
  jobs: BvckupJob[],
  coveredDrives: Set<string>,
): PathVerdict {
  const drive = driveOf(path);
  const candidates = jobs.filter((job) => job.source && containsPath(job.source, path));

  if (candidates.length === 0) {
    const coveredDrive = drive !== null && coveredDrives.has(drive);
    return {
      game,
      path,
      exists: true,
      verdict: "missing",
      reason: coveredDrive
        ? "No job source includes this folder."
        : `No backup job covers ${drive ?? "this location"}.`,
      jobId: null,
      jobName: null,
      matchedRule: null,
      suggestedStep: suggestedStep({
        verdict: "missing",
        reason: "",
        drive,
        coveredDrive,
        matchedRule: null,
      }),
      fileCount: 1,
    };
  }

  let best: PathVerdict | null = null;
  for (const job of candidates) {
    const evaluation = bestOf(path, job);
    const verdict: PathVerdict = {
      game,
      path,
      exists: true,
      verdict: evaluation.verdict,
      reason: evaluation.reason,
      jobId: job.id,
      jobName: job.name,
      matchedRule: evaluation.matchedRule,
      suggestedStep: suggestedStep({
        verdict: evaluation.verdict,
        reason: evaluation.reason,
        drive,
        coveredDrive: true,
        matchedRule: evaluation.matchedRule,
      }),
      fileCount: 1,
    };
    if (!best || RANK[verdict.verdict] > RANK[best.verdict]) best = verdict;
    if (best.verdict === "covered") break;
  }
  return best as PathVerdict;
}

function containsPath(source: string, path: string): boolean {
  const normalizedSource = source.replace(/\\+$/, "");
  const normalizedPath = path.replace(/\\+$/, "");
  const s = canonicalPath(normalizedSource);
  const p = canonicalPath(normalizedPath);
  if (!s || !p) return false;
  if (s === p) return true;
  return p.startsWith(s.endsWith("\\") ? s : `${s}\\`);
}

const ANCHOR_MARKERS: ReadonlyArray<{ marker: readonly string[]; extra: number }> = [
  { marker: ["steamapps", "common"], extra: 1 },
  { marker: ["steam", "userdata"], extra: 2 },
  { marker: ["appdata", "roaming"], extra: 1 },
  { marker: ["appdata", "local"], extra: 1 },
  { marker: ["appdata", "locallow"], extra: 1 },
  { marker: ["documents", "my games"], extra: 1 },
  { marker: ["saved games"], extra: 1 },
  { marker: ["documents"], extra: 1 },
];

/**
 * The folder a save file belongs to, as a person would name it: the game's
 * folder under a known library, AppData vendor folder, My Games entry and so
 * on. Falls back to the file's own directory.
 */
export function anchorOf(path: string, isDirectory: (value: string) => boolean): string {
  const normalized = normalizePath(path);
  if (isDirectory(normalized)) return normalized;

  const segments = normalized.split("\\").filter(Boolean);
  const lower = segments.map((segment) => segment.toLowerCase());

  for (const { marker, extra } of ANCHOR_MARKERS) {
    for (let index = 0; index + marker.length <= lower.length; index += 1) {
      const matched = marker.every((part, offset) => lower[index + offset] === part);
      if (!matched) continue;
      const end = Math.min(segments.length, index + marker.length + extra);
      return segments.slice(0, end).join("\\");
    }
  }

  return normalizePath(win32.dirname(normalized));
}

function commonAncestor(paths: string[]): string {
  if (paths.length === 0) return "";
  const first = normalizePath(paths[0] ?? "");
  let parts = first.split("\\").filter(Boolean);

  for (const path of paths.slice(1)) {
    const other = normalizePath(path).split("\\").filter(Boolean);
    let index = 0;
    while (
      index < parts.length &&
      index < other.length &&
      (parts[index] ?? "").toLowerCase() === (other[index] ?? "").toLowerCase()
    ) {
      index += 1;
    }
    parts = parts.slice(0, index);
  }

  const joined = parts.join("\\");
  return /^[A-Za-z]:$/.test(joined) ? `${joined}\\` : joined;
}

/**
 * Ludusavi lists individual save files. Verdicts stay per file so file-level
 * rules are honoured, then collapse into the save root each file belongs to.
 * Without this, a game with 30 save slots produces 30 rows.
 */
function groupIntoRoots(
  verdicts: PathVerdict[],
  isDirectory: (value: string) => boolean,
): PathVerdict[] {
  const groups = new Map<string, { anchor: string; dirs: string[]; items: PathVerdict[] }>();

  for (const verdict of verdicts) {
    const anchor = anchorOf(verdict.path, isDirectory);
    const key = canonicalPath(anchor);
    const existing = groups.get(key);
    const dir = isDirectory(verdict.path)
      ? normalizePath(verdict.path)
      : normalizePath(win32.dirname(verdict.path));

    if (existing) {
      existing.items.push(verdict);
      existing.dirs.push(dir);
    } else {
      groups.set(key, { anchor, dirs: [dir], items: [verdict] });
    }
  }

  const out: PathVerdict[] = [];
  for (const group of groups.values()) {
    const worst = group.items.reduce((best, current) =>
      RANK[current.verdict] < RANK[best.verdict] ? current : best,
    );
    out.push({
      ...worst,
      path: commonAncestor(group.dirs) || group.anchor,
      fileCount: group.items.length,
    });
  }

  return out.sort(
    (a, b) => RANK[a.verdict] - RANK[b.verdict] || a.path.localeCompare(b.path),
  );
}

export function audit(input: AuditInput): AuditResult {
  const pathExists = input.pathExists ?? ((path: string) => existsSync(path));
  const driveAvailable =
    input.driveAvailable ?? ((drive: string) => existsSync(`${drive}\\`));
  const pathIsDirectory =
    input.pathIsDirectory ??
    ((path: string) => {
      try {
        return statSync(path).isDirectory();
      } catch {
        return false;
      }
    });
  const warnings = [...(input.warnings ?? [])];

  for (const job of input.jobs) {
    if (job.disabled) warnings.push(`Job "${job.name}" is disabled and does not count as coverage.`);
    if (job.source && isUncPath(job.source)) {
      warnings.push(`Job "${job.name}" has a network source and is ignored for local save coverage.`);
    }
  }

  const localJobs = input.jobs.filter(
    (job) => !job.disabled && job.source.trim() !== "" && !isUncPath(job.source),
  );

  const coveredDrives = new Set<string>();
  for (const job of localJobs) {
    const drive = driveOf(job.source);
    if (drive) coveredDrives.add(drive);
  }

  const drives = new Map<string, DriveReport>();
  const ensureDrive = (drive: string): DriveReport => {
    const existing = drives.get(drive);
    if (existing) return existing;
    const report: DriveReport = {
      drive,
      available: driveAvailable(drive),
      jobNames: localJobs
        .filter((job) => driveOf(job.source) === drive)
        .map((job) => job.name),
      pathCount: 0,
      missingCount: 0,
      uncertainCount: 0,
    };
    drives.set(drive, report);
    return report;
  };

  for (const drive of input.expectedDrives ?? []) ensureDrive(drive);

  const games: Array<{ name: string; paths: PathVerdict[] }> = [];
  const registryOnly: Array<{ game: string; keys: string[] }> = [];
  const skippedDrives = new Set<string>();
  let covered = 0;
  let uncertain = 0;
  let missing = 0;
  let pathCount = 0;

  for (const game of input.games) {
    const fileVerdicts: PathVerdict[] = [];
    const seen = new Set<string>();

    for (const file of game.files) {
      const key = canonicalPath(file);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      const drive = driveOf(file);
      if (drive && !driveAvailable(drive)) {
        skippedDrives.add(drive);
        continue;
      }
      if (!pathExists(file)) continue;

      fileVerdicts.push(judgePath(game.name, file, localJobs, coveredDrives));
    }

    const verdicts = groupIntoRoots(fileVerdicts, pathIsDirectory);

    if (verdicts.length > 0) {
      games.push({ name: game.name, paths: verdicts });
      for (const verdict of verdicts) {
        const driveReport = ensureDrive(driveOf(verdict.path) ?? "relative");
        driveReport.pathCount += 1;
        if (verdict.verdict === "missing") driveReport.missingCount += 1;
        if (verdict.verdict === "uncertain") driveReport.uncertainCount += 1;

        pathCount += 1;
        if (verdict.verdict === "covered") covered += 1;
        else if (verdict.verdict === "uncertain") uncertain += 1;
        else missing += 1;
      }
    } else if (game.registry.length > 0) {
      registryOnly.push({ game: game.name, keys: game.registry });
    }
  }

  games.sort((a, b) => {
    const aMissing = a.paths.filter((p) => p.verdict === "missing").length;
    const bMissing = b.paths.filter((p) => p.verdict === "missing").length;
    if (aMissing !== bMissing) return bMissing - aMissing;
    const aUncertain = a.paths.filter((p) => p.verdict === "uncertain").length;
    const bUncertain = b.paths.filter((p) => p.verdict === "uncertain").length;
    if (aUncertain !== bUncertain) return bUncertain - aUncertain;
    return a.name.localeCompare(b.name);
  });

  const driveReports = [...drives.values()].sort((a, b) => a.drive.localeCompare(b.drive));
  for (const report of driveReports) {
    if (!report.available) skippedDrives.add(report.drive);
  }
  for (const drive of skippedDrives) {
    ensureDrive(drive);
  }

  return {
    generatedAt: (input.now ?? new Date()).toISOString(),
    configDir: input.configDir,
    searchedConfigDirs: input.searchedConfigDirs,
    jobs: input.jobs.map((job) => ({
      id: job.id,
      name: job.name,
      source: job.source,
      destination: job.destination,
      disabled: job.disabled,
    })),
    ludusavi: input.ludusavi,
    drives: [...drives.values()].sort((a, b) => a.drive.localeCompare(b.drive)),
    games,
    registryOnly: registryOnly.sort((a, b) => a.game.localeCompare(b.game)),
    skippedDrives: [...skippedDrives].sort(),
    warnings,
    counts: { games: games.length, paths: pathCount, covered, uncertain, missing },
  };
}
