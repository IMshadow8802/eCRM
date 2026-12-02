import { useEffect } from "react";
import { AppState, Platform, type AppStateStatus } from "react-native";
import { focusManager } from "@tanstack/react-query";

/**
 * Drives React Query's focusManager from the app's real state (its default is
 * browser-only and does nothing on native). Every refetchInterval in the app
 * only fires while focusManager says "focused".
 *
 * "change" alone is not enough. On Android the "active" change is sent from
 * onHostResume and dropped silently when the React instance is not ready at that
 * moment (AppStateModule.sendEvent), and nothing ever re-sends it: focus then stays
 * false and every poll on every screen stops while the app is plainly in use. Seen
 * live 2026-12-02 after a re-sign-in dialog. So the window-focus event (Android:
 * a dialog closing, the app coming back) also re-reads the state, and so does
 * mount. A window losing focus (a dialog opening) is not "unfocused": the screen
 * underneath is still on show.
 */
export function useAppFocus(): void {
  useEffect(() => {
    if (Platform.OS === "web") return undefined;
    const sync = (status: AppStateStatus = AppState.currentState) => focusManager.setFocused(status !== "background");
    sync();
    const change = AppState.addEventListener("change", sync);
    const regained = AppState.addEventListener("focus", () => sync("active"));
    return () => {
      change.remove();
      regained.remove();
    };
  }, []);
}
