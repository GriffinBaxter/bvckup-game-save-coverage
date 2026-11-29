# Bvckup Game Save Coverage

Reports which installed game save folders your Bvckup 2 jobs do not cover.

Read-only. It reads Bvckup's job configuration and asks Ludusavi where your installed games keep their saves, then reports the difference. Nothing in either tool is changed.

Not affiliated with IO Bureau or the Ludusavi project.

![Bvckup Game Save Coverage report](docs/demo.png)

## Requirements

- Windows
- Node.js 24 or newer
- Bvckup 2 with at least one job
- Ludusavi, either in the project folder, on `PATH` or via `--ludusavi`

## Setup

```
npm install
npm start
```

Open <http://127.0.0.1:4319> and press **Scan**.

Ludusavi is found in this order: `--ludusavi`, the `LUDUSAVI` environment variable, `ludusavi.exe` in the project folder (or `bin\` or `vendor\`), `PATH`, then the usual install locations. The project-local copy is gitignored on purpose: keep the 35 MB binary out of the repository and download your own from the [Ludusavi releases](https://github.com/mtkennerly/ludusavi/releases). It is MIT licensed, so include its licence if you ever redistribute it.

## Usage

The report groups save folders by game, worst first. Each row says whether the folder is covered, probably covered or not covered, the job or rule responsible, and what to do next.

- **Covered**: inside an enabled local job's source with no excluding rule.
- **Probably covered**: a rule may apply but its conditions cannot be checked, for example a size or timestamp predicate.
- **Not covered**: no job source contains the folder, or a rule excludes it.

Registry-only saves appear in their own section, because Bvckup cannot back up registry data.

The drive table leads with drives that have no job at all. If a drive is offline during a scan, it is named in the notes and its games are skipped rather than silently dropped.

## Options

| Option | Meaning |
| --- | --- |
| `-p, --port <number>` | Port to serve on. Default `4319`. |
| `--host <address>` | Address to bind. Default `127.0.0.1`. |
| `--config <dir>` | Bvckup engine directory, if not auto-detected. |
| `--ludusavi <path>` | Path to `ludusavi.exe`, if not on `PATH`. |
| `--fixture <path>` | Read saved Ludusavi JSON instead of running it. |
| `--scan` | Scan as soon as the server starts. |

Bvckup config is found in `%LOCALAPPDATA%\Bvckup2\engine`, then the usual machine-wide and portable locations. Override with `--config` or `BVCKUP_CONFIG`.

The server has no authentication and the report includes game names and save paths. Leave the default loopback bind unless you trust every device that can reach the port.

## Demo without Ludusavi

```
npm start -- --fixture test/fixtures/demo.json --scan
```

## Limits

- Only save folders that exist on disk are audited. Save locations a game has not created yet are ignored.
- Ludusavi lists individual save files. Verdicts are calculated per file so file-level rules count, then grouped into the folder each file lives in for the report.
- Of an `attr (...)` predicate, only the directory bit is evaluated. Other attribute bits, `size`, `ctime` and `mtime` are reported as probably covered rather than guessed.
- Disabled jobs and jobs with a network share as their source do not count as coverage.
- Verified against Ludusavi 0.31.0 on Windows. The adapter still accepts shape variations defensively.

## Development

```
npm test
npm run typecheck
```

GitHub Actions runs both on Windows for pushes and pull requests.

## Licence

MIT. See [LICENSE](LICENSE).
