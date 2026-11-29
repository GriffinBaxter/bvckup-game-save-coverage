import { parseArgs } from "node:util";
import { startServer } from "./server.ts";
import { resolveLudusaviBinary } from "./ludusavi/cli.ts";
import { locateEngine } from "./bvckup/jobs.ts";

const HELP = `Bvckup Game Save Coverage

Reads your Bvckup 2 jobs, asks Ludusavi where your installed games keep their
saves, and reports the folders no job covers. Read-only.

Usage
  npm start -- [options]

Options
  -p, --port <number>     Port to serve on (default 4319)
      --host <address>    Address to bind (default 127.0.0.1)
      --config <dir>      Bvckup engine directory, if not auto-detected
      --ludusavi <path>   Path to ludusavi.exe, if not on PATH
      --fixture <path>    Read saved Ludusavi JSON instead of running it
      --scan              Run a scan as soon as the server starts
  -h, --help              Show this help
`;

function main(): void {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        port: { type: "string", short: "p" },
        host: { type: "string" },
        config: { type: "string" },
        ludusavi: { type: "string" },
        fixture: { type: "string" },
        scan: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
    }));
  } catch (error) {
    console.error((error as Error).message);
    console.error("Run with --help for usage.");
    process.exitCode = 2;
    return;
  }

  if (values.help) {
    console.log(HELP);
    return;
  }

  const port = values.port ? Number.parseInt(values.port, 10) : 4319;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Invalid port: ${values.port}`);
    process.exitCode = 2;
    return;
  }

  const app = startServer({
    port,
    host: values.host,
    configDir: values.config,
    ludusaviBinary: values.ludusavi,
    fixturePath: values.fixture,
  });

  const engine = locateEngine({ configDir: values.config });
  const ludusavi = values.fixture ?? resolveLudusaviBinary();

  console.log(`Bvckup Game Save Coverage running at ${app.url}`);
  console.log(`Bvckup config: ${engine.dir ?? "not found"}`);
  console.log(
    ludusavi
      ? `Ludusavi: ${ludusavi}`
      : "Ludusavi: not found. Install it before scanning, or pass --ludusavi.",
  );

  if (values.scan) app.scan();

  const stop = (): void => {
    void app.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main();
