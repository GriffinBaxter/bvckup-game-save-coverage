import type { AuditResult, PathVerdict, Verdict } from "../types.ts";

export interface PageState {
  status: "idle" | "running" | "done" | "error";
  phase?: string;
  startedAt?: string;
  result?: AuditResult;
  error?: string;
}

const VERDICT_LABEL: Record<Verdict, string> = {
  covered: "Covered",
  uncertain: "Probably covered",
  missing: "Not covered",
};

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function breakable(text: string): string {
  return escapeHtml(text).replace(/\\/g, "\\<wbr>");
}

function statusBadge(verdict: Verdict): string {
  return `<span class="badge badge--${verdict}">${VERDICT_LABEL[verdict]}</span>`;
}

function driveRow(drive: {
  drive: string;
  available: boolean;
  jobNames: string[];
  pathCount: number;
  missingCount: number;
  uncertainCount: number;
}): string {
  let state = "Backed up";
  let tone = "ok";
  if (!drive.available) {
    state = "Offline";
    tone = "warn";
  } else if (drive.jobNames.length === 0) {
    state = "No job";
    tone = "bad";
  }

  return `<tr>
      <th scope="row">${escapeHtml(drive.drive)}</th>
      <td data-label="Status"><span class="badge badge--${tone}">${state}</span></td>
      <td data-label="Job">${drive.jobNames.length > 0 ? escapeHtml(drive.jobNames.join(", ")) : "&mdash;"}</td>
      <td class="num" data-label="Folders">${drive.pathCount}</td>
      <td class="num" data-label="Not covered">${drive.missingCount}</td>
      <td class="num" data-label="Unsure">${drive.uncertainCount}</td>
    </tr>`;
}

function gameSection(game: { name: string; paths: PathVerdict[] }): string {
  const worst = game.paths.some((path) => path.verdict === "missing")
    ? "missing"
    : game.paths.some((path) => path.verdict === "uncertain")
      ? "uncertain"
      : "covered";

  return game.paths
    .map((path, index) => {
      const action = path.suggestedStep
        ? `<span class="advice">${escapeHtml(path.suggestedStep)}</span>`
        : `<span class="muted">&mdash;</span>`;
      const gameCell =
        index === 0
          ? `<th scope="rowgroup" rowspan="${game.paths.length}" class="game">${escapeHtml(game.name)}</th>`
          : "";
      const attrs =
        index === 0
          ? ` class="game-row" data-verdict="${worst}" data-game="${escapeHtml(game.name.toLowerCase())}"`
          : ` class="path-row"`;
      return `<tr${attrs}>${gameCell}
        <td class="path" data-label="Save folder"><code>${breakable(path.path)}</code>${
          path.fileCount > 1 ? `<span class="count">${path.fileCount} files</span>` : ""
        }</td>
        <td data-label="Status">${statusBadge(path.verdict)}</td>
        <td data-label="Why">${escapeHtml(path.reason)}${path.jobName ? `<span class="muted"> Job: ${escapeHtml(path.jobName)}</span>` : ""}</td>
        <td data-label="Next step">${action}</td>
      </tr>`;
    })
    .join("\n");
}

function summary(result: AuditResult): string {
  const { counts } = result;
  return `<ul class="tally">
    <li><span class="tally__value">${counts.games}</span><span class="tally__label">${counts.games === 1 ? "game" : "games"}</span></li>
    <li><span class="tally__value">${counts.paths}</span><span class="tally__label">${counts.paths === 1 ? "save folder" : "save folders"}</span></li>
    <li class="tally--covered"><span class="tally__value">${counts.covered}</span><span class="tally__label">covered</span></li>
    <li class="tally--uncertain"><span class="tally__value">${counts.uncertain}</span><span class="tally__label">probably covered</span></li>
    <li class="tally--missing"><span class="tally__value">${counts.missing}</span><span class="tally__label">not covered</span></li>
  </ul>`;
}

function warningsBlock(result: AuditResult): string {
  const items: string[] = [...result.warnings];

  for (const drive of result.skippedDrives) {
    items.push(`${drive} was unavailable during this scan, so any games installed there were skipped.`);
  }

  if (items.length === 0) return "";

  return `<details class="warnings">
      <summary>${plural(items.length, "note")} about this scan</summary>
      <ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </details>`;
}

