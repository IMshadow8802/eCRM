import { fireEvent, screen } from "@testing-library/react-native";

import { lookupModel } from "../../api/productQueries";
import { modelHit, serverError } from "../../test/fixtures";
import { makeNavigation, makeRoute, renderWithProviders } from "../../test/renderWithProviders";
import ModelLookupScreen from "./ModelLookupScreen";

jest.mock("../../api/productQueries");


const mount = () => renderWithProviders(<ModelLookupScreen navigation={makeNavigation<"ModelLookup">()} route={makeRoute("ModelLookup", undefined)} />);
const type = (q: string) => fireEvent.changeText(screen.getByTestId("model-search"), q);

it("asks nothing until two characters are typed", async () => {
  await mount();
  expect(screen.getByText("Type a model number")).toBeOnTheScreen();
  await type("U");
  expect(lookupModel).not.toHaveBeenCalled();
});

it("shows price, MRP, incentive, stock here, the nearest stores and the stock date", async () => {
  jest.mocked(lookupModel).mockResolvedValue([
    modelHit({ nearest: [{ ProductId: 1, BranchId: 9, BranchName: "EP Ashok Vihar", Kind: "store", Qty: 4, DistanceKm: 2.14, Rnk: 1 }] }),
  ]);
  await mount();
  await type("ua55");
  expect(await screen.findByText("UA55DU7700")).toBeOnTheScreen();
  expect(lookupModel).toHaveBeenCalledWith("ua55");
  for (const t of ["₹47,990", "₹64,900", "₹500", "3", "Samsung", "EP Ashok Vihar · 4 · 2.1 km", "Nearest with stock"]) expect(screen.getByText(t)).toBeOnTheScreen();
  expect(screen.getByText(/^Stock as of /)).toBeOnTheScreen();
});

it("[M15] no office has coordinates: 'Other showrooms with stock', no distance", async () => {
  jest.mocked(lookupModel).mockResolvedValue([
    modelHit({ nearest: [{ ProductId: 1, BranchId: 9, BranchName: "EP Ashok Vihar", Kind: "store", Qty: 4, DistanceKm: null, Rnk: 1 }] }),
  ]);
  await mount();
  await type("ua55");
  expect(await screen.findByText("Other showrooms with stock")).toBeOnTheScreen();
  expect(screen.getByText("EP Ashok Vihar · 4")).toBeOnTheScreen();
  expect(screen.queryByText("Nearest with stock")).toBeNull();
});

it("says when nothing matches, and when no stock sheet was ever uploaded", async () => {
  jest.mocked(lookupModel).mockResolvedValueOnce([]);
  await mount();
  await type("zz9");
  expect(await screen.findByText("No model matches")).toBeOnTheScreen();
  jest.mocked(lookupModel).mockResolvedValue([modelHit({ StockAsOf: null, HomeQty: 0, Code: null, BrandName: null, Price: null })]);
  await type("zz99");
  expect(await screen.findByText("No stock sheet uploaded yet")).toBeOnTheScreen();
});

it("a failed lookup offers a retry", async () => {
  jest.mocked(lookupModel).mockRejectedValue(serverError(500, "down"));
  await mount();
  await type("ua55");
  expect(await screen.findByText("Could not load. Try again")).toBeOnTheScreen();
  jest.mocked(lookupModel).mockResolvedValue([modelHit()]);
  await fireEvent.press(screen.getByText("Try again"));
  expect(await screen.findByText("UA55DU7700")).toBeOnTheScreen();
});
