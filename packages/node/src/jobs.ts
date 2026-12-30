/**
 * The receipts of this owner's agents, for everybody. One line for each, in a file that only grows: a receipt that was
 * given out isn't taken back. None says what was asked or answered.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { JOBS_PAGE, signedReceipt, type JobPage, type JobReceipt, type Unused } from "@jari/sdk";
import { Refused } from "./channels.js";

type Row = { receipt: JobReceipt } | { seen: { job: string; by: string; sig: string } } | { unused: Unused & { agent: string } };

export class Jobs {
  private readonly receipts = new Map<string, JobReceipt[]>();
  private readonly byJob = new Map<string, JobReceipt>();
  private readonly unused = new Map<string, Unused & { agent: string }>();
  /** The last receipt on each limit. */
  private readonly last = new Map<string, JobReceipt>();
  constructor(
    private readonly file: string,
    private readonly market: string,
  ) {
    if (!existsSync(file)) return;
    const text = readFileSync(file, "utf8");
    // a power failure can cut the last line off: it is left out, and the next one starts on a line of its own
    if (text && !text.endsWith("\n")) appendFileSync(file, "\n");
    for (const l of text.split("\n")) {
      try {
        if (l) this.take(JSON.parse(l) as Row);
      } catch {
        /* half a line */
      }
    }
  }
  private take(r: Row) {
    if ("receipt" in r) {
      this.receipts.set(r.receipt.agent, [...(this.receipts.get(r.receipt.agent) ?? []), r.receipt]);
      this.byJob.set(r.receipt.job, r.receipt);
      if ("channel" in r.receipt.pay) this.last.set(r.receipt.pay.channel, r.receipt);
    } else if ("seen" in r) {
      const x = this.byJob.get(r.seen.job);
      if (x) x.seen = { by: r.seen.by, sig: r.seen.sig };
    } else this.unused.set(r.unused.channel, r.unused);
  }
  private write(r: Row) {
    this.take(r);
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, `${JSON.stringify(r)}\n`, { mode: 0o600 });
  }

  add(receipt: JobReceipt) {
    this.write({ receipt });
  }
  /** A limit is turned away once, not a hundred times, until it gets an answer: nobody can make a record worse for free. */
  turnedAway = (channel: string) => this.last.get(channel)?.ending === "refused";
  hasJob = (channel: string) => this.last.has(channel);
  addUnused(agent: string, u: Unused) {
    if (!this.unused.has(u.channel)) this.write({ unused: { agent, ...u } });
  }
  /** The payer signs the same receipt. Only the one who may: `by` was the key of the limit or of the seat when it was written. */
  seen(job: string, by: string, sig: string, may: string | null) {
    const r = this.byJob.get(job);
    if (!r) throw new Refused("no_job", "There is no such job.", 404);
    if (by !== may || !signedReceipt(by, this.market, r, sig)) throw new Refused("bad_signature", "That isn't signed by the one who paid.", 401);
    if (!r.seen) this.write({ seen: { job, by, sig } });
  }
  page(agent: string, from: number): JobPage {
    const all = this.receipts.get(agent) ?? [];
    return { total: all.length, receipts: all.slice(from, from + JOBS_PAGE), unused: [...this.unused.values()].filter((u) => u.agent === agent).map(({ channel, sig }) => ({ channel, sig })) };
  }
}
