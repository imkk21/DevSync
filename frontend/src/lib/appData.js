// A group app's records as people read them: tables and spreadsheets. No Vite or React imports.

const HIDDEN = new Set(['remind']); // settings for the server, not something people typed
const two = (n) => String(n).padStart(2, '0');
const localTime = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

// Turns a stored value into text. Records point at each other and at people by id; those become
// the name of what they point at ("Final", not "3f2a…").
export function reader(records) {
  const names = new Map();
  for (const r of records) {
    if (r.by) names.set(r.by, r.byName);
    const label = r.data.title ?? r.data.name ?? r.data.text ?? r.data.question ?? r.data.what;
    if (typeof label === 'string' && label) names.set(r.id, label);
  }
  const read = (value) => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    if (Array.isArray(value)) return value.map(read).join(', ');
    if (typeof value === 'object') return JSON.stringify(value);
    if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d.*Z$/.test(value)) return localTime(value);
    return names.get(value) ?? String(value);
  };
  return read;
}

export const columnsOf = (rows) => [...new Set(rows.flatMap((r) => Object.keys(r.data)))].filter((k) => !HIDDEN.has(k));

// Spreadsheets run cells that start with these as formulas, so someone could sign up as "=HYPERLINK(…)".
// A leading apostrophe makes it plain text. Ordinary numbers like -5 are left alone.
const safe = (text) => (/^[=+\-@\t\r]/.test(text) && !/^[+-]?\d+([.,]\d+)?$/.test(text) ? `'${text}` : text);
const cell = (text) => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

// `rows`: the collection to save; `all`: every record in the app, for looking up names
export function toCsv(rows, all = rows) {
  const read = reader(all);
  const keys = columnsOf(rows);
  const lines = [['Added by', 'Added at', ...keys], ...rows.map((r) => [r.byName, localTime(r.at), ...keys.map((k) => read(r.data[k]))])];
  // The mark at the start tells Excel it's UTF-8, so names with accents survive
  return `\uFEFF${lines.map((l) => l.map((t) => cell(safe(t))).join(',')).join('\r\n')}\r\n`;
}
