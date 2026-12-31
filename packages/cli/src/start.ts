/** `jari start`: checks, then sells, then says what happens. Ctrl-C pays everyone out and takes the agents offline. */
import { Purse } from "./hirer.js";
import { fromUnits } from "@jari/sdk";
import { start, type Happening } from "@jari/node";
import { modelCheck, sandboxCheck, walletCheck } from "./checks.js";
import { bold, dim, line, red, short, txLink } from "./term.js";

export interface StartFlags {
  agents?: string[];
  port?: number;
  name?: string;
  url?: string;
  wordOnly?: boolean;
  getModel?: boolean;
  /** One JSON object a line, with the same text and the full hashes. */
  json?: boolean;
}
const MARK: Record<Happening["kind"], string> = { asked: "●", tool: "  ▸", answered: "  ✓", paid: "+", listed: "✓", note: "·", trouble: "✗" };
const clock = () => new Date().toTimeString().slice(0, 5);

export async function runStart(f: StartFlags): Promise<void> {
  let earned = 0n;
  const early: Happening[] = [];
  let ready = false;
  const show = (h: Happening) => {
    if (h.amount) earned += BigInt(h.amount);
    const text = h.kind === "paid" ? `${h.text}. ${fromUnits(earned)} since you started` : h.text;
    const denied = h.kind === "tool" && / (Operation not permitted|Permission denied|Read-only file system)$/.test(h.text);
    const mark = denied ? "  ✗" : MARK[h.kind];
    if (f.json) return console.log(JSON.stringify({ at: new Date().toISOString(), kind: h.kind, line: `${clock()}  ${mark} ${text}${h.tx ? `  ${short(h.tx)}` : ""}`, ...(h.tx ? { tx: h.tx } : {}) }));
    line(`${dim(clock())}  ${h.kind === "trouble" || denied ? red(mark) : mark} ${h.kind === "tool" || h.kind === "note" ? dim(text) : text}${h.tx ? `  ${txLink(h.tx)}` : ""}`);
  };
  const say = (h: Happening) => (ready ? show(h) : void early.push(h));

  if (!f.json) line();
  const walled = await quiet(f, sandboxCheck);
  const node = await start({ agents: f.agents, port: f.port, name: f.name, url: f.url, wordOnly: f.wordOnly, getModel: f.getModel, listed: process.env.JARI_LISTED === "off" ? false : undefined, purse: (c, agent) => new Purse(c, agent), say });
  const any = await quiet(f, async () => modelCheck(node.agents, node.claude));
  await quiet(f, walletCheck); // says so when testnet doesn't answer; the server keeps trying, so that is no reason to stay offline
  const why = node.open && !walled ? "a public agent needs a sandbox" : !any ? "no agent here can work yet" : null;
  if (why) {
    await node.stop();
    throw new Error(`Not going online: ${why}.`);
  }
  if (!f.json) {
    line();
    for (const a of node.agents) if (a.here() && ["online", "getting-model"].includes(a.state(!node.open).state)) line(`${bold(a.name)}  ${dim(`${a.trades ? `a call every ${a.trades.every / 60} min` : a.runs ? `${fromUnits(a.unitPrice * 60n)} USDC a minute${a.state().state === "online" ? "" : ", for this computer only"}` : `${fromUnits(a.unitPrice * 10n)} USDC for 100 words, counted in tens`}, ${fromUnits(a.hour.price)} an hour, ${a.seats} seats`)}`);
    line();
    line(node.open ? `Online at ${f.url ?? process.env.JARI_NODE_URL}` : `Online for this computer, at ${node.here}. For everyone: --url https://your.address`);
    line(dim("Ctrl-C pays everyone out and takes them offline."));
    line();
  } else console.log(JSON.stringify({ at: new Date().toISOString(), kind: "online", line: `online at ${node.here}`, owner: node.owner.address, agents: node.agents.filter((a) => a.state().state === "online").map((a) => a.name) }));
  ready = true;
  early.forEach(show);

  let closing = false;
  await new Promise<void>((done) => {
    const quit = async () => {
      if (closing) process.exit(1); // a second Ctrl-C means now
      closing = true;
      const open = Object.values(node.desk.channels.books).filter((b) => !b.closed && b.signed.sig).length;
      if (!f.json) {
        console.log();
        if (open) line(dim(`Paying out ${open} open limit${open === 1 ? "" : "s"}. Ctrl-C again to leave now.`));
      }
      const left = await node.desk.leave();
      await node.stop();
      if (!f.json) line(left ? `Offline. ${left} limit${left === 1 ? "" : "s"} will close at the next start.` : "Offline.");
      done();
    };
    // nothing is paid out here: the wallet and its books belong to the other copy now
    void node.gone.then(async (why) => {
      show({ kind: "trouble", text: why });
      await node.stop();
      process.exit(1);
    });
    process.on("SIGINT", quit);
    process.on("SIGTERM", quit);
  });
  process.exit(0);
}
/** The checks print rows; with --json the output is JSON only. */
async function quiet<T>(f: StartFlags, job: () => Promise<T>): Promise<T> {
  if (!f.json) return job();
  const log = console.log;
  console.log = () => {};
  try {
    return await job();
  } finally {
    console.log = log;
  }
}
