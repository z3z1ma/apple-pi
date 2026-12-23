import { roomPageSize, type RoomView } from "../core/code-room.ts";

type Page = NonNullable<RoomView["catalog"]>;
const increment = roomPageSize * 20;

// Browse is an immutable, ordered snapshot, not the much smaller set of live
// drafts. Never advance the offset for a path learned from presence or sync.
export class RoomCatalog {
  paths: string[] = [];
  total: number | undefined;
  limit = increment;

  get complete() {
    return this.paths.length === this.total;
  }

  async read(fetch: (offset: number) => Promise<Page>, current: () => boolean, append: (paths: string[]) => void) {
    while (current() && !this.complete && this.paths.length < this.limit) {
      const offset = this.paths.length;
      const { paths, total } = await fetch(offset);
      if (!current()) return;
      if ((this.total !== undefined && total !== this.total) || paths.length !== Math.min(roomPageSize, total - offset))
        throw new Error("Incomplete shared file list.");
      append(paths);
      this.paths.push(...paths);
      this.total = total;
    }
  }

  more() {
    this.limit += increment;
  }
}
