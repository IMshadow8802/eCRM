// src/utils/productImport.js
//
// Cleans one chunk of price-list rows for sp_ImportProducts (163). Pure. The web
// reads the sheet; this is the trust boundary, so every row passes here again
// (twin of callingImport.js). A row this file refuses never reaches SQL and comes
// back with the same Reason words the procedure uses.

const MAX_CHUNK = 500;
const MAX_STOCK_COLS = 200;

const text = (v, n) => {
  const s = v == null ? "" : String(v).trim();
  return s ? s.slice(0, n) : null;
};

// Upper-case model code, or { reason }. "8806094.0" is a whole number Excel stored as
// a float; "8.80609E+12" already lost its digits in the file, so it is refused.
function cleanCode(v) {
  let s = v == null ? "" : String(v).trim().toUpperCase();
  if (!s) return { reason: "no_code" };
  if (/^\d+(\.\d+)?E[+-]?\d+$/.test(s)) return { reason: "bad_code" };
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, "");
  return s.length > 50 ? { reason: "bad_code" } : { code: s };
}

// A money cell: undefined = left out (keep the stored value), a number >= 0, or NaN = bad.
function cleanMoney(v) {
  if (v == null || String(v).trim() === "") return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

// Stock: { CODE: qty }. Keys are trimmed and upper-cased; a blank cell is dropped; a
// non-whole cell travels as text so the procedure reports it as bad_stock.
function cleanStock(stock) {
  if (!stock || typeof stock !== "object" || Array.isArray(stock)) return null;
  const out = {};
  for (const [k, v] of Object.entries(stock)) {
    if (Object.keys(out).length >= MAX_STOCK_COLS) break;
    const key = text(k, 30)?.toUpperCase();
    if (!key || v == null || String(v).trim() === "") continue;
    const n = Number(String(v).trim());
    out[key] = Number.isInteger(n) && n >= 0 ? n : String(v).trim().slice(0, 20);
  }
  return Object.keys(out).length ? out : null;
}

/** rows -> { rows: cleaned for the procedure, skipped: [{ RowNo, Code, Reason }] }. */
function cleanRows(rows = []) {
  const out = [];
  const skipped = [];
  rows.forEach((r, i) => {
    const n = Number(r?.RowNo);
    const RowNo = Number.isInteger(n) && n > 0 ? n : i + 1;
    const { code, reason } = cleanCode(r?.Code);
    if (reason) return skipped.push({ RowNo, Code: text(r?.Code, 50), Reason: reason });
    const money = { Price: cleanMoney(r.Price), MRP: cleanMoney(r.MRP), Incentive: cleanMoney(r.Incentive) };
    if (Object.values(money).some(Number.isNaN)) return skipped.push({ RowNo, Code: code, Reason: "bad_number" });
    const row = { RowNo, Code: code, Name: text(r.Name, 200) };
    // 167: brand / category names; a blank cell is left out (keeps the stored one)
    const Brand = text(r.Brand, 200);
    const Category = text(r.Category, 200);
    for (const [k, v] of Object.entries(money)) if (v !== undefined) row[k] = v;
    const Stock = cleanStock(r.Stock);
    if (Stock) row.Stock = Stock;
    if (Brand) row.Brand = Brand;
    if (Category) row.Category = Category;
    return out.push(row);
  });
  return { rows: out, skipped };
}

module.exports = { cleanRows, cleanCode, cleanMoney, cleanStock, MAX_CHUNK };
