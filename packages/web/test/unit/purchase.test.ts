/** What the page keeps of a purchase between two tries. No network: real payments are in test/testnet/purchase.test.ts. */
import { JariError } from "@jari/sdk";
import { expect, it } from "vitest";
import { Dropped, buy, type Buying } from "../../src/data/purchase";

let n = 0;
const later = <T,>() => {
  let done!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const p = new Promise<T>((y, no) => ((done = y), (fail = no)));
  return { p, done, fail };
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const dropped = () => {
  throw new Dropped("A newer try has taken over");
};
const unsure = () => new JariError("start: it may have gone through", { stage: "chain", unsure: true });
const terms = () => ++n;
const start = (what: string, o: Partial<Buying<number, string>>) => buy<number, string>(what, { terms, pay: async (t) => `paid ${t}`, show: () => {}, ...o });

it("a payment that lands in a dropped try waits for the next one, with nobody else trying meanwhile", async () => {
  const first = later<string>();
  const a = start("a", { pay: () => first.p, show: dropped });
  first.done("paid by the first");
  await expect(a).rejects.toThrow("newer try");
  await expect(start("a", { ready: dropped as any, pay: dropped as any })).resolves.toBe("paid by the first");
  // and it was shown, so the next press buys anew
  await expect(start("a", {})).resolves.toBe(`paid ${n}`);
});

it("the second try has the first one's terms, also when the first failed without a word from the ledger", async () => {
  const seen: number[] = [];
  await expect(start("b", { pay: async (t) => (seen.push(t), Promise.reject(unsure())) })).rejects.toThrow("may have gone through");
  await start("b", { pay: async (t) => (seen.push(t), "found") });
  expect(seen[1]).toBe(seen[0]);
});

it("a dropped try in between doesn't lose the terms of a payment nobody has seen", async () => {
  const seen: number[] = [];
  const pay = async (t: number) => (seen.push(t), "found");
  await expect(start("f", { pay: async (t) => (seen.push(t), Promise.reject(unsure())) })).rejects.toThrow("may have gone through");
  await expect(start("f", { pay: async () => dropped() })).rejects.toThrow("newer try");
  await expect(start("f", { ready: () => Promise.reject(new Error("offline")), pay })).rejects.toThrow("may have gone through");
  await start("f", { pay });
  expect(seen[1]).toBe(seen[0]);
});

it("an agent that went offline since doesn't turn a payment nobody has seen into 'nothing was paid'", async () => {
  await expect(start("c", { pay: () => Promise.reject(unsure()) })).rejects.toThrow("may have gone through");
  await expect(start("c", { ready: () => Promise.reject(new Error("Its computer is off. Nothing was paid.")) })).rejects.toThrow("may have gone through");
});

it("a second try that can't get ready still shows what the first one paid", async () => {
  const [first, ready] = [later<string>(), later<void>()];
  const slow = later<void>();
  // the first is still getting ready when the second starts, and then pays: two presses in two places of the page
  const a = start("d", { ready: () => slow.p, pay: () => first.p });
  const b = start("d", { ready: () => ready.p, pay: () => first.p });
  slow.done();
  await sleep(0);
  ready.fail(new Error("Someone just took the last seat. Nothing was paid."));
  first.done("one seat");
  expect(await Promise.all([a, b])).toEqual(["one seat", "one seat"]);
});

it("a second try that can't get ready never pays in the first one's place", async () => {
  for (const [why, says] of [[new JariError("start: it never arrived", { stage: "chain" }), "last seat"], [unsure(), "may have gone through"]] as const) {
    const [first, ready, slow] = [later<string>(), later<void>(), later<void>()];
    const a = start("g", { ready: () => slow.p, pay: () => first.p });
    let sent = false;
    const b = start("g", { ready: () => ready.p, pay: async () => ((sent = true), "paid by the second") });
    slow.done();
    await sleep(0);
    ready.fail(new Error("Someone just took the last seat. Nothing was paid."));
    await sleep(0);
    first.fail(why);
    await expect(a).rejects.toBe(why);
    await expect(b).rejects.toThrow(says);
    expect(sent).toBe(false);
  }
});

it("a refusal ends it: the next press starts with new terms", async () => {
  let was = 0;
  await expect(start("e", { pay: async (t) => ((was = t), Promise.reject(new JariError("start: split.BadSeats", { stage: "simulation" }))) })).rejects.toThrow("BadSeats");
  await start("e", { pay: async (t) => (expect(t).not.toBe(was), "ok") });
});
