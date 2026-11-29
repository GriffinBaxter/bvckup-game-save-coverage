import test from "node:test";
import assert from "node:assert/strict";
import {
  compilePattern,
  evaluateJobPath,
  genericRulePattern,
} from "../src/coverage/filters.ts";
import { dirFacts, fileFacts, job, policy, rule } from "../test-support/helpers.ts";

test("source-relative patterns are anchored to the job source", () => {
  const target = job({ source: "C:\\" });
  const regex = compilePattern(".\\Program Files", target);
  assert.equal(regex?.test("C:\\Program Files"), true);
  assert.equal(regex?.test("C:\\Program Files (x86)"), false);
});

test("a single star stays inside one segment and a double star crosses", () => {
  const target = job({ source: "C:\\" });
  const single = compilePattern(".\\Saves\\*", target);
  assert.equal(single?.test("C:\\Saves\\one"), true);
  assert.equal(single?.test("C:\\Saves\\one\\two"), false);

  const double = compilePattern(".\\Saves\\**", target);
  assert.equal(double?.test("C:\\Saves\\one\\two"), true);
});

test("unrooted patterns match whole trailing segments", () => {
  const target = job({ source: "C:\\" });
  assert.equal(compilePattern("~*.tmp", target)?.test("C:\\x\\~abc.tmp"), true);
  assert.equal(compilePattern("~*.tmp", target)?.test("C:\\x\\abc.tmp"), false);
  assert.equal(compilePattern("Cache", target)?.test("C:\\a\\Cache"), true);
  assert.equal(compilePattern("Cache", target)?.test("C:\\a\\Cache2"), false);
});

test("a leading backslash roots the pattern at the source drive", () => {
  const target = job({ source: "C:\\Users\\player" });
  const regex = compilePattern("\\Windows\\CSC", target);
  assert.equal(regex?.test("C:\\Windows\\CSC"), true);
  assert.equal(regex?.test("C:\\Users\\player\\Windows\\CSC"), false);
});

test("matching is case-insensitive", () => {
  const target = job({ source: "C:\\" });
  assert.equal(compilePattern(".\\WINDOWS", target)?.test("C:\\Windows"), true);
});

test("extracts the path pattern from a generic rule", () => {
  const generic = rule({
    action: "exclude",
    kind: "generic",
    final: true,
    pattern: "attr (00000010, 00000010) match **\\node_modules",
  });
  assert.equal(genericRulePattern(generic), "**\\node_modules");
});

test("a final folder exclude cannot be rescued by a deeper include", () => {
  const target = job({
    policy: policy({ verboseExcludeFinal: true }),
    rules: [
      rule({ action: "exclude", pattern: ".\\Program Files (x86)" }),
      rule({ action: "include", pattern: ".\\Program Files (x86)\\Steam\\userdata" }),
    ],
  });

  const result = evaluateJobPath("C:\\Program Files (x86)\\Steam\\userdata\\1\\730", target, dirFacts);
  assert.equal(result.verdict, "missing");
  assert.match(result.reason, /Program Files \(x86\)/);
});

test("a non-final folder exclude can be rescued by a deeper include", () => {
  const target = job({
    rules: [
      rule({ action: "exclude", pattern: ".\\Program Files (x86)" }),
      rule({ action: "include", pattern: ".\\Program Files (x86)\\Steam\\userdata" }),
    ],
  });

  const result = evaluateJobPath("C:\\Program Files (x86)\\Steam\\userdata\\1\\730", target, dirFacts);
  assert.equal(result.verdict, "covered");
});

test("an exclude covers siblings by inheritance", () => {
  const target = job({
    rules: [rule({ action: "exclude", pattern: ".\\Program Files (x86)" })],
  });
  assert.equal(
    evaluateJobPath("C:\\Program Files (x86)\\Common Files", target, dirFacts).verdict,
    "missing",
  );
});

test("a path outside every rule inherits the default", () => {
  const target = job({ rules: [rule({ action: "exclude", pattern: ".\\Program Files" })] });
  assert.equal(evaluateJobPath("C:\\Users\\player\\Saves", target, dirFacts).verdict, "covered");
});

test("a job that excludes by default reports missing", () => {
  const target = job({ policy: policy({ defaultInclude: false }) });
  const result = evaluateJobPath("C:\\Users\\player\\Saves", target, dirFacts);
  assert.equal(result.verdict, "missing");
  assert.match(result.reason, /excludes by default/);
});

test("the directory attribute is evaluated, other predicates are not guessed", () => {
  const target = job({
    rules: [
      rule({
        action: "exclude",
        kind: "generic",
        final: true,
        pattern: "attr (00000010, 00000010) match **\\node_modules",
      }),
    ],
  });

  assert.equal(evaluateJobPath("C:\\code\\node_modules", target, dirFacts).verdict, "missing");
  assert.equal(evaluateJobPath("C:\\code\\node_modules", target, fileFacts).verdict, "covered");
});

test("generic rules that fail their attribute predicate do not apply", () => {
  const target = job({
    rules: [
      rule({
        action: "exclude",
        kind: "generic",
        final: true,
        pattern: "attr (00000010, 00000000) match *",
      }),
    ],
  });
  assert.equal(evaluateJobPath("C:\\Saves", target, dirFacts).verdict, "covered");
});

test("unverifiable generic predicates report uncertain", () => {
  const target = job({
    rules: [
      rule({
        action: "exclude",
        kind: "generic",
        final: true,
        pattern: "attr (00000012, 00000002) size (0, 0) match found.???",
      }),
    ],
  });
  const result = evaluateJobPath("C:\\x\\found.txt", target, fileFacts);
  assert.equal(result.verdict, "uncertain");
});

test("volume-root exclusions hide their whole tree", () => {
  const target = job({ excludeAtRoot: ["$Recycle.bin"] });
  const result = evaluateJobPath("C:\\$Recycle.bin\\S-1-5", target, dirFacts);
  assert.equal(result.verdict, "missing");
  assert.match(result.reason, /exclude_at_root/);
});

test("conditional rules report uncertain rather than a guess", () => {
  const target = job({
    rules: [rule({ action: "include", conditional: true, pattern: ".\\Saves" })],
  });
  assert.equal(evaluateJobPath("C:\\Saves", target, dirFacts).verdict, "uncertain");
});

test("a file rule only matches the file itself", () => {
  const target = job({
    policy: policy({ verboseExcludeFinal: true }),
    rules: [rule({ action: "exclude", kind: "file", pattern: ".\\Users\\a\\save.sav" })],
  });
  assert.equal(evaluateJobPath("C:\\Users\\a\\save.sav", target, fileFacts).verdict, "missing");
  assert.equal(evaluateJobPath("C:\\Users\\a\\save.sav\\x", target, dirFacts).verdict, "covered");
});

test("paths outside the job source are not covered", () => {
  const target = job({ source: "C:\\" });
  const result = evaluateJobPath("D:\\Saves", target, dirFacts);
  assert.equal(result.verdict, "missing");
  assert.match(result.reason, /outside/);
});
