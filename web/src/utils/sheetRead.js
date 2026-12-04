// src/utils/sheetRead.js
//
// Reads an uploaded .xlsx / .csv in the browser: the shared half of the two
// sheet importers (calling lists, the price list). What a column means is each
// importer's own business (CallingLists/sheetParse.js, Settings/productSheet.js).
// read-excel-file is imported ONLY inside readSheet, dynamically, so it lands in
// the lazy chunk of whichever modal reads a sheet and nowhere else.

export const CHUNK = 500;

/** RFC 4180: quoted fields, "" escape, separators and newlines inside quotes, CRLF, BOM, trailing blank lines. */
export function parseCsv(text) {
  const s = String(text ?? "").replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  while (rows.length && rows[rows.length - 1].every((c) => c.trim() === "")) rows.pop();
  return rows;
}

const pad = (n) => String(n).padStart(2, "0");
/** A cell as trimmed text. A date is its local calendar day, never toISOString() (UTC rolls an IST date back). */
export const cellText = (v) => {
  if (v == null) return "";
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  return String(v).trim();
};

/** { headers, rows, first } from a .csv or .xlsx File; the first row is the header (`first` = it as typed). */
export async function readSheet(file) {
  const csv = /\.csv$/i.test(file.name ?? "") || file.type === "text/csv";
  const raw = csv ? parseCsv(await file.text()) : await (await import("read-excel-file/browser")).readSheet(file);
  const all = raw.map((r) => r.map(cellText));
  while (all.length && all[all.length - 1].every((c) => c === "")) all.pop();
  if (!all.length) return { headers: [], rows: [], first: [] };
  const headers = all[0].map((h, i) => h || `Column ${i + 1}`);
  return { headers, rows: all.slice(1), first: all[0] };
}

/** A heading reduced to lower-case words: "Mobile No." → "mobile no". */
export const normHeader = (h) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export const chunks = (rows, size = CHUNK) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
