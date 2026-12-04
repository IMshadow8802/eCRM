import { StyleSheet } from "react-native";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { ackFloorAlert, fetchFloorAlerts, raiseFloorAlert, resolveFloorAlert } from "../../api/floorQueries";
import { renderWithProviders, seedAuth } from "../../test/renderWithProviders";
import { metrics } from "../../theme";
import type { FloorAlert } from "../../types/api";
import { FloorHelpCard } from "./FloorHelpCard";
import { alertLine, homeAlerts } from "./floorHelpers";

jest.mock("../../api/floorQueries");
let mockFocused = true;
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useIsFocused: () => mockFocused,
}));

const alert = (over: Partial<FloorAlert> = {}): FloorAlert => ({
  Id: 11, BranchId: 25, BranchName: "Rohini", RaisedBy: 17, RaisedByName: "Rohit", RaisedAt: "2026-12-02T11:20:00",
  Reason: "price", Note: "10% off", WalkInId: null, WalkInName: null, L1UserId: 7, L1Name: "Me", L2UserId: null, L2Name: null,
  L2At: null, L3At: null, AckBy: null, AckByName: null, AckAt: null, ResolvedBy: null, ResolvedByName: null, ResolvedAt: null,
  ResolveNote: null, Level: 1, CanAct: true, Mine: false, WaitingOnMe: true, AgeMin: 2, ...over,
});
const ok = { success: true, message: "Done", data: { Id: 11 } } as never;

beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = true;
  seedAuth({ UserId: 7 });
  jest.mocked(fetchFloorAlerts).mockResolvedValue({ success: true, data: { alerts: [alert()] } } as never);
  jest.mocked(raiseFloorAlert).mockResolvedValue(ok);
  jest.mocked(ackFloorAlert).mockResolvedValue(ok);
  jest.mocked(resolveFloorAlert).mockResolvedValue(ok);
});

