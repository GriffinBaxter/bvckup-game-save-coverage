import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type {
  BvckupJob,
  FilterPolicy,
  FilterRule,
  JobScan,
  RuleKind,
} from "../types.ts";
import { envGet } from "../util/env.ts";
import { iniList, iniValue, parseIni } from "./ini.ts";

export interface LocateOptions {
  /** Explicit engine directory, from --config. */
  configDir?: string | undefined;
  env?: NodeJS.ProcessEnv;
}

const JOB_DIR = /^backup-\d+$/i;
const RULE = /^\s*([+-])([!?]?)\s+([\s\S]+?)\s*$/;
/**
 * Older or simplified generic rules are written without an action symbol or
 * the `match` keyword: `0 00000010 00000000 ~*.log`. The leading 0 or 1 is
 * the action (0 exclude, 1 include, per the generic rule grammar), then the
 * attribute mask and value, then the path pattern.
 */
const SHORTHAND_RULE = /^\s*([01])\s+([0-9a-fA-F]{8})\s+([0-9a-fA-F]{8})\s+(\S[\s\S]*)$/;

const RULE_KEYS: ReadonlyArray<readonly [string, RuleKind]> = [
  ["conf.filters.src.verbose.file", "file"],
  ["conf.filters.src.verbose.folder", "folder"],
  ["conf.filters.src.generic.rule", "generic"],
];

function looksLikeEngine(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).some(
      (entry) => entry.isDirectory() && JOB_DIR.test(entry.name),
    );
  } catch {
    return false;
  }
}

export function candidateConfigDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const roots: string[] = [];
  const add = (path: string | undefined): void => {
    if (path) roots.push(path);
  };

  const explicit = envGet(env, "BVCKUP_CONFIG");
  if (explicit) add(explicit);

  for (const name of ["LOCALAPPDATA", "APPDATA", "ProgramData"]) {
    const base = envGet(env, name);
    if (!base) continue;
    add(join(base, "Bvckup2", "engine"));
    add(join(base, "Bvckup2"));
  }

  for (const name of ["ProgramFiles", "ProgramFiles(x86)"]) {
    const base = envGet(env, name);
    if (!base) continue;
    add(join(base, "Bvckup 2", "engine"));
    add(join(base, "Bvckup 2"));
  }

  return [...new Set(roots)];
}

/** Finds the engine directory that holds the backup-NNNN job folders. */
export function locateEngine(options: LocateOptions = {}): {
  dir: string | null;
  searched: string[];
} {
  const searched = options.configDir
    ? [options.configDir]
    : candidateConfigDirs(options.env ?? process.env);

  for (const candidate of searched) {
    if (looksLikeEngine(candidate)) return { dir: candidate, searched };
  }
  for (const candidate of searched) {
    const nested = join(candidate, "engine");
    if (looksLikeEngine(nested)) return { dir: nested, searched };
  }
  return { dir: null, searched };
}

export function parseRule(raw: string, kind: RuleKind): FilterRule | null {
  const match = RULE.exec(raw);
  if (!match) {
    const short = SHORTHAND_RULE.exec(raw);
    if (short && kind === "generic") {
      return {
        action: short[1] === "1" ? "include" : "exclude",
        final: false,
        conditional: false,
        pattern: `attr (${short[2]}, ${short[3]}) match ${(short[4] ?? "").trim()}`,
        kind,
        raw,
      };
    }
    return null;
  }

  const flag = match[2] ?? "";
  return {
    action: match[1] === "+" ? "include" : "exclude",
    final: flag === "!",
    conditional: flag === "?",
    pattern: match[3] ?? "",
    kind,
    raw,
  };
}

function boolFlag(doc: ReturnType<typeof parseIni>, key: string, fallback: boolean): boolean {
  const value = iniValue(doc, key);
  if (value === "") return fallback;
  return value === "1";
}

export function readPolicy(doc: ReturnType<typeof parseIni>): FilterPolicy {
  return {
    defaultInclude: boolFlag(doc, "conf.filters.src.default", true),
    defaultFinal: boolFlag(doc, "conf.filters.src.default.is_final", false),
    verboseExcludeFinal: boolFlag(doc, "conf.filters.src.verbose.exclude_is_final", false),
    verboseIncludeFinal: boolFlag(doc, "conf.filters.src.verbose.include_is_final", false),
    genericExcludeFinal: boolFlag(doc, "conf.filters.src.generic.exclude_is_final", false),
    genericIncludeFinal: boolFlag(doc, "conf.filters.src.generic.include_is_final", false),
  };
}

export function readJob(jobDir: string, warnings: string[] = []): BvckupJob {
  const settingsPath = join(jobDir, "settings.ini");
  const doc = parseIni(readFileSync(settingsPath, "utf8"));
  const id = basename(jobDir);

  const rules: FilterRule[] = [];
  for (const [key, kind] of RULE_KEYS) {
    for (const raw of iniList(doc, key)) {
      const rule = parseRule(raw, kind);
      if (rule) rules.push(rule);
      else warnings.push(`${id}: could not parse ${key} rule "${raw}"`);
    }
  }

  const source = iniValue(doc, "conf.src");

  return {
    id,
    name: iniValue(doc, "conf._description", id) || id,
    source,
    destination: iniValue(doc, "conf.dst"),
    disabled: iniValue(doc, "conf.disabled", "0") === "1",
    policy: readPolicy(doc),
    excludeAtRoot: iniList(doc, "conf.exclude_at_root").filter(Boolean),
    rules,
    settingsPath,
  };
}

export function scanJobs(options: LocateOptions = {}): JobScan {
  const { dir, searched } = locateEngine(options);
  const warnings: string[] = [];

  if (!dir) {
    return {
      jobs: [],
      configDir: null,
      searched,
      warnings: ["No Bvckup 2 job configuration found."],
    };
  }

  const jobs: BvckupJob[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    return {
      jobs: [],
      configDir: dir,
      searched,
      warnings: [`Could not list ${dir}: ${(error as Error).message}`],
    };
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || !JOB_DIR.test(entry.name)) continue;
    const jobDir = join(dir, entry.name);
    if (!existsSync(join(jobDir, "settings.ini"))) continue;
    try {
      jobs.push(readJob(jobDir, warnings));
    } catch (error) {
      warnings.push(`Could not read ${entry.name}: ${(error as Error).message}`);
    }
  }

  jobs.sort((a, b) => a.id.localeCompare(b.id));
  return { jobs, configDir: dir, searched, warnings };
}
