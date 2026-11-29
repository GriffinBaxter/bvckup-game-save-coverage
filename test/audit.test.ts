import test from "node:test";
import assert from "node:assert/strict";
import { anchorOf, audit } from "../src/coverage/audit.ts";
import { job } from "../test-support/helpers.ts";

function baseInput(overrides: Partial<Parameters<typeof audit>[0]> = {}) {
  return {
    jobs: [job({ source: "C:\\" })],
    games: [],
    configDir: "C:\\engine",
    searchedConfigDirs: ["C:\\engine"],
    ludusavi: null,
    expectedDrives: ["C:", "F:"],
    pathExists: (): boolean => true,
    driveAvailable: (drive: string): boolean => drive !== "F:",
    pathIsDirectory: (): boolean => true,
    now: new Date("2026-11-29T00:00:00Z"),
    ...overrides,
  };
}

test("marks a path under a job source as covered", () => {
  const result = audit(
    baseInput({ games: [{ name: "A", files: ["C:\\Users\\a\\Saves"], registry: [] }] }),
  );
  assert.equal(result.games[0]?.paths[0]?.verdict, "covered");
  assert.equal(result.counts.covered, 1);
});

test("marks a drive with no job as missing and suggests adding one", () => {
  const result = audit(
    baseInput({
      games: [{ name: "B", files: ["D:\\Games\\B\\save"], registry: [] }],
      driveAvailable: (): boolean => true,
    }),
  );
  const verdict = result.games[0]?.paths[0];
  assert.equal(verdict?.verdict, "missing");
  assert.match(verdict?.suggestedStep ?? "", /No job covers D:/);
});

test("skips and reports a drive that is offline", () => {
  const result = audit(
    baseInput({ games: [{ name: "C", files: ["F:\\Steam\\save"], registry: [] }] }),
  );
  assert.equal(result.games.length, 0);
  assert.deepEqual(result.skippedDrives, ["F:"]);
});

test("ignores paths that do not exist", () => {
  const result = audit(
    baseInput({
      games: [{ name: "A", files: ["C:\\gone"], registry: [] }],
      pathExists: (): boolean => false,
    }),
  );
  assert.equal(result.games.length, 0);
  assert.equal(result.counts.paths, 0);
});

test("lists registry-only games separately", () => {
  const result = audit(
    baseInput({
      games: [{ name: "R", files: ["C:\\gone"], registry: ["HKCU\\Software\\R"] }],
      pathExists: (): boolean => false,
    }),
  );
  assert.equal(result.registryOnly.length, 1);
  assert.deepEqual(result.registryOnly[0]?.keys, ["HKCU\\Software\\R"]);
  assert.equal(result.games.length, 0);
});

test("ignores disabled and network-source jobs", () => {
  const result = audit(
    baseInput({
      jobs: [
        job({ id: "backup-0001", name: "Off", disabled: true }),
        job({ id: "backup-0002", name: "Network job", source: "\\\\backup-server\\share" }),
      ],
      games: [{ name: "A", files: ["C:\\Saves"], registry: [] }],
    }),
  );
  assert.equal(result.games[0]?.paths[0]?.verdict, "missing");
  assert.match(result.warnings.join(" "), /disabled/);
  assert.match(result.warnings.join(" "), /network source/);
});

test("sorts the worst games first", () => {
  const result = audit(
    baseInput({
      games: [
        { name: "Healthy", files: ["C:\\Saves"], registry: [] },
        { name: "Broken", files: ["D:\\Saves"], registry: [] },
      ],
      driveAvailable: (): boolean => true,
    }),
  );
  assert.equal(result.games[0]?.name, "Broken");
});

test("finds the save root for common library layouts", () => {
  const notDir = (): boolean => false;

  assert.equal(
    anchorOf(
      "C:/Program Files (x86)/Steam/userdata/100000000/1000/remote/savefiles/Easy_001/x.sav",
      notDir,
    ),
    "C:\\Program Files (x86)\\Steam\\userdata\\100000000\\1000",
  );

  assert.equal(
    anchorOf("G:/Games/Steam/steamapps/common/Example Game/hl1/save/save1.sav", notDir),
    "G:\\Games\\Steam\\steamapps\\common\\Example Game",
  );

  assert.equal(
    anchorOf("C:/Users/player/AppData/Local/Example Game/settings/PROFSAVE", notDir),
    "C:\\Users\\player\\AppData\\Local\\Example Game",
  );

  assert.equal(
    anchorOf("C:/Users/player/Documents/My Games/Example Game/Saves/save1.ess", notDir),
    "C:\\Users\\player\\Documents\\My Games\\Example Game",
  );
});

test("collapses many save slots into one save root", () => {
  const base = "C:\\Program Files (x86)\\Steam\\userdata\\1\\1000";
  const result = audit(
    baseInput({
      games: [
        {
          name: "Example Game",
          files: [
            `${base}\\remote\\a.sav`,
            `${base}\\remote\\savefiles\\Easy_001\\b.sav`,
            `${base}\\remote\\savefiles\\Easy_002\\c.sav`,
            `${base}\\remote\\ldr\\d.sav`,
          ],
          registry: [],
        },
      ],
      pathIsDirectory: (): boolean => false,
    }),
  );

  assert.equal(result.games[0]?.paths.length, 1);
  assert.equal(result.games[0]?.paths[0]?.path, `${base}\\remote`);
  assert.equal(result.games[0]?.paths[0]?.fileCount, 4);
});

test("keeps save roots in different stores as separate rows", () => {
  const result = audit(
    baseInput({
      games: [
        {
          name: "Example Game",
          files: [
            "C:\\Program Files (x86)\\Steam\\userdata\\1\\2000\\remote\\SaveData0000.sav",
            "C:\\Users\\player\\AppData\\Roaming\\Vendor\\ExampleGame\\settings.ini",
          ],
          registry: [],
        },
      ],
      pathIsDirectory: (): boolean => false,
    }),
  );

  assert.equal(result.games[0]?.paths.length, 2);
});

test("groups save files into the folder that holds them", () => {
  const result = audit(
    baseInput({
      games: [
        {
          name: "A",
          files: ["C:\\Saves\\slot1.sav", "C:\\Saves\\slot2.sav", "C:\\Other\\config.ini"],
          registry: [],
        },
      ],
      pathIsDirectory: (): boolean => false,
    }),
  );

  assert.equal(result.games[0]?.paths.length, 2);
  const saves = result.games[0]?.paths.find((path) => path.path === "C:\\Saves");
  assert.equal(saves?.fileCount, 2);
  assert.equal(result.counts.paths, 2);
});

test("counts paths, games and verdicts", () => {
  const result = audit(
    baseInput({
      games: [
        { name: "A", files: ["C:\\Saves", "D:\\Saves"], registry: [] },
        { name: "B", files: ["C:\\Other"], registry: [] },
      ],
      driveAvailable: (): boolean => true,
    }),
  );
  assert.deepEqual(result.counts, {
    games: 2,
    paths: 3,
    covered: 2,
    uncertain: 0,
    missing: 1,
  });
});
