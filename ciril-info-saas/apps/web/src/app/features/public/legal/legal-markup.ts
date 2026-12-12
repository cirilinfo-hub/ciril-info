/**
 * The two bits of Markdown people paste into legal pages: **bold** and a simple table. Everything is returned as
 * plain data and rendered as text, never as HTML.
 */
export interface Run {
  text: string;
  bold: boolean;
}

export interface Table {
  head: string[];
  rows: string[][];
}

export function boldRuns(text: string): Run[] {
  return text
    .split(/\*\*(?=\S)(.+?)(?<=\S)\*\*/)
    .map((part, i) => ({ text: part, bold: i % 2 === 1 }))
    .filter((r) => r.text);
}

/**
 * A Markdown table held in one paragraph. The admin editor joins the lines of a paragraph with spaces, so rows are
 * found by counting the columns in the |---|---| divider, not by line breaks.
 */
export function parseTable(text: string): Table | null {
  const s = text.trim();
  if (!s.startsWith('|') || !s.endsWith('|')) return null;
  const cells = s.slice(1, -1).split('|').map((c) => c.trim());
  const divider = (c: string | undefined) => /^:?-{3,}:?$/.test(c ?? '');
  const first = cells.findIndex(divider);
  if (first < 2) return null;
  // Each row is its cells plus the empty piece between one row's closing pipe and the next row's opening one.
  const columns = first - 1;
  const rows: string[][] = [];
  for (let at = 0; at < cells.length; at += columns + 1) rows.push(cells.slice(at, at + columns));
  const [head, rule, ...body] = rows;
  if (!head || !rule?.every(divider) || body.some((r) => r.length !== columns)) return null;
  return { head, rows: body };
}
