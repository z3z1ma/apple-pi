// A phone with an attached keyboard still needs tap-to-send. Don't infer this
// from viewport width: a narrow desktop split should keep its keyboard shortcuts.
export const tapToSend =
  typeof window !== "undefined" &&
  ("ApplePiMobile" in window || window.matchMedia?.("(pointer: coarse) and (hover: none)").matches === true);
export const messageEnterHint = tapToSend ? "enter" : undefined;
