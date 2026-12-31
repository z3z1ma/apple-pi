import { supportsThread } from "./threads-data.js";
import { localId } from "./workspace.js";
// Only cards created by this desk are eligible. No source text in the
// platform drag buffer, no interpreting dropped URLs or paths as requests.
export function courier(root) {
  const type = "application/x-office-card";
  let pending, destination;
  function clear() {
    destination?.classList.remove("os-drop");
    destination = pending = null;
    root.classList.remove("os-carry", "os-file-card", "os-thread-card");
  }
  function dragCard(event, card) {
    clear();
    if (!card?.ref || card.local) return event.preventDefault();
    pending = { card, token: localId() };
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(type, pending.token);
    root.classList.add("os-carry");
    root.classList.toggle("os-thread-card", supportsThread(card.ref));
    root.classList.toggle("os-file-card", card.ref.startsWith("file:"));
  }
  function target(event) {
    const button = event.target.closest(".os-dock [data-launch]");
    const id = button?.dataset.launch;
    if (["chat", "notes", "sources"].includes(id)) return button;
    if (id === "threads" && supportsThread(pending.card.ref)) return button;
    if (id === "files" && pending.card.ref.startsWith("file:")) return button;
  }
  root.addEventListener("dragstart", clear, true);
  root.ondragend = clear;
  root.ondragover = (event) => {
    if (!pending || !event.dataTransfer.types.includes(type)) return;
    destination?.classList.remove("os-drop");
    destination = target(event);
    if (!destination) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    destination.classList.add("os-drop");
  };
  root.ondrop = (event) => {
    if (!pending || event.dataTransfer.getData(type) !== pending.token) return;
    event.preventDefault();
    const button = target(event),
      card = pending.card;
    clear();
    if (button) current?.(card, button.dataset.launch);
  };
  let current;
  return {
    dragCard,
    receive(fn) {
      clear();
      current = fn;
    },
  };
}
