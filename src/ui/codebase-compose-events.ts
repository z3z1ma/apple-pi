export const COMPOSER_REVEAL = "codebase-composer-reveal";
export const COMPOSER_DISMISS = "codebase-composer-dismiss";

export function revealCodebaseComposer(focus = false) {
  if (!document.querySelector(".codebase-compose-launcher")) return false;
  dispatchEvent(new CustomEvent(COMPOSER_REVEAL, { detail: focus }));
  return true;
}

export function dismissCodebaseComposer() {
  if (!document.querySelector(".codebase-compose-dock:not([hidden])")) return false;
  dispatchEvent(new Event(COMPOSER_DISMISS));
  return true;
}
