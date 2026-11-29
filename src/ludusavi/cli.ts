import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { GameSaves, LudusaviScan } from "../types.ts";
import { envGet } from "../util/env.ts";

export class LudusaviUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LudusaviUnavailableError";
  }
}

export interface LudusaviOptions {
  binary?: string | undefined;
  /** Read a saved JSON payload instead of running the CLI. For development. */
  fixturePath?: string | undefined;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

const EXE = "ludusavi.exe";
const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");

/** Copies dropped next to the source, so the tool runs without a global install. */
const LOCAL_PATHS = ["ludusavi.exe", join("bin", EXE), join("vendor", EXE)];

export function resolveLudusaviBinary(
  env: NodeJS.ProcessEnv = process.env,
  projectRoot: string = PROJECT_ROOT,
): string | null {
  const explicit = envGet(env, "LUDUSAVI");
  if (explicit && existsSync(explicit)) return explicit;

  for (const relative of LOCAL_PATHS) {
    const candidate = join(projectRoot, relative);
    if (existsSync(candidate)) return candidate;
  }

  const pathValue = envGet(env, "PATH") ?? "";
  for (const dir of pathValue.split(";")) {
    if (!dir) continue;
    const candidate = join(dir, EXE);
    if (existsSync(candidate)) return candidate;
  }

  const localAppData = envGet(env, "LOCALAPPDATA");
  const userProfile = envGet(env, "USERPROFILE");
  const programData = envGet(env, "ProgramData");

  const candidates = [
    localAppData && join(localAppData, "Microsoft", "WinGet", "Links", EXE),
    localAppData && join(localAppData, "Programs", "Ludusavi", EXE),
    localAppData && join(localAppData, "Ludusavi", EXE),
    userProfile && join(userProfile, "scoop", "shims", EXE),
    programData && join(programData, "chocolatey", "bin", EXE),
  ];

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

const MAX_OUTPUT = 64 * 1024 * 1024;

function run(
  binary: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    // stdin is closed on purpose: Ludusavi blocks waiting on it when it has
    // no console, and execFile cannot close it.
    const child = spawn(binary, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outSize = 0;
    let settled = false;

    const finish = (error?: Error, result?: { stdout: string; stderr: string }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else if (result) resolvePromise(result);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`ludusavi ${args.join(" ")} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      outSize += chunk.length;
      if (outSize > MAX_OUTPUT) {
        child.kill();
        finish(new Error("ludusavi produced more output than expected"));
        return;
      }
      out.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));

    child.on("error", (error) => finish(error));

    child.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code === 0) {
        finish(undefined, { stdout, stderr });
        return;
      }
      const detail = stderr.trim().slice(0, 500);
      finish(
        new Error(
          `ludusavi ${args.join(" ")} exited with code ${code}${detail ? `: ${detail}` : ""}`,
        ),
      );
    });
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function collectPaths(node: unknown): string[] {
  const out: string[] = [];

  if (Array.isArray(node)) {
    for (const item of node) {
      if (typeof item === "string") {
        out.push(item);
        continue;
      }
      const record = asRecord(item);
      const path = record?.path ?? record?.Path;
      if (typeof path === "string") out.push(path);
    }
    return out;
  }

  const record = asRecord(node);
  if (record) {
    for (const key of Object.keys(record)) out.push(key);
  }
  return out;
}

function looksLikeGameNode(value: unknown): boolean {
  const node = asRecord(value);
  if (!node) return false;
  return "files" in node || "Files" in node || "registry" in node || "Registry" in node;
}

/**
 * Converts Ludusavi's --api JSON into game records.
 *
 * The exact payload is not documented in detail, so this accepts the two
 * shapes it is likely to take: `{ games: { "Name": { files, registry } } }`
 * and a bare game map. Both `{ path: meta }` objects and `[{ path }]` arrays
 * are accepted for files and registry.
 */
export function adaptLudusavi(
  raw: unknown,
  command: string,
  warnings: string[] = [],
): LudusaviScan {
  const root = asRecord(raw);
  const nested = asRecord(root?.games);

  let gamesNode: Record<string, unknown> | null = nested;
  if (!gamesNode && root) {
    const values = Object.values(root);
    if (values.length > 0 && values.every(looksLikeGameNode)) {
      gamesNode = root;
      warnings.push("No 'games' key in the Ludusavi payload, treated the root object as a game map.");
    }
  }

  const games: GameSaves[] = [];
  if (gamesNode) {
    for (const [name, value] of Object.entries(gamesNode)) {
      const node = asRecord(value);
      if (!node) continue;
      const files = collectPaths(node.files ?? node.Files);
      const registry = collectPaths(node.registry ?? node.Registry);
      if (files.length === 0 && registry.length === 0) continue;
      games.push({ name, files, registry });
    }
  } else {
    warnings.push("Could not find a games list in the Ludusavi payload.");
  }

  const version = typeof root?.version === "string" ? root.version : null;
  return { command, version, games, raw, warnings };
}

async function readVersion(binary: string, timeoutMs: number): Promise<string | null> {
  try {
    const { stdout } = await run(binary, ["--version"], Math.min(timeoutMs, 20_000));
    const match = /(\d+\.\d+\.\d+\S*)/.exec(stdout);
    return match ? (match[1] ?? null) : null;
  } catch {
    return null;
  }
}

/** Runs `ludusavi backup --preview --api` and adapts the result. */
export async function scanSaves(options: LudusaviOptions = {}): Promise<LudusaviScan> {
  const warnings: string[] = [];

  if (options.fixturePath) {
    const raw = JSON.parse(readFileSync(options.fixturePath, "utf8")) as unknown;
    return adaptLudusavi(raw, `fixture: ${options.fixturePath}`, warnings);
  }

  const binary = options.binary ?? resolveLudusaviBinary(options.env ?? process.env);
  if (!binary) {
    throw new LudusaviUnavailableError(
      "Ludusavi was not found. Put ludusavi.exe in the project folder, install it, or pass --ludusavi.",
    );
  }

  const timeoutMs = options.timeoutMs ?? 600_000;
  const version = await readVersion(binary, timeoutMs);
  const { stdout, stderr } = await run(binary, ["backup", "--preview", "--api"], timeoutMs);

  let raw: unknown;
  try {
    raw = JSON.parse(stdout.replace(/^\uFEFF/, "")) as unknown;
  } catch {
    throw new Error(
      `Ludusavi returned output that is not JSON. First 300 characters: ${stdout.slice(0, 300)}`,
    );
  }

  if (stderr.trim()) warnings.push(stderr.trim().slice(0, 2000));

  const adapted = adaptLudusavi(raw, binary, warnings);
  return { ...adapted, version: adapted.version ?? version };
}