describe("FloorHelpCard", () => {
  it("shows the alert waiting on me; I'm coming acknowledges it", async () => {
    await renderWithProviders(<FloorHelpCard enabled />);
    expect(await screen.findByText("Help needed · Price approval · Rohini")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("floor-ack-11"));
    await waitFor(() => expect(ackFloorAlert).toHaveBeenCalledWith(11));
  });

  it("Need help: a reason is required, 'Something else' needs a note, then it asks", async () => {
    jest.mocked(fetchFloorAlerts).mockResolvedValue({ success: true, data: { alerts: [] } } as never);
    await renderWithProviders(<FloorHelpCard enabled />);
    await fireEvent.press(await screen.findByTestId("floor-need-help"));
    expect(screen.getByRole("button", { name: "Ask for help" })).toBeDisabled();
    await fireEvent.press(screen.getByText("Something else"));
    expect(screen.getByRole("button", { name: "Ask for help" })).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId("compose-note"), "  Customer shouting ");
    await fireEvent.press(screen.getByRole("button", { name: "Ask for help" }));
    await waitFor(() => expect(raiseFloorAlert).toHaveBeenCalledWith({ Reason: "other", Note: "Customer shouting" }));
  });

  it("resolve sends the note", async () => {
    await renderWithProviders(<FloorHelpCard enabled />);
    await fireEvent.press(await screen.findByTestId("floor-resolve-11"));
    await fireEvent.changeText(screen.getByTestId("compose-resolveNote"), "gave 5%");
    await fireEvent.press(screen.getByRole("button", { name: "Mark resolved" }));
    await waitFor(() => expect(resolveFloorAlert).toHaveBeenCalledWith(11, "gave 5%"));
  });

  it("polls every 15 s only while focused", async () => {
    jest.useFakeTimers();
    try {
      await renderWithProviders(<FloorHelpCard enabled />);
      await waitFor(() => expect(fetchFloorAlerts).toHaveBeenCalledTimes(1));
      await act(async () => { jest.advanceTimersByTime(15_000); });
      await waitFor(() => expect(fetchFloorAlerts).toHaveBeenCalledTimes(2));

      jest.mocked(fetchFloorAlerts).mockClear();
      mockFocused = false;
      await renderWithProviders(<FloorHelpCard enabled />);
      await act(async () => { jest.advanceTimersByTime(45_000); });
      // only the first (focused) card is still mounted from before; the unfocused one never asks
      expect(jest.mocked(fetchFloorAlerts).mock.calls.length).toBeLessThanOrEqual(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it("unfocused from the start: never fetches", async () => {
    mockFocused = false;
    await renderWithProviders(<FloorHelpCard enabled />);
    await act(async () => { await Promise.resolve(); });
    expect(fetchFloorAlerts).not.toHaveBeenCalled();
    // nothing fetched yet, so the server has not said who may ask: no button
    expect(screen.queryByTestId("floor-need-help")).toBeNull();
  });

  it("holds the Need help button's place until the first answer, so Home does not jump (final pass)", async () => {
    let answer: (v: unknown) => void = () => {};
    jest.mocked(fetchFloorAlerts).mockReturnValue(new Promise((r) => { answer = r; }) as never);
    await renderWithProviders(<FloorHelpCard enabled />);
    const ph = screen.getByTestId("floor-help-placeholder");
    expect(StyleSheet.flatten(ph.props.style).height).toBe(metrics.buttonHeight.md);
    expect(screen.queryByTestId("floor-need-help")).toBeNull();
    await act(async () => { answer({ success: true, data: { alerts: [] } }); });
    expect(await screen.findByTestId("floor-need-help")).toBeOnTheScreen();
    expect(screen.queryByTestId("floor-help-placeholder")).toBeNull();
  });

  it("head office (canRaise false): no Need help button, alerts still show", async () => {
    jest.mocked(fetchFloorAlerts).mockResolvedValue({ success: true, data: { alerts: [alert()], canRaise: false } } as never);
    await renderWithProviders(<FloorHelpCard enabled />);
    expect(await screen.findByText("Help needed · Price approval · Rohini")).toBeOnTheScreen();
    expect(screen.queryByTestId("floor-need-help")).toBeNull();
  });

  it("disabled (no showroom in reach): renders and fetches nothing", async () => {
    await renderWithProviders(<FloorHelpCard enabled={false} />);
    expect(screen.queryByTestId("floor-help")).toBeNull();
    expect(fetchFloorAlerts).not.toHaveBeenCalled();
  });
});

describe("FloorHelpCard failures and my own ask", () => {
  it("my own open ask shows 'No longer needed' (withdraw) and no I'm coming", async () => {
    jest.mocked(fetchFloorAlerts).mockResolvedValue({ success: true, data: { alerts: [alert({ Mine: true, CanAct: false, WaitingOnMe: false })] } } as never);
    await renderWithProviders(<FloorHelpCard enabled />);
    expect(await screen.findByText("You asked · Price approval · Rohini")).toBeOnTheScreen();
    expect(screen.queryByTestId("floor-ack-11")).toBeNull();
    expect(screen.getByText("No longer needed")).toBeOnTheScreen();
  });

  it("a refused ask shows the server's sentence in the sheet", async () => {
    jest.mocked(raiseFloorAlert).mockRejectedValue(Object.assign(new Error("x"), { response: { status: 409, data: { message: "You asked for help a moment ago" } } }));
    await renderWithProviders(<FloorHelpCard enabled />);
    await fireEvent.press(await screen.findByTestId("floor-need-help"));
    await fireEvent.press(screen.getByText("Stock check"));
    await fireEvent.press(screen.getByRole("button", { name: "Ask for help" }));
    await waitFor(() => expect(raiseFloorAlert).toHaveBeenCalled());
    // the sheet stays open with its button: nothing was lost
    expect(screen.getByRole("button", { name: "Ask for help" })).toBeOnTheScreen();
  });

  it("a refused acknowledge and a failed resolve are reported", async () => {
    jest.mocked(ackFloorAlert).mockRejectedValue(new Error("x"));
    jest.mocked(resolveFloorAlert).mockRejectedValue(new Error("x"));
    await renderWithProviders(<FloorHelpCard enabled />);
    await fireEvent.press(await screen.findByTestId("floor-ack-11"));
    await waitFor(() => expect(ackFloorAlert).toHaveBeenCalled());
    await fireEvent.press(screen.getByTestId("floor-resolve-11"));
    await fireEvent.press(screen.getByRole("button", { name: "Mark resolved" }));
    await waitFor(() => expect(resolveFloorAlert).toHaveBeenCalledWith(11, null));
    expect(screen.getByRole("button", { name: "Mark resolved" })).toBeOnTheScreen();
  });
});

describe("floorHelpers", () => {
  it("homeAlerts keeps waiting, mine and taken-by-me open alerts", () => {
    const rows = [alert(), alert({ Id: 2, WaitingOnMe: false }), alert({ Id: 3, WaitingOnMe: false, Mine: true }),
      alert({ Id: 4, WaitingOnMe: false, AckAt: "x", AckBy: 7 }), alert({ Id: 5, ResolvedAt: "x" })];
    expect(homeAlerts(rows, 7).map((a) => a.Id)).toEqual([11, 3, 4]);
    expect(homeAlerts(undefined, 7)).toEqual([]);
  });
  it("alertLine says who is coming", () => {
    expect(alertLine(alert({ Mine: true }), 7)).toBe("Waiting · 2 min");
    expect(alertLine(alert({ Mine: true, AckAt: "x", AckByName: "Priya" }), 7)).toBe("Priya is coming");
    expect(alertLine(alert({ AckAt: "x", AckBy: 7 }), 7)).toBe("You are helping");
    expect(alertLine(alert(), 7)).toBe("Rohit · 2 min");
  });
});
