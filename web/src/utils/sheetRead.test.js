import { describe, expect, it, vi } from "vitest";

import { CHUNK, cellText, chunks, normHeader, parseCsv, readSheet } from "./sheetRead";

const readXlsx = vi.fn();
vi.mock("read-excel-file/browser", () => ({ readSheet: (...a) => readXlsx(...a) }));

// jsdom's File has no text(); a browser's does.
const csvFile = (text, name) => Object.assign(new File([text], name), { text: async () => text });

// Moved from CallingLists/sheetParse.test.js with the code (shop-floor phase 1).
describe("sheetRead", () => {
  it("parses quoted CSV with commas, quotes and newlines inside a field", () => {
    expect(parseCsv('﻿Name,Mobile\r\n"Shah, R ""Raju""","98250\n12345"\r\n\r\n')).toEqual([["Name", "Mobile"], ['Shah, R "Raju"', "98250\n12345"]]);
  });

  it("parses plain LF CSV and a last line without a newline", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("")).toEqual([]);
  });

  it("chunks by 500", () => expect(chunks(Array.from({ length: 1201 }, (_, i) => ({ RowNo: i }))).map((c) => c.length)).toEqual([500, 500, 201]));

  it("reads a CSV file through the CSV parser", async () => {
    const file = csvFile("Name,Mobile\nA,9825012345\n", "list.csv");
    expect(await readSheet(file)).toEqual({ headers: ["Name", "Mobile"], rows: [["A", "9825012345"]], first: ["Name", "Mobile"] });
  });

  it("reads an xlsx through read-excel-file, cells as trimmed strings", async () => {
    readXlsx.mockResolvedValueOnce([[" Name ", null, "Joined"], ["A", 9825012345, new Date(2026, 1, 3)], ["B", true, null], [null, null, null]]);
    const file = new File(["x"], "list.xlsx");
    expect(await readSheet(file)).toEqual({ headers: ["Name", "Column 2", "Joined"], rows: [["A", "9825012345", "2026-02-03"], ["B", "true", ""]], first: ["Name", "", "Joined"] });
  });

  it("an empty file has no headers and no rows", async () => {
    expect(await readSheet(csvFile("", "e.csv"))).toEqual({ headers: [], rows: [], first: [] });
  });

  it("normalises a heading and a cell", () => {
    expect(normHeader(" Mobile No. ")).toBe("mobile no");
    expect(normHeader(null)).toBe("");
    expect([cellText(null), cellText(" x "), cellText(new Date(2026, 0, 5))]).toEqual(["", "x", "2026-01-05"]);
    expect(CHUNK).toBe(500);
  });

  it("reads a file typed text/csv whatever its name", async () => {
    const file = Object.assign(new File(["a\n1"], "export", { type: "text/csv" }), { text: async () => "a\n1" });
    expect((await readSheet(file)).rows).toEqual([["1"]]);
  });
});
