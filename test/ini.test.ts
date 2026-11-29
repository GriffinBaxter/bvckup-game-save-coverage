import test from "node:test";
import assert from "node:assert/strict";
import { iniList, iniValue, parseIni } from "../src/bvckup/ini.ts";

const SAMPLE = [
  "conf._description                                  C Backup",
  "conf.src                                           C:\\",
  "conf.filters.src.verbose.folder                    - .\\Program Files",
  "conf.filters.src.verbose.folder                    + .\\Program Files\\Steam\\userdata",
  "conf.net_logon.retry.pause                         4:1",
  "conf.blank                                        ",
  "equal.form = value with spaces",
  "",
].join("\r\n");

test("parses padded key and value pairs", () => {
  const doc = parseIni(SAMPLE);
  assert.equal(iniValue(doc, "conf._description"), "C Backup");
  assert.equal(iniValue(doc, "conf.src"), "C:\\");
  assert.equal(iniValue(doc, "conf.net_logon.retry.pause"), "4:1");
});

test("collects repeated keys in order", () => {
  const doc = parseIni(SAMPLE);
  assert.deepEqual(iniList(doc, "conf.filters.src.verbose.folder"), [
    "- .\\Program Files",
    "+ .\\Program Files\\Steam\\userdata",
  ]);
});

test("handles empty values and equals separators", () => {
  const doc = parseIni(SAMPLE);
  assert.equal(iniValue(doc, "conf.blank"), "");
  assert.equal(iniValue(doc, "equal.form"), "value with spaces");
});

test("ignores comments and blank lines", () => {
  const doc = parseIni("# comment\n; other\n\nconf.src C:\\\n");
  assert.equal(doc.values.size, 1);
});

test("falls back when a key is missing", () => {
  const doc = parseIni("");
  assert.equal(iniValue(doc, "missing", "fallback"), "fallback");
  assert.deepEqual(iniList(doc, "missing"), []);
});
