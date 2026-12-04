import { Share } from "react-native";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { fetchDailySummary } from "../../api/reportQueries";
import { serverError } from "../../test/fixtures";
import { makeNavigation, makeRoute, renderWithProviders } from "../../test/renderWithProviders";
import SummaryScreen, { splitBold } from "./SummaryScreen";

jest.mock("../../api/reportQueries");

const mount = () =>
  renderWithProviders(<SummaryScreen navigation={makeNavigation<"Summary">()} route={makeRoute("Summary", { day: "2026-12-01" })} />);

const BODY = "*Electronic Paradise · 1 Dec*\nWalk-ins 120 · Bills 31 · ₹14.2 L";

it("shows the day's text and hands it to the share sheet", async () => {
  jest.mocked(fetchDailySummary).mockResolvedValue({ day: "2026-12-01", body: BODY, stored: true, createdAt: "2026-12-01T21:30:00" });
  const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
  await mount();
  // The markup is drawn as bold, not shown; the share sends it unchanged.
  expect(await screen.findByText("Electronic Paradise · 1 Dec")).toBeOnTheScreen();
  expect(screen.queryByText(/\*/)).toBeNull();
  expect(fetchDailySummary).toHaveBeenCalledWith({ Day: "2026-12-01" });
  expect(screen.getByTestId("summary-text").props.selectable).toBe(true);
  expect(screen.getByText(/^Sent .* long-press the text to copy$/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Share" }));
  expect(share).toHaveBeenCalledWith({ message: BODY });
});

it("a text built now says so; a share that fails says so", async () => {
  jest.mocked(fetchDailySummary).mockResolvedValue({ day: "2026-12-01", body: BODY, stored: false, createdAt: null });
  jest.spyOn(Share, "share").mockRejectedValue(new Error("No app can share"));
  await mount();
  expect(await screen.findByText("Built just now for your stores · long-press the text to copy")).toBeOnTheScreen();
  await fireEvent.press(screen.getByRole("button", { name: "Share" }));
  expect(await screen.findByText("No app can share")).toBeOnTheScreen();
});

it("an empty day and a failed load", async () => {
  jest.mocked(fetchDailySummary).mockResolvedValueOnce({ day: "2026-12-01", body: "", stored: false, createdAt: null });
  await mount();
  expect(await screen.findByText("No summary for this day")).toBeOnTheScreen();
  jest.mocked(fetchDailySummary).mockRejectedValue(serverError(403, "You do not have access to reports"));
  await mount();
  expect(await screen.findByText("You do not have access to reports")).toBeOnTheScreen();
  await fireEvent.press(screen.getByText("Try again"));
  await waitFor(() => expect(fetchDailySummary).toHaveBeenCalledTimes(3));
});

it("splitBold: *bold* segments lose their asterisks; a lone star or one across a line stays text", () => {
  expect(splitBold("*Daily summary - 1 Dec 2026*\nWalk-ins 12 · *Showrooms*: 3")).toEqual([
    { text: "Daily summary - 1 Dec 2026", bold: true },
    { text: "\nWalk-ins 12 · ", bold: false },
    { text: "Showrooms", bold: true },
    { text: ": 3", bold: false },
  ]);
  expect(splitBold("5 * 3\n*x")).toEqual([{ text: "5 * 3\n*x", bold: false }]);
  expect(splitBold("")).toEqual([]);
});
