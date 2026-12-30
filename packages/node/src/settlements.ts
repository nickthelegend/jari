/** Public lookup keys for the team's testnet deployment. No signing or wallet access. */
import { resolve } from "node:path";
import { advanceArchive, packagedArchive, validArchive, type Archive, type Jari } from "@jari/sdk";
import type { Say } from "./desk.js";
import { localDir, readJson, writeJson } from "./files.js";

export class SettlementStore {
  private current: Archive | null;
  private running = false;

  constructor(private c: Jari, private say: Say, private file = resolve(localDir(), "node/settlements.json")) {
    this.current = packagedArchive(c);
    try {
      const disk = readJson<unknown>(file);
      if (disk === null) return;
      if (!validArchive(c, disk)) throw new Error("The saved list is invalid for this deployment.");
      if (!this.current || (disk.through > this.current.through && disk.from <= this.current.from)) this.current = disk;
    } catch {
      say({ kind: "trouble", text: "Could not use the saved settlement list for this deployment." });
    }
  }

  get archive() { return this.current; }

  async refresh() {
    if (this.running) return;
    this.running = true;
    try {
      const next = await advanceArchive(this.c, this.current);
      if (next === this.current) return;
      // writeJson renames the completed file. Publish only after that succeeds.
      writeJson(this.file, next);
      this.current = next;
    } catch (e) {
      const reason = e instanceof Error ? e.message.split(/[\r\n]/)[0] : "The scan failed.";
      this.say({ kind: "trouble", text: `Could not update settlements. ${reason} Will retry in 30 minutes.` });
    } finally {
      this.running = false;
    }
  }
}
