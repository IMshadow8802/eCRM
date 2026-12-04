// src/pages/Settings/productSheet.js
//
// What each column of a price-list / stock sheet means, and the rows it turns
// into for POST /api/products/importChunk. Pure. The backend cleans every row
// again (utils/productImport.js, sp_ImportProducts) — this is the courtesy pass.
// A stock column is mapped to an office by its stock code: the target value is
// `stock:<STOCKCODE>` and the row carries Stock: { STOCKCODE: qty }.
import { cellText, normHeader } from "../../utils/sheetRead";

export const MAX_ROWS = 50000;
export const BASE_TARGETS = [
  { value: "Code", label: "Model number" },
  { value: "Name", label: "Name" },
  { value: "Price", label: "Price" },
  { value: "MRP", label: "MRP" },
  { value: "Incentive", label: "Incentive" },
  { value: "Brand", label: "Brand" },
  { value: "Category", label: "Category" },
  { value: "ignore", label: "Ignore" },
];
const MONEY = ["Price", "MRP", "Incentive"];
const TEXT = ["Brand", "Category"];   // 167: names; the server matches them (a new brand is added, an unknown category reported)

/** The column choices: the fixed ones, then "Stock at <office>" for every office with a stock code. */
export function targetsFor(offices = []) {
  const stock = offices
    .filter((o) => o.StockCode)
    .map((o) => ({ value: `stock:${String(o.StockCode).toUpperCase()}`, label: `Stock at ${o.BranchName}` }));
  return [...BASE_TARGETS, ...stock];
}

const RULES = [
  ["MRP", (h) => /\bmrp\b/.test(h.replace(/\bm r p\b/, "mrp"))],
  ["Incentive", (h) => /\b(incentive|spiff|commission)/.test(h)],
  ["Brand", (h) => /\b(brand|make)\b/.test(h)],
  ["Category", (h) => /\b(category|type)\b/.test(h)],
  ["Code", (h) => /\b(model|sku|item code|code)\b/.test(h) && !/\bname\b/.test(h)],
  ["Price", (h) => /\b(price|rate|selling|dp|nlc|offer)\b/.test(h)],
  ["Name", (h) => /\b(name|description|product)\b/.test(h)],
];

/** One target per column, guessed from the heading. A heading equal to an office's stock code is that office's stock. */
export function guessMapping(headers, offices = []) {
  const codes = new Set(offices.filter((o) => o.StockCode).map((o) => String(o.StockCode).toUpperCase()));
  const used = new Set();
  return headers.map((raw) => {
    const code = String(raw ?? "").trim().toUpperCase();
    if (codes.has(code)) return `stock:${code}`;
    const h = normHeader(raw);
    const rule = RULES.find(([, test]) => test(h));
    if (!rule || used.has(rule[0])) return "ignore";
    used.add(rule[0]);
    return rule[0];
  });
}

/** "₹ 41,990.00" → "41990.00"; blank → null (keep the stored value). Anything else travels as typed for the server to judge. */
export function cleanMoney(cell) {
  const s = cellText(cell).replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
  return s === "" ? null : s;
}

/** A stock cell: whole numbers go as numbers, blanks are left out, anything else as typed (the server reports bad_stock). */
export function cleanQty(cell) {
  const s = cellText(cell).replace(/,/g, "");
  if (s === "") return undefined;
  return /^\d+(\.0+)?$/.test(s) ? Number(s) : s;
}

/** Sheet rows → import rows. Fully blank rows are dropped; RowNo stays the data row number (1 = first under the heading). */
export function buildRows(rows, mapping) {
  const out = [];
  rows.forEach((cells, i) => {
    if (cells.every((c) => cellText(c) === "")) return;
    const row = { RowNo: i + 1, Code: "" };
    const stock = {};
    mapping.forEach((target, j) => {
      const v = cells[j];
      if (target === "Code") row.Code = cellText(v).toUpperCase();
      else if (target === "Name") row.Name = cellText(v) || null;
      else if (TEXT.includes(target)) { const t = cellText(v); if (t) row[target] = t; }
      else if (MONEY.includes(target)) { const m = cleanMoney(v); if (m != null) row[target] = m; }
      else if (target.startsWith("stock:")) { const q = cleanQty(v); if (q !== undefined) stock[target.slice(6)] = q; }
    });
    if (Object.keys(stock).length) row.Stock = stock;
    out.push(row);
  });
  return out;
}

// sp_ImportProducts' RS2 reasons, in words.
export const REASONS = {
  no_code: "No model number",
  bad_code: "Model number too long, or Excel turned it into 1.2E+10 (format the column as text)",
  bad_number: "Price, MRP or incentive is not a number of 0 or more",
  repeated: "Same model again in the sheet (the later row was used)",
  name_taken: "A new model whose name another product already has",
  bad_stock: "Saved, but a stock cell was not a whole number",
};
