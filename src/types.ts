export type Verdict = "covered" | "uncertain" | "missing";

export type RuleKind = "file" | "folder" | "generic";

export interface FilterRule {
  action: "include" | "exclude";
  /** The ! flag: a matching entry cannot be re-included by a later rule. */
  final: boolean;
  /** The ? flag: rule is conditional, so its effect is not certain. */
  conditional: boolean;
  /** Pattern text with the action and flag prefixes removed. */
  pattern: string;
  kind: RuleKind;
  raw: string;
}

/** Class-level finality and default action, from conf.filters.src.*. */
export interface FilterPolicy {
  defaultInclude: boolean;
  defaultFinal: boolean;
  verboseExcludeFinal: boolean;
  verboseIncludeFinal: boolean;
  genericExcludeFinal: boolean;
  genericIncludeFinal: boolean;
}

export interface BvckupJob {
  id: string;
  name: string;
  source: string;
  destination: string;
  disabled: boolean;
  policy: FilterPolicy;
  /** Top-level names hidden when the source is a volume root. */
  excludeAtRoot: string[];
  rules: FilterRule[];
  settingsPath: string;
}

export interface JobScan {
  jobs: BvckupJob[];
  configDir: string | null;
  searched: string[];
  warnings: string[];
}

export interface GameSaves {
  name: string;
  files: string[];
  registry: string[];
}

export interface LudusaviScan {
  command: string;
  version: string | null;
  games: GameSaves[];
  /** Unparsed JSON, kept so a shape change is debuggable. */
  raw: unknown;
  warnings: string[];
}

export interface PathVerdict {
  game: string;
  path: string;
  exists: boolean;
  verdict: Verdict;
  reason: string;
  jobId: string | null;
  jobName: string | null;
  matchedRule: string | null;
  suggestedStep: string;
  /** How many save files Ludusavi listed inside this folder. */
  fileCount: number;
}

export interface DriveReport {
  drive: string;
  available: boolean;
  /** Jobs whose source is this drive, or a folder on it. */
  jobNames: string[];
  pathCount: number;
  missingCount: number;
  uncertainCount: number;
}

export interface AuditResult {
  generatedAt: string;
  configDir: string | null;
  searchedConfigDirs: string[];
  jobs: Array<Pick<BvckupJob, "id" | "name" | "source" | "destination" | "disabled">>;
  ludusavi: { command: string; version: string | null; gameCount: number } | null;
  drives: DriveReport[];
  games: Array<{ name: string; paths: PathVerdict[] }>;
  registryOnly: Array<{ game: string; keys: string[] }>;
  skippedDrives: string[];
  warnings: string[];
  counts: {
    games: number;
    paths: number;
    covered: number;
    uncertain: number;
    missing: number;
  };
}
