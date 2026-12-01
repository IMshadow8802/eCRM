import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import renderWithProviders from "../../test/renderWithProviders";
import { BRANCHES, mockShop } from "../../test/shopMocks";
import { server } from "../../test/mocks/server";
import { http, HttpResponse, delay } from "msw";
import ProductImportModal from "./ProductImportModal";

const mockRead = vi.fn();
vi.mock("../../utils/sheetRead", async () => ({ ...(await vi.importActual("../../utils/sheetRead")), readSheet: (...a) => mockRead(...a) }));

const sheetOf = (n) => ({
  headers: ["Model", "Price", "ROHINI"],
  rows: Array.from({ length: n }, (_, i) => [`M${i + 1}`, "100", "2"]),
  first: ["Model", "Price", "ROHINI"],
});
const pick = async (user, file = new File(["x"], "prices.xlsx")) => user.upload(screen.getByTestId("product-sheet-file"), file);

describe("ProductImportModal", () => {
  it("maps the columns, sends 500-row chunks, finishes, and shows totals, skipped rows and unknown codes", async () => {
    mockRead.mockResolvedValueOnce(sheetOf(1001));
    const cap = mockShop({
      importChunk: (b, n) => ({
        counts: { Rows: b.rows.length, NewModels: 1, PriceChanges: 0, StockRows: b.rows.length, Skipped: n === 1 ? 1 : 0 },
        skipped: n === 1 ? [{ RowNo: 4, Code: "M4", Reason: "name_taken" }] : [],
        unknownStockCodes: n === 2 ? [{ StockCode: "KARNAL", Cells: 3 }] : [],
        unknownCategories: n >= 2 ? [{ Category: "Speakers", Rows: 2 }] : [],
      }),
    });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ProductImportModal open onClose={onClose} />);
    await waitFor(() => expect(cap.fetchBranches).toBeDefined());
    await pick(user);
    expect(await screen.findByText("prices.xlsx")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("pmap-2-input")).toHaveValue("Stock at Rohini"));
    expect(screen.getByTestId("pmap-0-input")).toHaveValue("Model number");
    await user.click(screen.getByTestId("product-import-go"));
    expect(await screen.findByTestId("product-import-done")).toBeInTheDocument();
    expect(cap.startImport).toEqual({ FileName: "prices.xlsx" });
    expect(cap.calls.importChunk.map((b) => b.rows.length)).toEqual([500, 500, 1]);
    expect(cap.calls.importChunk[0]).toMatchObject({ ImportId: 12 });
    expect(cap.calls.importChunk[0].rows[0]).toEqual({ RowNo: 1, Code: "M1", Price: "100", Stock: { ROHINI: 2 } });
    expect(cap.finishImport).toEqual({ ImportId: 12, RowsRead: 1001 });
    expect(within(screen.getByTestId("pcount-Rows")).getByText("1,001")).toBeInTheDocument();
    expect(within(screen.getByTestId("skipped-table")).getByText(/name another product already has/)).toBeInTheDocument();
    expect(screen.getByTestId("unknown-codes")).toHaveTextContent("KARNAL (3)");
    expect(screen.getByTestId("unknown-categories")).toHaveTextContent("Speakers (4)");
    await user.click(screen.getByTestId("product-import-close"));
    expect(onClose).toHaveBeenCalled();
  });

  it("a sheet read before the offices arrive still maps its stock-code columns once they do (regression)", async () => {
    mockRead.mockResolvedValueOnce(sheetOf(1));
    mockShop();
    let release;
    const gate = new Promise((r) => { release = r; });
    server.use(http.post("*/api/users/fetchBranches", async () => { await gate; await delay(1); return HttpResponse.json({ success: true, data: { branches: BRANCHES } }); }));
    const user = userEvent.setup();
    renderWithProviders(<ProductImportModal open onClose={() => {}} />);
    await pick(user);
    await waitFor(() => expect(screen.getByTestId("pmap-0-input")).toHaveValue("Model number"));
    expect(screen.getByTestId("pmap-2-input")).toHaveValue("Ignore");
    release();
    await waitFor(() => expect(screen.getByTestId("pmap-2-input")).toHaveValue("Stock at Rohini"));
    expect(screen.getByTestId("pmap-1-input")).toHaveValue("Price");
  });

  it("stops at a refused chunk and Continue resends only the unsent chunks", async () => {
    mockRead.mockResolvedValueOnce(sheetOf(1200));
    const cap = mockShop({ fail: { importChunk: (_b, n) => (n === 2 ? "Another import is running — try again in a moment" : null) } });
    const user = userEvent.setup();
    renderWithProviders(<ProductImportModal open onClose={() => {}} />);
    await waitFor(() => expect(cap.fetchBranches).toBeDefined());
    await pick(user);
    await user.click(await screen.findByTestId("product-import-go"));
    expect(await screen.findByTestId("product-import-error")).toHaveTextContent(/Another import is running.*Stopped at sheet row 502/);
    expect(screen.getByTestId("import-progress")).toHaveTextContent("500 of 1,200 rows sent");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByTestId("product-import-done")).toBeInTheDocument();
    expect(cap.calls.startImport).toHaveLength(1);
    expect(cap.calls.importChunk.map((b) => b.rows[0].RowNo)).toEqual([1, 501, 501, 1001]);
  });

  it("refuses to import without a model number column, and shows a start failure", async () => {
    mockRead.mockResolvedValueOnce({ headers: ["Remarks"], rows: [["x"]], first: ["Remarks"] });
    mockShop({ fail: { startImport: { message: "You cannot import products", status: 403 } } });
    const user = userEvent.setup();
    renderWithProviders(<ProductImportModal open onClose={() => {}} />);
    await pick(user);
    expect(await screen.findByTestId("no-code")).toBeInTheDocument();
    expect(screen.getByTestId("product-import-go")).toBeDisabled();
    await user.click(screen.getByTestId("pmap-0"));
    await user.click(screen.getByTestId("pmap-0-input"));
    await user.click(await screen.findByRole("option", { name: "Model number" }));
    await user.click(screen.getByTestId("product-import-go"));
    expect(await screen.findByTestId("product-import-error")).toHaveTextContent("You cannot import products");
  });

  it("says so when the file cannot be read or is empty, and a finish failure can be retried", async () => {
    mockRead.mockRejectedValueOnce(new Error("bad zip"));
    const cap = mockShop({ fail: { finishImport: (_b, n) => (n === 1 ? "Import not found" : null) } });
    const user = userEvent.setup();
    renderWithProviders(<ProductImportModal open onClose={() => {}} />);
    await pick(user);
    expect(await screen.findByText(/Could not read this file/)).toBeInTheDocument();
    mockRead.mockResolvedValueOnce({ headers: ["Model"], rows: [], first: ["Model"] });
    await pick(user);
    expect(await screen.findByText("This sheet has no rows")).toBeInTheDocument();
    mockRead.mockResolvedValueOnce(sheetOf(2));
    await pick(user);
    await user.click(await screen.findByTestId("product-import-go"));
    expect(await screen.findByTestId("product-import-error")).toHaveTextContent("Import not found. Press Continue to finish.");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByTestId("product-import-done")).toBeInTheDocument();
    expect(cap.calls.importChunk).toHaveLength(1);
    expect(cap.calls.finishImport).toHaveLength(2);
  });
});
