/**
 * Path helpers for Windows paths.
 *
 * Display forms keep the case the user or Bvckup wrote. Comparison forms are
 * lowercased, because Windows path matching is case-insensitive.
 */

export function normalizePath(input: string): string {
  let p = input.trim().replace(/\//g, "\\");
  if (!p) return "";

  if (p.startsWith("\\\\")) {
    let body = p.replace(/\\{2,}/g, "\\").replace(/^\\+/, "");
    body = body.replace(/\\+$/, "");
    return body ? `\\\\${body}` : "\\\\";
  }

  p = p.replace(/\\{2,}/g, "\\");

  if (/^[a-zA-Z]:/.test(p)) {
    p = (p[0] ?? "").toUpperCase() + p.slice(1);
    if (/^[A-Z]:$/.test(p)) return `${p}\\`;
    return p.replace(/\\+$/, "");
  }

  const trimmed = p.replace(/\\+$/, "");
  return trimmed === "" ? "\\" : trimmed;
}

export function canonicalPath(input: string): string {
  return normalizePath(input).toLowerCase();
}

export function isUncPath(input: string): boolean {
  return normalizePath(input).startsWith("\\\\");
}

export function driveOf(input: string): string | null {
  const m = /^([a-zA-Z]):/.exec(normalizePath(input));
  return m ? `${(m[1] ?? "").toUpperCase()}:` : null;
}

/** True when `child` is `parent` or lives inside it, compared by whole segments. */
export function isUnder(child: string, parent: string): boolean {
  const c = canonicalPath(child);
  const p = canonicalPath(parent);
  if (!c || !p) return false;
  if (c === p) return true;
  const prefix = p.endsWith("\\") ? p : `${p}\\`;
  return c.startsWith(prefix);
}

/** Root first, ending with the path itself: C:\ , C:\Users , C:\Users\player */
export function ancestorPaths(input: string): string[] {
  const n = normalizePath(input);
  const drive = driveOf(n);
  if (!drive) return [n];

  const rest = n
    .slice(2)
    .replace(/^\\+/, "")
    .split("\\")
    .filter(Boolean);

  const out: string[] = [`${drive}\\`];
  let current = `${drive}\\`;
  for (const segment of rest) {
    current = current.endsWith("\\") ? `${current}${segment}` : `${current}\\${segment}`;
    out.push(current);
  }
  return out;
}

/** Path relative to a parent, without a leading separator. Empty when equal. */
export function relativeTo(child: string, parent: string): string | null {
  if (!isUnder(child, parent)) return null;
  const c = normalizePath(child);
  const p = normalizePath(parent);
  if (canonicalPath(c) === canonicalPath(p)) return "";
  return c.slice(p.endsWith("\\") ? p.length : p.length + 1);
}
