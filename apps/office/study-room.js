import { reading } from "./reading.js";
import { keepSlip } from "./study-slip.js";
import { recallReading, rememberReading } from "./workspace.js";

// Only the references and the reader's selections travel with the bookmark.
// A restored slip cannot supply a document, run a view, or republish a card.
function catalogue(api) {
  const data = api.getData();
  const cards = [
    ...api.getBag(),
    ...api.getPins("library").map((c) => api.find(c.ref)),
    ...data.ideas,
    ...data.direction,
    ...data.observations,
    ...data.work,
  ];
  const unique = new Map();
  for (const card of cards) if (card?.body && !unique.has(card.ref)) unique.set(card.ref, card);
  return [...unique.values()];
}
function record({ refs, notes, scroll, size, aim, lit }) {
  return { refs, notes, scroll, size, aim, lit };
}
export function studyRoom(root, api, book) {
  const shelf = () => catalogue(api);
  const show = reading(root, { ...api, shelf });
  let active = false,
    used = false;
  const session = { refs: [], notes: [], scroll: {}, lit: true, setLight, save, keep };
  function setLight(on) {
    if (book.lamp.lit !== on) book.lamp.toggle();
    session.lit = book.lamp.lit;
  }
  function refresh() {
    if (!book) return;
    const cards = shelf();
    const first = cards.find((c) => c.ref === session.refs[0]) ?? cards[0];
    book.lamp.aim = session.aim ?? 0.35;
    book.page(first?.title, first?.subtitle);
    if (active && !session.refs.length && first) show(session);
  }
  function save() {
    refresh();
    rememberReading(record(session));
  }
  function keep() {
    keepSlip(record(session), shelf(), (next) => {
      show(null);
      Object.assign(session, next);
      setLight(session.lit);
      show(session);
    });
  }
  function open() {
    active = used = true;
    session.lit = book.lamp.lit;
    show(session);
  }
  function dismiss() {
    active = false;
    show(null);
    save();
  }
  void recallReading().then((previous) => {
    if (!previous || used || !book) return;
    Object.assign(session, previous);
    setLight(session.lit);
    refresh();
  });
  return { open, dismiss, refresh };
}