function registryBlock(result: AuditResult): string {
  if (result.registryOnly.length === 0) return "";

  const rows = result.registryOnly
    .map(
      (entry) => `<tr>
        <th scope="row">${escapeHtml(entry.game)}</th>
        <td data-label="Registry keys">${entry.keys.map((key) => `<code>${breakable(key)}</code>`).join("<br>")}</td>
      </tr>`,
    )
    .join("\n");

  return `<section class="panel">
      <h2>Registry-only saves</h2>
      <p class="muted">Bvckup cannot back up registry data. These games need Ludusavi, or a registry export, instead.</p>
      <table class="data stack">
        <thead><tr><th scope="col">Game</th><th scope="col">Registry keys</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

function resultBlock(result: AuditResult): string {
  const gameRows = result.games.map(gameSection).join("\n");

  const register = result.games.length
    ? `<table class="data stack register">
        <caption class="sr-only">Save folders for installed games, worst first</caption>
        <thead>
          <tr>
            <th scope="col">Game</th>
            <th scope="col">Save folder</th>
            <th scope="col">Status</th>
            <th scope="col">Why</th>
            <th scope="col">Next step</th>
          </tr>
        </thead>
        <tbody>${gameRows}</tbody>
      </table>`
    : `<p class="empty">No existing save folders were found for any installed game.</p>`;

  return `<section class="panel">
      <div class="panel__head">
        <h2>Drives</h2>
        <p class="muted">Whether a Bvckup job covers each drive that holds save data.</p>
      </div>
      <table class="data stack">
        <thead>
          <tr>
            <th scope="col">Drive</th>
            <th scope="col">Status</th>
            <th scope="col">Job</th>
            <th scope="col" class="num">Folders</th>
            <th scope="col" class="num">Not covered</th>
            <th scope="col" class="num">Unsure</th>
          </tr>
        </thead>
        <tbody>${result.drives.map(driveRow).join("\n")}</tbody>
      </table>
    </section>

    <section class="panel">
      <div class="panel__head">
        <h2>Saves</h2>
        <div class="filters" role="group" aria-label="Filter by status">
          <label class="filter">
            <span>Find</span>
            <input type="search" id="filter-text" placeholder="Game or folder" autocomplete="off">
          </label>
          <label class="filter">
            <span>Show</span>
            <select id="filter-verdict">
              <option value="all">Everything</option>
              <option value="gaps">Only gaps</option>
              <option value="missing">Not covered</option>
              <option value="uncertain">Probably covered</option>
              <option value="covered">Covered</option>
            </select>
          </label>
        </div>
      </div>
      ${register}
      <p class="muted filter-empty" id="filter-empty" hidden>No rows match that filter.</p>
    </section>

    ${registryBlock(result)}

    <footer class="meta">
      <p>Bvckup config: <code>${escapeHtml(result.configDir ?? "not found")}</code></p>
      <p>Ludusavi: <code>${escapeHtml(result.ludusavi?.command ?? "not run")}</code>${result.ludusavi?.version ? ` (${escapeHtml(result.ludusavi.version)})` : ""}</p>
      <p>Scanned ${escapeHtml(formatTime(result.generatedAt))}. Read-only: nothing in Bvckup or Ludusavi was changed.</p>
      <p>Not affiliated with IO Bureau or the Ludusavi project.</p>
    </footer>`;
}

const STYLE = `
:root {
  color-scheme: light;
  --ground: #f7f7f5;
  --surface: #ffffff;
  --ink: #1d1f21;
  --ink-soft: #5c6166;
  --rule: #d8d9d6;
  --rule-strong: #b9bbb7;
  --accent: #1f5c4d;
  --bad: #a3341f;
  --warn: #8a5a00;
  --ok: #1f5c4d;
  --bad-bg: #fbeae6;
  --warn-bg: #fbf2e0;
  --ok-bg: #e8f1ee;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--ground);
  color: var(--ink);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
code, .num {
  font-family: ui-monospace, SFMono-Regular, "Cascadia Mono", Consolas, monospace;
  font-size: 0.9em;
}
.shell { max-width: 1180px; margin: 0 auto; padding: 28px 24px 56px; }
header.top { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-end; justify-content: space-between; margin-bottom: 8px; }
h1 { font-size: 22px; line-height: 1.2; margin: 0; letter-spacing: -0.01em; }
h2 { font-size: 15px; margin: 0; letter-spacing: 0.01em; text-transform: uppercase; color: var(--ink-soft); }
.lede { margin: 4px 0 0; color: var(--ink-soft); max-width: 62ch; }
.scanbar { display: flex; align-items: center; gap: 12px; }
button {
  font: inherit;
  padding: 7px 14px;
  border: 1px solid var(--accent);
  background: var(--accent);
  color: #fff;
  border-radius: 3px;
  cursor: pointer;
}
button:disabled { opacity: 0.55; cursor: progress; }
button.secondary { background: var(--surface); color: var(--accent); }
button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.scan-status { font-size: 13px; color: var(--ink-soft); min-width: 18ch; }
.tally { display: flex; flex-wrap: wrap; gap: 0; list-style: none; margin: 20px 0 24px; padding: 0; border: 1px solid var(--rule); background: var(--surface); }
.tally li { flex: 1 1 130px; padding: 12px 16px; border-right: 1px solid var(--rule); display: flex; flex-direction: column; gap: 2px; }
.tally li:last-child { border-right: 0; }
.tally__value { font-size: 24px; font-variant-numeric: tabular-nums; line-height: 1.1; }
.tally__label { font-size: 12px; color: var(--ink-soft); text-transform: uppercase; letter-spacing: 0.04em; }
.tally--missing .tally__value { color: var(--bad); }
.tally--uncertain .tally__value { color: var(--warn); }
.panel { background: var(--surface); border: 1px solid var(--rule); margin-bottom: 20px; }
.panel__head { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--rule); }
.panel__head p { margin: 0; font-size: 13px; }
table.data { width: 100%; border-collapse: collapse; }
table.data th, table.data td { text-align: left; padding: 9px 16px; border-bottom: 1px solid var(--rule); vertical-align: top; }
table.data thead th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-soft); background: #fbfbfa; border-bottom: 1px solid var(--rule-strong); position: sticky; top: 0; }
table.data tbody tr:last-child th, table.data tbody tr:last-child td { border-bottom: 0; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; }
th.game { width: 18ch; font-weight: 600; background: #fbfbfa; border-right: 1px solid var(--rule); }
td.path code { overflow-wrap: anywhere; }
.badge { display: inline-block; padding: 1px 7px; border-radius: 2px; font-size: 12px; white-space: nowrap; border: 1px solid transparent; }
.badge--covered, .badge--ok { background: var(--ok-bg); color: var(--ok); border-color: #c3d8d0; }
.badge--uncertain, .badge--warn { background: var(--warn-bg); color: var(--warn); border-color: #e6d3a8; }
.badge--missing, .badge--bad { background: var(--bad-bg); color: var(--bad); border-color: #eccabf; }
.muted { color: var(--ink-soft); }
.count { display: block; font-size: 12px; color: var(--ink-soft); white-space: nowrap; }
.advice { font-size: 13px; color: var(--ink-soft); }
.filters { display: flex; gap: 12px; flex-wrap: wrap; }
.filter { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--ink-soft); }
.filter input, .filter select { font: inherit; font-size: 13px; padding: 4px 8px; border: 1px solid var(--rule-strong); border-radius: 3px; background: var(--surface); color: var(--ink); }
.warnings { background: var(--warn-bg); border: 1px solid #e6d3a8; border-radius: 3px; padding: 8px 14px; margin: 0 0 20px; font-size: 13px; color: #5c4100; }
.warnings summary { cursor: pointer; font-weight: 600; }
.warnings ul { margin: 8px 0 2px; padding-left: 20px; }
.empty { padding: 24px 16px; margin: 0; color: var(--ink-soft); }
.filter-empty { padding: 0 16px 16px; margin: 0; }
.meta { color: var(--ink-soft); font-size: 12px; border-top: 1px solid var(--rule); padding-top: 14px; }
.meta p { margin: 3px 0; }
.meta code { color: var(--ink); word-break: break-all; }
.idle { background: var(--surface); border: 1px solid var(--rule); padding: 32px 24px; }
.idle h2 { text-transform: none; font-size: 16px; color: var(--ink); }
.idle p { margin: 8px 0 0; color: var(--ink-soft); max-width: 60ch; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
[hidden] { display: none !important; }
@media (max-width: 760px) {
  .shell { padding: 18px 14px 40px; }
  .tally li { flex: 1 1 50%; border-bottom: 1px solid var(--rule); }
  .tally li:nth-child(2n) { border-right: 0; }
  table.stack thead { display: none; }
  table.stack,
  table.stack tbody,
  table.stack tr,
  table.stack th,
  table.stack td { display: block; width: auto; }
  table.stack tr { border-bottom: 1px solid var(--rule); padding: 4px 0 10px; }
  table.stack tr:last-child { border-bottom: 0; }
  table.stack th,
  table.stack td { border: 0; padding: 3px 14px; text-align: left !important; }
  table.stack th[scope="row"],
  table.stack th.game { font-size: 15px; background: none; border: 0; padding-top: 10px; }
  table.stack td[data-label]::before {
    content: attr(data-label);
    display: block;
    font-size: 11px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }
  .filters { width: 100%; }
  .filter { flex: 1 1 140px; }
  .filter input, .filter select { width: 100%; }
}
`;

const SCRIPT = `
(function () {
  var text = document.getElementById("filter-text");
  var verdict = document.getElementById("filter-verdict");
  var empty = document.getElementById("filter-empty");
  var rows = Array.prototype.slice.call(document.querySelectorAll("tr.game-row"));

  function apply() {
    var needle = (text && text.value ? text.value : "").toLowerCase().trim();
    var want = verdict ? verdict.value : "all";
    var shown = 0;
    rows.forEach(function (row) {
      var next = row.nextElementSibling;
      var body = [];
      while (next && next.classList.contains("path-row")) {
        body.push(next);
        next = next.nextElementSibling;
      }
      var haystack = (row.getAttribute("data-game") || "");
      body.forEach(function (r) { haystack += " " + r.textContent.toLowerCase(); });
      var rowVerdict = row.getAttribute("data-verdict") || "covered";
      var passText = !needle || haystack.indexOf(needle) !== -1;
      var passVerdict =
        want === "all" ||
        (want === "gaps" && rowVerdict !== "covered") ||
        want === rowVerdict;
      var show = passText && passVerdict;
      row.hidden = !show;
      body.forEach(function (r) { r.hidden = !show; });
      if (show) shown += 1;
    });
    if (empty) empty.hidden = shown !== 0 || rows.length === 0;
  }

  if (text) text.addEventListener("input", apply);
  if (verdict) verdict.addEventListener("change", apply);

  var button = document.getElementById("scan");
  var status = document.getElementById("scan-status");
  if (!button) return;

  button.addEventListener("click", function () {
    button.disabled = true;
    if (status) status.textContent = "Starting scan";
    fetch("/api/scan", { method: "POST" })
      .catch(function () {})
      .then(function () {
        var timer = setInterval(function () {
          fetch("/api/status")
            .then(function (r) { return r.json(); })
            .then(function (state) {
              if (state.status === "running") {
                if (status) status.textContent = state.phase + "\\u2026";
                return;
              }
              clearInterval(timer);
              window.location.reload();
            })
            .catch(function () {
              clearInterval(timer);
              button.disabled = false;
              if (status) status.textContent = "Scan status unavailable";
            });
        }, 900);
      });
  });
})();
`;

export function renderPage(state: PageState): string {
  const running = state.status === "running";
  const isIdle = state.status === "idle";

  let body: string;

  const errorBlock =
    state.status === "error"
      ? `<section class="panel"><div class="idle">
        <h2>Scan failed</h2>
        <p>${escapeHtml(state.error ?? "Unknown error.")}</p>
        ${state.error?.includes("Ludusavi")
          ? `<p>Put <code>ludusavi.exe</code> in the project folder, or install it from <a href="https://github.com/mtkennerly/ludusavi#installation">github.com/mtkennerly/ludusavi</a>, then scan again.</p>`
          : ""}
      </div></section>`
      : "";

  if (state.result) {
    body = `${errorBlock}${warningsBlock(state.result)}${summary(state.result)}${resultBlock(state.result)}`;
  } else if (state.status === "error") {
    body = errorBlock;
  } else {
    body = `<section class="panel"><div class="idle">
        <h2>No scan yet</h2>
        <p>Press Scan to read your Bvckup jobs, ask Ludusavi where your installed games keep their saves, and compare the two. Nothing is written to either tool.</p>
      </div></section>`;
  }

  const statusText = running
    ? `${state.phase ?? "Scanning"}\u2026`
    : state.result
      ? `Scanned ${formatTime(state.result.generatedAt)}`
      : isIdle
        ? "Not scanned"
        : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bvckup Game Save Coverage</title>
<style>${STYLE}</style>
</head>
<body>
<div class="shell">
  <header class="top">
    <div>
      <h1>Bvckup Game Save Coverage</h1>
      <p class="lede">Which installed game saves your Bvckup jobs do not cover. Read-only.</p>
    </div>
    <div class="scanbar">
      <span class="scan-status" id="scan-status" role="status" aria-live="polite">${escapeHtml(statusText)}</span>
      <button id="scan"${running ? " disabled" : ""}>${state.result ? "Scan again" : "Scan"}</button>
    </div>
  </header>
  ${body}
</div>
<script>${SCRIPT}</script>
</body>
</html>`;
}
