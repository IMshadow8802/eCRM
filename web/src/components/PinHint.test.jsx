import { describe, it, expect, beforeEach, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import renderWithProviders from "../test/renderWithProviders";
import useAuthStore from "../stores/useAuthStore";

const postMock = vi.fn();
vi.mock("../utils/axiosConfig", () => ({ __esModule: true, apiClient: { post: (...a) => postMock(...a) } }));

import PinHint, { matchText } from "./PinHint";

const SHOP_FLOOR = [{ menuid: 9, parentid: 0, description: "Walk-ins", route: "/sales/walk-ins", permissions: { canView: true } }];
const reply = (stores) => ({ data: { success: true, data: { stores } } });
const ROHINI = { BranchId: 25, BranchName: "EP Rohini", MatchLen: 6, DistanceKm: 0, Rnk: 1 };
const PITAM = { BranchId: 21, BranchName: "EP Pitampura", MatchLen: 3, DistanceKm: 2.3, Rnk: 2 };

beforeEach(() => {
  postMock.mockReset();
  useAuthStore.setState({ isAuthenticated: true, menuRights: SHOP_FLOOR });
});

describe("matchText", () => {
  it("says same PIN, a PIN area, or nothing", () => {
    expect(matchText({ MatchLen: 6 }, "110085")).toBe("same PIN");
    expect(matchText({ MatchLen: 4 }, "110086")).toBe("PIN area 1100xx");
    expect(matchText({ MatchLen: 0 }, "110086")).toBeNull();
  });
});

describe("PinHint", () => {
  it("regression: the pin stays beside the text (no wrap), so it never sits alone on its own row", async () => {
    postMock.mockResolvedValue(reply([ROHINI, PITAM]));
    renderWithProviders(<PinHint pincode="110085" onUse={() => {}} />);
    const hint = await screen.findByTestId("pin-hint");
    expect(getComputedStyle(hint).flexWrap).not.toBe("wrap");
    expect(hint.querySelector("svg").style.flexShrink).toBe("0");
  });

  it("shows the nearest showroom with why, alternates with km, and Use picks it", async () => {
    postMock.mockResolvedValue(reply([ROHINI, PITAM]));
    const onUse = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<PinHint pincode="110085" onUse={onUse} />);
    const hint = await screen.findByTestId("pin-hint");
    expect(postMock).toHaveBeenCalledWith("/api/routing/nearest", { Pincode: "110085" });
    expect(hint).toHaveTextContent("Nearest showroom: EP Rohini (same PIN)");
    expect(hint).toHaveTextContent("EP Pitampura (≈ 2.3 km from it)");
    await user.click(screen.getByTestId("pin-hint-use"));
    expect(onUse).toHaveBeenCalledWith(ROHINI);
    await user.click(screen.getByTestId("pin-hint-use-21"));
    expect(onUse).toHaveBeenLastCalledWith(PITAM);
  });

  it("an unknown PIN shows the prefix match; no Use button when the office is already that one, or without onUse", async () => {
    postMock.mockResolvedValue(reply([{ ...ROHINI, MatchLen: 5 }]));
    const { unmount } = renderWithProviders(<PinHint pincode="110086" onUse={vi.fn()} currentId={25} />);
    expect(await screen.findByTestId("pin-hint")).toHaveTextContent("EP Rohini (PIN area 11008x)");
    expect(screen.queryByTestId("pin-hint-use")).toBeNull();
    unmount();
    postMock.mockResolvedValue(reply([{ ...ROHINI, MatchLen: 5 }, { ...PITAM, DistanceKm: null }, { ...PITAM, BranchId: 22, BranchName: "EP Narela" }]));
    renderWithProviders(<PinHint pincode="110087" />);
    const hint = await screen.findByTestId("pin-hint");
    expect(hint).toHaveTextContent("also EP Pitampura, EP Narela (≈ 2.3 km from it)");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks nothing for a partial PIN, and shows nothing when no showroom shares the area", async () => {
    postMock.mockResolvedValue(reply([]));
    const { unmount } = renderWithProviders(<PinHint pincode="1100" />);
    expect(postMock).not.toHaveBeenCalled();
    unmount();
    renderWithProviders(<PinHint pincode="560001" />);
    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(screen.queryByTestId("pin-hint")).toBeNull();
  });

  it("shows nothing and asks nothing where the shop floor is off", () => {
    useAuthStore.setState({ menuRights: [] });
    renderWithProviders(<PinHint pincode="110085" onUse={vi.fn()} />);
    expect(postMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("pin-hint")).toBeNull();
  });
});
