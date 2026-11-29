import { statSync } from "node:fs";
import type { BvckupJob, FilterPolicy, FilterRule, Verdict } from "../types.ts";
import { ancestorPaths, canonicalPath, driveOf, isUnder, normalizePath } from "../util/paths.ts";

/**
 * Read-only reimplementation of Bvckup 2 source filter evaluation.
 *
 * Documented behaviour this follows:
 *  - A rule's action decides that item, and items with no matching rule
 *    inherit their parent folder's decision.
 *  - A folder exclude therefore covers its contents by inheritance, and a
 *    later folder include can re-include a folder inside it.
 *  - A final rule (`!`, or a class-level `*_is_final` setting) decides the
 *    whole subtree and stops evaluation, so later rules cannot override it.
 *  - Verbose rules are checked first. Generic rules only run when no verbose
 *    rule matched. Generic rules are first-match-wins in file order.
 *  - Patterns are DOS-style: `?` one character, `*` within one segment, `**`
 *    across segments. `.\x` is source-relative, `\x` is rooted at the source
 *    drive, `C:\x` is absolute, and anything else is a right-aligned match
 *    against whole trailing segments. Matching is case-insensitive.
 *  - `conf.exclude_at_root` hides top-level names when the source is a volume
 *    root.
 *
 * Not verifiable here, and reported as uncertain rather than guessed:
 *  - `attr (mask, value)` beyond the directory bit, plus `size`, `ctime` and
 *    `mtime` predicates. Node does not expose Windows attributes.
 *  - Whether a numeric `conf.filters.src.default` of 1 means include. It is
 *    inferred from the UI wording.
 */

export interface PathFacts {
  isDirectory(path: string): boolean | null;
}

export const fsPathFacts: PathFacts = {
  isDirectory(path: string): boolean | null {
    try {
      return statSync(path).isDirectory();
    } catch {
      return null;
    }
  },
};

export interface JobEvaluation {
  verdict: Verdict;
  reason: string;
  matchedRule: string | null;
}

const regexCache = new Map<string, RegExp>();

function escapeRegex(input: string): string {
  return input.replace(/[\\^$.*+?()[\]{}|]/g, (ch) => `\\${ch}`);
}

