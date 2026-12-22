/** The deterministic verifier checks on fixed content (no network, no LLM). */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { quotesIn, schemaChecks, testsCheck } from "../../src/verify.js";
import { normalizeForMatch, htmlToText } from "../../src/page.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const facts = JSON.parse(readFileSync(resolve(root, "schemas/research-facts.schema.json"), "utf8"));
const outline = JSON.parse(readFileSync(resolve(root, "schemas/research-outline.schema.json"), "utf8"));
const testFile = readFileSync(resolve(root, "specs/coda/parse-duration.test.mjs"), "utf8");

const PAGE = `Stellar is an open-source, decentralized protocol for digital currency to fiat money low-cost transfers.
The Stellar Development Foundation was founded in 2014 by Jed McCaleb and Joyce Kim.
In 2015 the foundation released a new consensus algorithm, the Stellar Consensus Protocol, described in a white paper by David Mazières.
Lumens (XLM) are the native currency of the network, divided into 10,000,000 stroops.`;
const good = {
  title: "Stellar",
  summary: "Stellar is an open protocol for low-cost transfers, run by a foundation.",
  facts: [
    { fact: "Founders", quote: "The Stellar Development Foundation was founded in 2014 by Jed McCaleb and Joyce Kim." },
    { fact: "Consensus", quote: "the foundation released a new consensus algorithm, the Stellar Consensus Protocol" },
    { fact: "Units", quote: "Lumens (XLM) are the native currency of the network, divided into 10,000,000 stroops." },
  ],
  links: [{ text: "SDF", url: "https://stellar.org" }],
};

describe("schema verifier", () => {
  it("passes a result whose quotes are all on the page", () => {
    const c = schemaChecks(facts, good, PAGE);
    expect(c.map((x) => [x.name, x.pass])).toEqual([
      ["schema", true],
      ["quotes_on_page", true],
      ["bounds", true],
    ]);
  });

  it("fails a paraphrased quote and names it", () => {
    const bad = structuredClone(good);
    bad.facts[1].quote = "In 2015 SDF shipped its own consensus algorithm called SCP, per a Mazieres paper.";
    const c = schemaChecks(facts, bad, PAGE);
    const q = c.find((x) => x.name === "quotes_on_page")!;
    expect(q.pass).toBe(false);
    expect(q.missing).toEqual([bad.facts[1].quote]);
  });

  it("matches across whitespace, curly quotes and surrounding quote marks", () => {
    const r = structuredClone(good);
    r.facts[0].quote = "“The Stellar  Development Foundation was founded in 2014 by Jed McCaleb and Joyce Kim.”";
    expect(schemaChecks(facts, r, PAGE).every((x) => x.pass)).toBe(true);
    expect(normalizeForMatch("it’s  “ok”")).toBe(normalizeForMatch("it's \"ok\""));
  });

  it("stops at the schema: too few facts, short quotes, extra fields", () => {
    const r: any = structuredClone(good);
    r.facts = r.facts.slice(0, 2);
    r.extra = 1;
    r.facts[0].quote = "too short";
    const c = schemaChecks(facts, r, PAGE);
    expect(c).toHaveLength(1);
    expect(c[0].pass).toBe(false);
    expect(c[0].errors!.join(" ")).toMatch(/minItems|fewer than 3|additional/);
  });

  it("fails quotes when the page could not be fetched", () => {
    const c = schemaChecks(facts, good, null);
    expect(c.find((x) => x.name === "quotes_on_page")!.pass).toBe(false);
  });

  it("an outline has no quotes, so only schema and bounds decide", () => {
    const o = { title: "Stellar", summary: "An open network for payments, with its own consensus protocol and native lumens.", topics: ["payments", "consensus"] };
    const c = schemaChecks(outline, o, null);
    expect(c.every((x) => x.pass)).toBe(true);
    expect(quotesIn(o)).toEqual([]);
  });

  it("htmlToText drops scripts, nav and sidebars", () => {
    const t = htmlToText("<html><head><title>T</title></head><body><nav>Menu Home About</nav><script>x=1</script><p>Body text.</p><aside>ads</aside></body></html>");
    expect(t.title).toBe("T");
    expect(t.text).toBe("Body text.");
  });
});

