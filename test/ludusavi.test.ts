import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adaptLudusavi, resolveLudusaviBinary, scanSaves } from "../src/ludusavi/cli.ts";

test("reads the fixture through the CLI adapter", async () => {
  const scan = await scanSaves({ fixturePath: join(import.meta.dirname, "fixtures", "ludusavi.json") });
  assert.equal(scan.games.length, 3);
  const example = scan.games.find((game) => game.name === "Example Game");
  assert.deepEqual(example?.files, [
    "C:\\Users\\player\\Documents\\My Games\\Example Game\\Saves",
  ]);
});

test("accepts files as an object map", () => {
  const scan = adaptLudusavi(
    { games: { A: { files: { "C:\\a": {} }, registry: [] } } },
    "test",
  );
  assert.deepEqual(scan.games[0]?.files, ["C:\\a"]);
});

test("accepts files as an array of objects", () => {
  const scan = adaptLudusavi(
    { games: { A: { files: [{ path: "C:\\a" }], registry: [] } } },
    "test",
  );
  assert.deepEqual(scan.games[0]?.files, ["C:\\a"]);
});

test("accepts a bare game map", () => {
  const warnings: string[] = [];
  const scan = adaptLudusavi(
    { A: { files: ["C:\\a"], registry: [] }, B: { registry: ["HKCU\\b"] } },
    "test",
    warnings,
  );
  assert.equal(scan.games.length, 2);
  assert.match(warnings[0] ?? "", /treated the root object/);
});

test("keeps registry-only games", () => {
  const scan = adaptLudusavi(
    { games: { A: { files: {}, registry: ["HKCU\\Software\\A"] } } },
    "test",
  );
  assert.deepEqual(scan.games[0]?.registry, ["HKCU\\Software\\A"]);
});

test("reports an unrecognised payload instead of inventing games", () => {
  const warnings: string[] = [];
  const scan = adaptLudusavi({ overall: { total: 0 } }, "test", warnings);
  assert.equal(scan.games.length, 0);
  assert.match(warnings.join(" "), /Could not find a games list/);
});

test("accepts the real Ludusavi 0.31 payload shape", () => {
  const scan = adaptLudusavi(
    {
      overall: { totalGames: 1, processedGames: 1 },
      games: {
        "Example Game": {
          decision: "Processed",
          change: "New",
          files: {
            "C:/Users/player/Documents/My Games/Example Game/SLOT00": {
              change: "New",
              bytes: 163728,
            },
          },
          registry: {},
        },
      },
    },
    "test",
  );

  assert.equal(scan.games.length, 1);
  assert.deepEqual(scan.games[0]?.files, [
    "C:/Users/player/Documents/My Games/Example Game/SLOT00",
  ]);
  assert.deepEqual(scan.games[0]?.registry, []);
});

test("prefers a project-local binary over PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "savegap-"));
  try {
    const local = join(dir, "ludusavi.exe");
    writeFileSync(local, "");
    assert.equal(resolveLudusaviBinary({}, dir), local);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an explicit LUDUSAVI path wins over the project copy", () => {
  const dir = mkdtempSync(join(tmpdir(), "savegap-"));
  try {
    const local = join(dir, "ludusavi.exe");
    const explicit = join(dir, "other-ludusavi.exe");
    writeFileSync(local, "");
    writeFileSync(explicit, "");
    assert.equal(resolveLudusaviBinary({ LUDUSAVI: explicit }, dir), explicit);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
