import { createServer } from "node:http";
import type { AuditResult } from "./types.ts";
import { runScan, type ScanOptions } from "./scan.ts";
import { renderPage, type PageState } from "./render/report.ts";

export interface ServerOptions extends ScanOptions {
  port?: number;
  host?: string;
}

type ScanState =
  | { status: "idle"; result?: AuditResult }
  | { status: "running"; phase: string; startedAt: number; result?: AuditResult }
  | { status: "done"; result: AuditResult; finishedAt: number }
  | { status: "error"; message: string; finishedAt: number; result?: AuditResult };

function sendJson(response: import("node:http").ServerResponse, code: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(text);
}

function pageState(state: ScanState): PageState {
  switch (state.status) {
    case "running":
      return { status: "running", phase: state.phase, result: state.result };
    case "done":
      return { status: "done", result: state.result };
    case "error":
      return { status: "error", error: state.message, result: state.result };
    default:
      return { status: "idle" };
  }
}

export function startServer(options: ServerOptions = {}): {
  url: string;
  scan: () => boolean;
  close: () => Promise<void>;
} {
  let state: ScanState = { status: "idle" };

  const scan = (): boolean => {
    if (state.status === "running") return false;

    state = {
      status: "running",
      phase: "Starting",
      startedAt: Date.now(),
      result: state.result,
    };

    void runScan({
      configDir: options.configDir,
      ludusaviBinary: options.ludusaviBinary,
      fixturePath: options.fixturePath,
      now: options.now,
      onPhase: (phase) => {
        if (state.status === "running") state.phase = phase;
      },
    })
      .then((result) => {
        state = { status: "done", result, finishedAt: Date.now() };
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        state = {
          status: "error",
          message,
          finishedAt: Date.now(),
          result: state.result,
        };
      });

    return true;
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const method = request.method ?? "GET";

    if (url.pathname === "/api/scan" && method === "POST") {
      const started = scan();
      sendJson(response, started ? 202 : 409, { started, status: state.status });
      return;
    }

    if (url.pathname === "/api/status" && method === "GET") {
      sendJson(response, 200, {
        status: state.status,
        phase: state.status === "running" ? state.phase : undefined,
      });
      return;
    }

    if (url.pathname === "/api/result" && method === "GET") {
      if (state.status !== "done") {
        sendJson(response, 404, { error: "No completed scan yet.", status: state.status });
        return;
      }
      sendJson(response, 200, state.result);
      return;
    }

    if (url.pathname === "/" && method === "GET") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      });
      response.end(renderPage(pageState(state)));
      return;
    }

    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
  });

  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4319;

  server.listen(port, host);

  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });

  return { url: `http://${host}:${port}/`, scan, close };
}
