/**
 * Bvckup 2 stores configuration as plain INI files, but not in the usual
 * shape: there are no sections or comments, keys are dotted, values are
 * padded to a fixed column with spaces rather than separated by "=", and a
 * repeated key collects a list.
 *
 *   conf.src                                           C:\
 *   conf.filters.src.verbose.folder                    - .\Program Files
 *
 * Parsing is deliberately forgiving. Unknown or malformed lines are skipped
 * rather than failing a whole job, because the format is machine-generated
 * and undocumented.
 */

export interface IniDoc {
  readonly values: Map<string, string[]>;
}

const LINE = /^([A-Za-z0-9_.\-]+)[ \t]*(?:=[ \t]*)?([\s\S]*)$/;

export function parseIni(text: string): IniDoc {
  const values = new Map<string, string[]>();

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^\uFEFF/, "");
    if (!line.trim()) continue;

    const first = line.trimStart().charAt(0);
    if (first === "#" || first === ";") continue;

    const match = LINE.exec(line);
    if (!match) continue;

    const key = match[1] ?? "";
    const value = (match[2] ?? "").replace(/\s+$/, "");
    const existing = values.get(key);
    if (existing) existing.push(value);
    else values.set(key, [value]);
  }

  return { values };
}

export function iniValue(doc: IniDoc, key: string, fallback = ""): string {
  const list = doc.values.get(key);
  return list && list.length > 0 ? (list[0] ?? fallback) : fallback;
}

export function iniList(doc: IniDoc, key: string): string[] {
  return doc.values.get(key) ?? [];
}

export function iniInt(doc: IniDoc, key: string, fallback: number): number {
  const parsed = Number.parseInt(iniValue(doc, key), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}
