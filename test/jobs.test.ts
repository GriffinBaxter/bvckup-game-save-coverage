import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRule, readJob, scanJobs } from "../src/bvckup/jobs.ts";

/**
 * A synthetic Bvckup job, written to a temp directory for the duration of the
 * run. It is not taken from, and does not describe, any real machine.
 */
const SETTINGS = [
  "conf._description                                  Example job",
  "conf.src                                           C:\\",
  "conf.dst                                           \\\\backup-server\\backup\\Example\\",
  "conf.disabled                                      0",
  "conf.filters.src.default                           1",
  "conf.filters.src.default.is_final                  0",
  "conf.filters.src.verbose.exclude_is_final          1",
  "conf.filters.src.verbose.include_is_final          0",
  "conf.filters.src.generic.exclude_is_final          0",
  "conf.filters.src.generic.include_is_final          0",
  "conf.filters.src.verbose.file                      - .\\Users\\player\\.gitconfig",
  "conf.filters.src.verbose.folder                    - .\\Program Files (x86)",
  "conf.filters.src.verbose.folder                    + .\\Program Files (x86)\\Steam\\userdata",
  "conf.filters.src.generic.rule                      -! attr (00000010, 00000010) match **\\node_modules",
  "conf.exclude_at_root                               $Recycle.bin",
  "conf.exclude_at_root                               System Volume Information",
].join("\n");

let engine = "";

before(() => {
  engine = mkdtempSync(join(tmpdir(), "savegap-engine-"));
  const jobDir = join(engine, "backup-0001");
  mkdirSync(jobDir);
  writeFileSync(join(jobDir, "settings.ini"), SETTINGS, "utf8");
});

after(() => {
  if (engine) rmSync(engine, { recursive: true, force: true });
});

test("parses action and flags from a rule", () => {
  assert.deepEqual(parseRule("- .\\Program Files", "folder"), {
    action: "exclude",
    final: false,
    conditional: false,
    pattern: ".\\Program Files",
    kind: "folder",
    raw: "- .\\Program Files",
  });

  const finalRule = parseRule("-! attr (00000010, 00000010) match **\\node_modules", "generic");
  assert.equal(finalRule?.final, true);
  assert.equal(finalRule?.kind, "generic");

  const conditional = parseRule("+? .\\Keep", "folder");
  assert.equal(conditional?.action, "include");
  assert.equal(conditional?.conditional, true);
});

test("rejects rules with no recognisable action", () => {
  assert.equal(parseRule("Program Files", "folder"), null);
});

test("parses the shorthand generic form used by older rules", () => {
  const rule = parseRule("0 00000010 00000000 ~*.log", "generic");
  assert.equal(rule?.action, "exclude");
  assert.equal(rule?.final, false);
  assert.equal(rule?.pattern, "attr (00000010, 00000000) match ~*.log");
});

test("reads a job with policy, root exclusions and rules", () => {
  const warnings: string[] = [];
  const job = readJob(join(engine, "backup-0001"), warnings);

  assert.equal(job.id, "backup-0001");
  assert.equal(job.name, "Example job");
  assert.equal(job.source, "C:\\");
  assert.equal(job.destination, "\\\\backup-server\\backup\\Example\\");
  assert.equal(job.disabled, false);
  assert.equal(job.policy.defaultInclude, true);
  assert.equal(job.policy.verboseExcludeFinal, true);
  assert.equal(job.policy.genericExcludeFinal, false);
  assert.deepEqual(job.excludeAtRoot, ["$Recycle.bin", "System Volume Information"]);
  assert.equal(job.rules.length, 4);
  assert.deepEqual(warnings, []);
});

test("locates the engine directory and lists jobs", () => {
  const scan = scanJobs({ configDir: engine });
  assert.equal(scan.configDir, engine);
  assert.equal(scan.jobs.length, 1);
  assert.equal(scan.jobs[0]?.id, "backup-0001");
});

test("reports no config instead of throwing", () => {
  const scan = scanJobs({ configDir: join(engine, "does-not-exist") });
  assert.equal(scan.configDir, null);
  assert.equal(scan.jobs.length, 0);
  assert.match(scan.warnings[0] ?? "", /No Bvckup 2 job configuration/);
});
