export type PanePhase = "loading" | "slow" | "loaded" | "error";
export type ExternalState = "idle" | "opening" | "opened" | "failed";
export interface PaneState {
  providerId: string;
  visit: number;
  phase: PanePhase;
  origin: string | null;
  observed: boolean;
  popupRequested: boolean;
  external: ExternalState;
}

type PaneEvent =
  | { visit: number; type: "loaded" | "slow" | "error" | "popup" | "reloading" | "dismiss-popup" | "dismiss-external" }
  | { visit: number; type: "location"; origin: string | null }
  | { visit: number; type: "external"; state: ExternalState };

export function initialPane(providerId: string, visit: number): PaneState {
  return {
    providerId,
    visit,
    phase: "loading",
    origin: null,
    observed: false,
    popupRequested: false,
    external: "idle",
  };
}

export function updatePane(state: PaneState, event: PaneEvent): PaneState {
  if (state.visit !== event.visit) return state;
  switch (event.type) {
    case "loaded": return { ...state, phase: "loaded" };
    case "reloading": return { ...state, phase: "loading", popupRequested: false };
    case "error": return { ...state, phase: "error" };
    case "slow": return state.phase === "loading" ? { ...state, phase: "slow" } : state;
    case "location": return { ...state, origin: event.origin, observed: true };
    case "popup": return { ...state, popupRequested: true };
    case "dismiss-popup": return { ...state, popupRequested: false };
    case "dismiss-external": return state.external === "opening" ? state : { ...state, external: "idle" };
    case "external": return { ...state, external: event.state };
  }
}

export function paneStatus(state: PaneState, providerOrigin: string): {
  tone: "neutral" | "warning" | "error";
  title: string;
  detail: string;
} {
  const errorNote = state.phase === "error" ? " The page also reported a load error." : "";
  if (state.origin && state.origin !== providerOrigin) return {
    tone: "warning",
    title: "Different origin",
    detail: "A different origin was observed. Review the destination; this shell does not enforce a native navigation veto." + errorNote,
  };
  if (state.observed && !state.origin) return {
    tone: "warning",
    title: "Unverified destination",
    detail: "The reported location is unverified. Restart the provider or use its approved home." + errorNote,
  };
  if (state.phase === "error") return {
    tone: "error",
    title: "Unable to load",
    detail: "The embedded page reported a load error. Restart this provider or open its approved home.",
  };
  if (state.phase === "slow") return {
    tone: "warning",
    title: "Still loading",
    detail: "The provider page has not reported completion yet. Try again or open its approved destination in your browser.",
  };
  if (state.phase === "loaded") return {
    tone: "neutral",
    title: "Page loaded",
    detail: state.origin ? "The page reported load completion. Sign-in and agent availability are not verified." : "Page load reported; current destination and sign-in are not verified.",
  };
  return {
    tone: "neutral",
    title: "Loading provider",
    detail: "Waiting for the embedded page to report its location and load state.",
  };
}

/** A reported but invalid origin must never be shown as the approved launch root. */
export function displayOrigin(state: PaneState, providerOrigin: string): {label: string; value: string} {
  return state.observed
    ? {label: "Observed origin", value: state.origin ?? "Unavailable"}
    : {label: "Launch origin", value: providerOrigin};
}
