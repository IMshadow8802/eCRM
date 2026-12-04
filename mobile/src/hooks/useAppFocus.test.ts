import { AppState } from "react-native";
import { renderHook } from "@testing-library/react-native";
import { focusManager } from "@tanstack/react-query";

import { useAppFocus } from "./useAppFocus";

let appState = "active";
let listeners: Record<string, ((s?: string) => void)[]> = {};
const emit = (type: string, value?: string) => {
  if (type === "change" && value) appState = value;
  (listeners[type] ?? []).forEach((fn) => fn(value));
};

beforeEach(() => {
  appState = "active";
  listeners = {};
  Object.defineProperty(AppState, "currentState", { get: () => appState, configurable: true });
  jest.spyOn(AppState, "addEventListener").mockImplementation((type, fn) => {
    (listeners[type] ??= []).push(fn as (s?: string) => void);
    return { remove: () => { listeners[type] = (listeners[type] ?? []).filter((l) => l !== fn); } } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => focusManager.setFocused(undefined));

it("follows background / active", async () => {
  await renderHook(() => useAppFocus());
  expect(focusManager.isFocused()).toBe(true);
  emit("change", "background");
  expect(focusManager.isFocused()).toBe(false);
  emit("change", "active");
  expect(focusManager.isFocused()).toBe(true);
});

it("a dropped 'active' change is recovered when the window regains focus (regression: every poll stopped after the re-sign-in dialog)", async () => {
  await renderHook(() => useAppFocus());
  emit("change", "background");
  // Android resumed, but its "active" change never reached JS; the window then regains focus.
  emit("focus");
  expect(focusManager.isFocused()).toBe(true);
});

it("a window losing focus (a dialog opening over the screen) does not stop polling", async () => {
  await renderHook(() => useAppFocus());
  emit("blur");
  expect(focusManager.isFocused()).toBe(true);
});

it("mount reads the current state, and unmount stops listening", async () => {
  appState = "background";
  const { unmount } = await renderHook(() => useAppFocus());
  expect(focusManager.isFocused()).toBe(false);
  await unmount();
  expect(listeners.change).toEqual([]);
  expect(listeners.focus).toEqual([]);
});

it("on web it leaves React Query's own browser focus handling alone", async () => {
  const { Platform } = jest.requireActual<typeof import("react-native")>("react-native");
  const os = Platform.OS;
  Object.defineProperty(Platform, "OS", { get: () => "web", configurable: true });
  try {
    await renderHook(() => useAppFocus());
    expect(listeners.change).toBeUndefined();
  } finally {
    Object.defineProperty(Platform, "OS", { get: () => os, configurable: true });
  }
});