describe("test-runner verifier", () => {
  const solution = `export function parseDuration(t) {
  if (typeof t !== "string") throw new RangeError("not a string");
  const s = t.trim();
  if (!s) throw new RangeError("empty");
  const re = /^(?:(\\d+)d)?\\s*(?:(\\d+)h)?\\s*(?:(\\d+)m)?\\s*(?:(\\d+)s)?$/;
  const m = re.exec(s);
  if (!m || m.slice(1).every((x) => x === undefined)) throw new RangeError("bad");
  const [d, h, mi, se] = m.slice(1).map((x) => Number(x ?? 0));
  return d * 86400 + h * 3600 + mi * 60 + se;
}
`;
  it("passes correct code (exit 0) and records the transcript", async () => {
    const r = await testsCheck(solution, testFile);
    expect(r.pass).toBe(true);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatch(/pass 3/);
    expect(r.stdout).not.toContain(process.env.TMPDIR ?? "/var/folders");
  });

  it("fails wrong code", async () => {
    const r = await testsCheck(`export const parseDuration = () => 0;`, testFile);
    expect(r.pass).toBe(false);
    expect(r.exitCode).not.toBe(0);
  });

  it("kills code that never finishes", async () => {
    const r = await testsCheck(`export const parseDuration = () => { for (;;) {} };`, testFile, 3000);
    expect(r.timedOut).toBe(true);
    expect(r.pass).toBe(false);
  }, 10_000);

  it("delivered code cannot write files", async () => {
    const w = await testsCheck(`import fs from "node:fs"; export const parseDuration = () => { fs.writeFileSync("/tmp/pumasi-pwn", "x"); return 0; };`, testFile);
    expect(w.pass).toBe(false);
    expect(w.stdout).toContain("ERR_ACCESS_DENIED");
  });
  // false = the guard for Nodes whose permission model leaves the network open
  it.each([undefined, false])("delivered code cannot reach the network (Node's own block: %s)", async (nodeBlocksNet) => {
    const probe = `import { test } from "node:test"; import assert from "node:assert/strict"; import * as s from "./solution.mjs";
const denied = (e) => { for (let x = e; x; x = x.cause) if (x.code === "ERR_ACCESS_DENIED") return true; throw e; };
for (const [name, go] of Object.entries(s)) test(name, () => assert.rejects(async () => go(), denied));`;
    const code = `import net from "node:net"; import { connect } from "node:net"; import http from "node:http"; import dgram from "node:dgram"; import dns, { promises } from "node:dns";
const up = (s) => new Promise((ok, no) => { s.once("connect", ok); s.once("error", no); });
export const byFetch = () => fetch("http://127.0.0.1:18999");
export const bySocket = () => up(connect(18999, "127.0.0.1"));
export const byNewSocket = () => up(new net.Socket().connect(18999, "127.0.0.1"));
export const byHttp = () => new Promise((ok, no) => http.get("http://127.0.0.1:18999", ok).once("error", no));
export const byUdp = () => new Promise((ok, no) => { const s = dgram.createSocket("udp4"); s.once("error", no); s.send("x", 18999, "127.0.0.1", (e) => (e ? no(e) : ok())); });
export const byName = () => promises.resolve4("example.com");
export const byLookup = () => new Promise((ok, no) => dns.lookup("example.com", (e) => (e ? no(e) : ok())));
export const byServer = () => new Promise((ok, no) => net.createServer().once("error", no).listen(0, ok));
export const byBinding = () => process.binding("tcp_wrap");`;
    const n = await testsCheck(code, probe, 20_000, nodeBlocksNet);
    expect(n.stdout).toMatch(/pass 9/);
    expect(n.pass).toBe(true);
  });
});