function globToRegex(pattern: string): string {
  let out = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern.charAt(i);
    if (ch === "*") {
      if (pattern.charAt(i + 1) === "*") {
        out += ".*";
        i += 1;
      } else {
        out += "[^\\\\]*";
      }
    } else if (ch === "?") {
      out += "[^\\\\]";
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

/** Compiles a Bvckup path pattern for a given job source. */
export function compilePattern(pattern: string, job: BvckupJob): RegExp | null {
  const key = `${job.id}\u0000${pattern}`;
  const cached = regexCache.get(key);
  if (cached) return cached;

  let text = pattern.trim().replace(/\//g, "\\");
  if (!text) return null;

  const source = normalizePath(job.source).replace(/\\+$/, "");
  const drive = driveOf(job.source);

  let anchored = true;
  if (text.startsWith(".\\")) {
    text = `${source}\\${text.slice(2)}`;
  } else if (text.startsWith("\\\\")) {
    // UNC pattern, used as written.
  } else if (text.startsWith("\\")) {
    if (!drive) return null;
    text = `${drive}\\${text.slice(1)}`;
  } else if (/^[a-zA-Z]:/.test(text)) {
    // Full path as written.
  } else {
    anchored = false;
  }

  const body = globToRegex(text.replace(/\\+$/, ""));
  const regex = anchored ? new RegExp(`^${body}$`, "i") : new RegExp(`(^|\\\\)${body}$`, "i");

  regexCache.set(key, regex);
  return regex;
}

/** Path portion of a generic rule, e.g. `attr (...) match **\node_modules`. */
export function genericRulePattern(rule: FilterRule): string | null {
  const match = /\bmatch\s+([\s\S]+)$/i.exec(rule.pattern);
  return match && match[1] ? match[1].trim() : null;
}

type PredicateResult = "applies" | "does-not-apply" | "unknown";

function attributePredicate(rule: FilterRule, isDirectory: boolean | null): PredicateResult {
  const match = /attr\s*\(\s*([0-9a-fA-F]+)\s*,\s*([0-9a-fA-F]+)\s*\)/i.exec(rule.pattern);
  if (!match) return "unknown";
  if (isDirectory === null) return "unknown";

  const mask = Number.parseInt(match[1] ?? "", 16);
  const value = Number.parseInt(match[2] ?? "", 16);
  if (!Number.isFinite(mask) || !Number.isFinite(value)) return "unknown";

  const DIRECTORY = 0x10;
  if ((mask & DIRECTORY) !== 0) {
    const wantsDirectory = (value & DIRECTORY) !== 0;
    if (wantsDirectory !== isDirectory) return "does-not-apply";
  }

  if ((mask & ~DIRECTORY) !== 0) return "unknown";
  return "applies";
}

function hasUnsatisfiedPredicates(rule: FilterRule): boolean {
  return /\b(size|ctime|mtime)\s*\(/i.test(rule.pattern);
}

function effectiveFinal(rule: FilterRule, policy: FilterPolicy): boolean {
  if (rule.final) return true;
  if (rule.kind === "generic") {
    return rule.action === "include" ? policy.genericIncludeFinal : policy.genericExcludeFinal;
  }
  return rule.action === "include" ? policy.verboseIncludeFinal : policy.verboseExcludeFinal;
}

/** Verbose rules are exact matches on the item itself, so evaluate per entry. */
function verboseMatch(
  entry: string,
  isTarget: boolean,
  targetIsDirectory: boolean | null,
  job: BvckupJob,
): FilterRule | null {
  let winner: FilterRule | null = null;
  for (const rule of job.rules) {
    if (rule.kind === "generic") continue;
    if (rule.kind === "file" && !isTarget) continue;
    if (rule.kind === "folder" && isTarget && targetIsDirectory === false) continue;

    const regex = compilePattern(rule.pattern, job);
    if (regex && regex.test(entry)) winner = rule;
  }
  return winner;
}

function genericMatch(
  chain: string[],
  job: BvckupJob,
  facts: PathFacts,
): JobEvaluation | null {
  for (const rule of job.rules) {
    if (rule.kind !== "generic") continue;
    const pattern = genericRulePattern(rule);
    if (!pattern) continue;
    const regex = compilePattern(pattern, job);
    if (!regex) continue;

    for (let depth = chain.length - 1; depth >= 0; depth -= 1) {
      const entry = chain[depth];
      if (entry === undefined || !regex.test(entry)) continue;

      const predicate = attributePredicate(rule, facts.isDirectory(entry));
      if (predicate === "does-not-apply") continue;

      if (predicate === "unknown" || hasUnsatisfiedPredicates(rule)) {
        return {
          verdict: "uncertain",
          reason: `A generic rule with conditions this tool cannot check may apply: "${rule.raw}".`,
          matchedRule: rule.raw,
        };
      }

      return {
        verdict: rule.conditional ? "uncertain" : rule.action === "include" ? "covered" : "missing",
        reason: `Matched the generic rule "${rule.raw}".`,
        matchedRule: rule.raw,
      };
    }
  }
  return null;
}

export function evaluateJobPath(
  path: string,
  job: BvckupJob,
  facts: PathFacts = fsPathFacts,
): JobEvaluation {
  if (!job.source || !isUnder(path, job.source)) {
    return { verdict: "missing", reason: "Path is outside this job's source.", matchedRule: null };
  }

  const target = normalizePath(path);
  const targetIsDirectory = facts.isDirectory(target);
  const chain = ancestorPaths(target).filter((entry) => isUnder(entry, job.source));

  let decision: "include" | "exclude" = job.policy.defaultInclude ? "include" : "exclude";
  let decidedBy: FilterRule | null = null;
  let verboseMatched = false;

  const isVolumeRoot = /^[a-zA-Z]:\\?$/.test(normalizePath(job.source));
  const rootExclusions = new Set(job.excludeAtRoot.map((name) => name.toLowerCase()));

  for (let depth = 0; depth < chain.length; depth += 1) {
    const entry = chain[depth];
    if (entry === undefined) continue;
    const isTarget = canonicalPath(entry) === canonicalPath(target);

    if (isVolumeRoot && depth === 1) {
      const name = (entry.split("\\").filter(Boolean).at(-1) ?? "").toLowerCase();
      if (rootExclusions.has(name)) {
        return {
          verdict: "missing",
          reason: `Excluded at the volume root by conf.exclude_at_root ("${name}").`,
          matchedRule: `exclude_at_root: ${name}`,
        };
      }
    }

    const rule = verboseMatch(entry, isTarget, targetIsDirectory, job);
    if (!rule) continue;

    verboseMatched = true;
    decision = rule.action;
    decidedBy = rule;

    if (effectiveFinal(rule, job.policy)) {
      break;
    }
  }

  if (verboseMatched) {
    if (decision === "include") {
      return {
        verdict: decidedBy?.conditional ? "uncertain" : "covered",
        reason: decidedBy ? `Included by the rule "${decidedBy.raw}".` : "Included.",
        matchedRule: decidedBy?.raw ?? null,
      };
    }
    return {
      verdict: decidedBy?.conditional ? "uncertain" : "missing",
      reason: decidedBy ? `Excluded by the rule "${decidedBy.raw}".` : "Excluded.",
      matchedRule: decidedBy?.raw ?? null,
    };
  }

  const generic = genericMatch(chain, job, facts);
  if (generic) return generic;

  if (job.policy.defaultInclude) {
    return {
      verdict: "covered",
      reason: "Inside the job source with no excluding rule.",
      matchedRule: null,
    };
  }
  return {
    verdict: "missing",
    reason: "This job excludes by default and no rule includes the path.",
    matchedRule: null,
  };
}
