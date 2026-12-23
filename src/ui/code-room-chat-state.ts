import { roomChatCapacity, type RoomMessage, type RoomView } from "../core/code-room.ts";

type Place = { path: string; line: number };
type Outgoing = { text: string; nonce: string } & Partial<Place>;

// Owned by the live session, not by the drawer. Neither a remount nor a change of
// file should discard a draft, reset the read cursor or replay an uncertain send.
export class RoomChatState {
  available = false;
  open = false;
  messages: RoomMessage[] = [];
  unread = 0;
  anchor: { id: string; offset: number } | undefined;
  draft = "";
  place: Place | undefined;
  sending = false;
  error = "";
  #nonce = crypto.randomUUID();
  #read = 0;
  #changed: () => void;
  constructor(changed: () => void) {
    this.#changed = changed;
  }
  request() {
    return this.available ? { chatAfter: this.messages.at(-1)?.id ?? 0 } : {};
  }
  receive(view: RoomView, available?: boolean) {
    this.available = !!available;
    if (!view.chat?.length) return;
    const after = this.messages.at(-1)?.id ?? 0;
    this.messages = [...this.messages, ...view.chat.filter((m) => m.id > after)].slice(-roomChatCapacity);
    this.unread = this.messages.filter((m) => m.key !== view.key && m.id > this.#read).length;
  }
  toggle() {
    this.open = !this.open;
    this.#changed();
  }
  read() {
    this.#read = this.messages.at(-1)?.id ?? 0;
    if (!this.unread) return;
    this.unread = 0;
    this.#changed();
  }
  edit(text: string, place: Place | undefined) {
    if (this.sending) return;
    if (this.error) this.#nonce = crypto.randomUUID();
    this.error = "";
    this.draft = text;
    this.place = place && { ...place };
  }
  async send(post: (outgoing: Outgoing) => Promise<void>) {
    if (this.sending || !this.draft.trim()) return;
    this.sending = true;
    this.error = "";
    this.#changed();
    try {
      // Retry an unchanged draft with the same nonce after a lost response.
      // Let sync supply the echo in order, including any intervening messages.
      await post({ text: this.draft, nonce: this.#nonce, ...this.place });
      this.#nonce = crypto.randomUUID();
      this.draft = "";
      this.place = undefined;
      this.anchor = undefined;
    } catch (error) {
      this.error = `Send not confirmed. ${String(error)}`;
    } finally {
      this.sending = false;
      this.#changed();
    }
  }
}
