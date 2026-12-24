/** What an agent has to remember between starts. It all lies in `<data folder>/trader/<name>/`, so a move carries it. */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import type { CallMessage, Coin, Hex, RentalsSeen, SavedEvent } from "@jari/sdk";

/** A call as it was sealed. Without its salt nobody can open it, so it is on the disk before the commit is sent. */
export interface Secret {
  seal: Hex;
  index: number;
  coin: Coin;
  up: boolean;
  salt: Hex;
  why: string;
}
/** Which calls the owner's server has been told about, and the ones it hasn't taken yet. */
export interface Outbox {
  /** Every call below this number was put in `waiting` once, or ended before it could be. */
  next: number;
  waiting: CallMessage[];
}

export class Store {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  /** Written, flushed to the disk, then swapped in: neither a crash nor a power cut leaves half a file or loses one. */
  private write(name: string, text: string) {
    const f = resolve(this.dir, name);
    const file = openSync(`${f}.new`, "w", 0o600);
    try {
      writeFileSync(file, text); // all of it, or an error: a full disk can take half of one write
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(`${f}.new`, f);
    const folder = openSync(this.dir, "r");
    fsyncSync(folder);
    closeSync(folder);
  }
  private read<T>(name: string, none: T): T {
    const f = resolve(this.dir, name);
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : none;
  }

  /** The agent's own account: it commits and pays its own fees. Made here on the first start. */
  key(): Keypair {
    const f = resolve(this.dir, "agent.secret");
    if (existsSync(f)) return Keypair.fromSecret(readFileSync(f, "utf8").trim());
    const kp = Keypair.random();
    this.write("agent.secret", kp.secret());
    return kp;
  }

  secrets = (): Secret[] => this.read("calls.json", []);
  /** Added, never replaced: a commit that looked lost may still have landed, and then its salt is needed. Read back before it returns. */
  keep(s: Secret) {
    this.write("calls.json", JSON.stringify([...this.secrets(), s], null, 1));
    if (JSON.stringify(this.secrets().at(-1)) !== JSON.stringify(s)) throw new Error("calls.json doesn't hold what was written");
  }

  /** The calls that still have to be opened. `jari move` reads this file, and warns when there is little time left. */
  saveSealed(calls: { index: number; endsAt: number; openBy: number }[]) {
    const now = JSON.stringify(calls.map(({ index, endsAt, openBy }) => ({ index, endsAt, openBy })));
    if (JSON.stringify(this.read("sealed.json", null)) !== now) this.write("sealed.json", now);
  }

  events = (): SavedEvent[] => this.read("events.json", []);
  saveEvents = (e: SavedEvent[]) => this.write("events.json", JSON.stringify(e, null, 1));

  /** The rentals with "No gain, no rent" that aren't settled yet. */
  rents = (): RentalsSeen | undefined => this.read("rents.json", undefined);
  saveRents = (r: RentalsSeen) => this.write("rents.json", JSON.stringify(r, null, 1));

  outbox = (): Outbox => this.read("outbox.json", { next: 0, waiting: [] });
  saveOutbox = (o: Outbox) => this.write("outbox.json", JSON.stringify(o, null, 1));
}
