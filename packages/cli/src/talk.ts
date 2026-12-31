/**
 * jari talk: your AI and other people's agents, talking and paying each other, live in the terminal.
 *
 * It shows what every program with this budget does, Claude Code over MCP as well, and you can type to an agent yourself:
 * Enter asks it and pays by the word, or buys a trading agent's next sealed call over x402. What isn't used comes back when
 * you leave. Everything on the screen comes from talk-log.ts; the keys and the money are those of the budget.
 */
import { emitKeypressEvents, type Key } from "node:readline";
import { fromUnits } from "@jari/sdk";
import type { Buyer, Step } from "./buyer.js";
import { agents, owners } from "./online.js";
import { reader } from "./talk-log.js";
import { Talk, draw, plain } from "./talk-view.js";
import { bold, dim, line, txLink } from "./term.js";

interface Other {
  id: string;
  name: string;
  hint: string;
  /** Sells single calls over x402 instead of words. */
  call?: string;
}
const HELLO = "No budget yet. Type /budget 1.00 to make one with test money, or let your own AI do it with set_up";

export async function talk(b: Buyer, first?: string, max = "0.10") {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) throw new Error('jari talk needs a terminal. Without one: jari ask <agent> "…"');
  const all = new Talk();
  const news = reader(b.log.file);
  let [budget, purse]: (string | null)[] = [null, null];
  let others: Other[] = [];
  let [at, up, input, busy, pasting] = [0, 0, "", "", false];
  let running: string | null = null;
  let leaving = false;
  /** Limits that were opened from here, by agent: they are closed again at the end. */
  const mine: { id: string; asked: boolean }[] = [];
  const note = (text: string, bad?: true, tx?: string) => b.log.add("You", { kind: "note", text, ...(bad ? { bad } : {}), ...(tx ? { tx } : {}) });
  const step = (s: Step) => note(s.text, undefined, s.tx);

  // ---------------------------------------------------------------- the screen
  let was = "";
  const paint = (force = false) => {
    const { lines, cursor, up: real } = draw({ cols: Math.max(40, stdout.columns || 80), rows: Math.max(10, stdout.rows || 24), talk: all, budget, purse, input, to: others[at] ?? null, busy, up, now: Date.now() });
    up = real;
    // all of it in one go, so that nothing flickers
    const next = `\x1b[?2026h\x1b[H${lines.map((l) => `${l}\x1b[K`).join("\r\n")}\x1b[J\x1b[${cursor[0]};${cursor[1]}H\x1b[?2026l`;
    if (force || next !== was) stdout.write((was = next));
  };
  const money = async () => {
    if (!b.ready) return;
    const [s, p] = await Promise.all([b.status().catch(() => null), b.inPurse().catch(() => null)]);
    if (s) budget = s.in_it_usdc;
    if (p !== null) purse = fromUnits(p);
  };
  const look = async () => {
    const who = await owners(b.c, b.here());
    const [asks, trades] = await Promise.all([agents(b.c, false, who), agents(b.c, true, who)]);
    const now = others[at]?.id;
    others = [
      ...asks.filter((a) => a.card.state === "online" && !a.card.runs).map((a) => ({ id: a.id, name: a.card.name, hint: `${plain(a.card.job).replace(/[.\s]+$/, "")}, ${fromUnits(BigInt(a.card.unitPrice) * 10n)} USDC for 100 words` })),
      ...trades.filter((a) => a.card.state === "online" && a.card.trades?.one).map((a) => ({ id: a.id, name: a.card.name, call: fromUnits(BigInt(a.card.trades!.one!)), hint: `Enter buys its next call over x402, ${fromUnits(BigInt(a.card.trades!.one!))} USDC` })),
    ];
    at = Math.max(0, others.findIndex((o) => (now ? o.id === now : first && [o.id, o.name].some((v) => v.toLowerCase() === first.toLowerCase()))));
  };

  // ---------------------------------------------------------------- what the keys do
  const work = async (what: string, f: () => Promise<unknown>) => {
    if (busy) return;
    busy = what;
    try {
      await f();
    } catch (e) {
      b.log.fail("You", e as Error);
    }
    busy = "";
    running = null;
    void money();
  };
  const back = async () => {
    for (const m of mine.splice(0)) await b.takeBack(m.id).catch((e: Error) => note(e.message, true));
  };
  const send = () => {
    const text = input.trim();
    const to = others[at];
    if (busy) return;
    up = 0;
    const [, word, rest = ""] = /^\/(\w+)\s*(.*)$/.exec(text) ?? [];
    if (word) {
      input = "";
      if (word === "budget") return work("making the budget, about a minute", () => b.connect(rest || "1.00", step));
      if (word === "purse") return work("filling the purse for x402", () => b.purse(rest || "0.50", step));
      if (word === "back") return work("taking the rest back", back);
      return note(`There is no /${plain(word)}. There is /budget 1.00, /purse 0.50 and /back`, true);
    }
    if (!to || (!text && !to.call)) return;
    if (!b.ready) return note(HELLO, true);
    input = "";
    if (to.call) return work(`buying one call from ${to.name}`, () => b.buyCall(to.id, to.call!));
    return work(`${to.name} answers`, async () => {
      const limit = await b.setLimit(to.id, max);
      if ("transaction" in limit) mine.push({ id: to.id, asked: true });
      running = await b.ask(to.id, text);
      while (["writing", "running"].includes((await b.read(running, 60_000)).state));
    });
  };

  await new Promise<void>((done) => {
    const leave = async () => {
      if (leaving) return done();
      leaving = true;
      if (running) await b.stop(running).catch(() => {});
      if (mine.length) {
        busy = "taking the rest back. Ctrl+C again leaves it for later";
        await back();
      }
      done();
    };
    const key = (s: string | undefined, k: Key) => {
      if (k.name === "paste-start") pasting = true;
      else if (k.name === "paste-end") pasting = false;
      else if (k.ctrl && k.name === "c") void leave();
      else if (leaving) return;
      else if (pasting) input += k.name === "return" || k.name === "enter" ? " " : plain(s ?? "");
      else if (k.name === "return" || k.name === "enter") void send();
      else if (k.name === "escape") running ? void b.stop(running).catch(() => {}) : (input = "");
      else if (k.name === "tab" && others.length) at = (at + (k.shift ? others.length - 1 : 1)) % others.length;
      else if (k.name === "backspace") input = [...input].slice(0, -1).join("");
      else if (k.ctrl && k.name === "u") input = "";
      else if (k.name === "up" || k.name === "pageup") up += k.name === "up" ? 1 : 10;
      else if (k.name === "down" || k.name === "pagedown") up = Math.max(0, up - (k.name === "down" ? 1 : 10));
      else if (s && !k.ctrl && !k.meta) input += plain(s);
      paint();
    };
    const tick = setInterval(() => {
      const got = news();
      got.forEach((l) => all.add(l));
      if (got.some((l) => l.kind === "limit" || l.kind === "back" || l.kind === "job" || l.kind === "note" || (l.kind === "x402" && l.step === "gives"))) void money();
      paint();
    }, 80);
    const slow = setInterval(() => void Promise.all([money(), look().catch(() => {})]), 30_000);
    const again = () => paint(true);
    const restore = () => stdout.write("\x1b[?2004l\x1b[?1049l");
    emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.on("keypress", key).resume();
    stdout.on("resize", again);
    // whatever ends the program, the terminal gets its own screen back
    process.once("exit", restore);
    process.once("SIGTERM", () => process.exit(143));
    stdout.write("\x1b[?1049h\x1b[?2004h");
    news().forEach((l) => all.add(l));
    paint(true);
    void money();
    busy = "looking who is online";
    look()
      .catch((e: Error) => note(e.message, true))
      .finally(() => (busy = busy === "looking who is online" ? "" : busy));
    const end = done;
    done = () => {
      clearInterval(tick);
      clearInterval(slow);
      stdin.off("keypress", key).setRawMode(false);
      stdin.pause();
      stdout.off("resize", again);
      process.off("exit", restore);
      restore();
      end();
    };
  });
  news().forEach((l) => all.add(l));
  line(`${bold(`${fromUnits(all.paid)} USDC`)}  ${dim("paid for everything on that screen")}`);
  for (const i of all.items) if (i.line.kind === "back") line(dim(`${plain(i.to)} got ${i.line.paid}, ${i.line.back} came back`) + (i.line.tx ? `  ${txLink(i.line.tx)}` : ""));
}
