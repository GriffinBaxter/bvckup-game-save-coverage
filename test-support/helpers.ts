import type { BvckupJob, FilterPolicy, FilterRule } from "../src/types.ts";

export function policy(overrides: Partial<FilterPolicy> = {}): FilterPolicy {
  return {
    defaultInclude: true,
    defaultFinal: false,
    verboseExcludeFinal: false,
    verboseIncludeFinal: false,
    genericExcludeFinal: false,
    genericIncludeFinal: false,
    ...overrides,
  };
}

export function rule(partial: Partial<FilterRule> & Pick<FilterRule, "action" | "pattern">): FilterRule {
  return {
    final: false,
    conditional: false,
    kind: "folder",
    raw: `${partial.action === "include" ? "+" : "-"} ${partial.pattern}`,
    ...partial,
  };
}

export function job(overrides: Partial<BvckupJob> = {}): BvckupJob {
  return {
    id: "backup-0001",
    name: "Test job",
    source: "C:\\",
    destination: "\\\\backup-server\\backup",
    disabled: false,
    policy: policy(),
    excludeAtRoot: [],
    rules: [],
    settingsPath: "settings.ini",
    ...overrides,
  };
}

export const dirFacts = {
  isDirectory: (): boolean | null => true,
};

export const fileFacts = {
  isDirectory: (): boolean | null => false,
};
