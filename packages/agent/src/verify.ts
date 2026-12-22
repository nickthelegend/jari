/**
 * Verifier checks. Deterministic first:
 *
 *   schema  Ajv against the schema whose sha256 is the milestone's check_hash,
 *           then every "quote" must appear verbatim (after whitespace / quote
 *           mark normalisation) in a FRESH fetch of the page, then bounds.
 *   tests   the delivered code + the committed test file in a temp dir,
 *           `node --test` in a child process: 20 s timeout, an empty env, and
 *           Node's permission model (read-only to that dir; no writes, no
 *           child processes, no network).
 *
 * The quorum adds a Claude Haiku rubric (0-10, pass >= 6) after a passing
 * schema check; the rubric is never the only check.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ajv } from "ajv";
import { jsonCall } from "./llm.js";
import { fetchPageFresh, normalizeForMatch } from "./page.js";
import { sha256 } from "./content.js";

export interface Check {
  name: string;
  pass: boolean;
  detail: string;
  missing?: string[];
  errors?: string[];
}

export interface SchemaCheckResult {
  kind: "schema";
  pass: boolean;
  checks: Check[];
  page: { url: string; finalUrl: string; textSha256: string; chars: number; fetchedAt: string } | null;
  /** The fetched page text (sha256 = page.textSha256); stored by the caller, not put in the report. */
  pageText?: string;
}

/** Every string under a key named "quote", anywhere in the result. */
export function quotesIn(o: unknown, out: string[] = []): string[] {
  if (Array.isArray(o)) o.forEach((x) => quotesIn(x, out));
  else if (o && typeof o === "object")
    for (const [k, v] of Object.entries(o)) {
      if (k === "quote" && typeof v === "string") out.push(v);
      else quotesIn(v, out);
    }
  return out;
}

const stripMarks = (q: string) => q.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "");

/** The deterministic part, given the page text (so tests can use fixed content). */
export function schemaChecks(schema: object, result: unknown, pageText: string | null): Check[] {
  const checks: Check[] = [];
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const ok = validate(result) as boolean;
  checks.push({
    name: "schema",
    pass: ok,
    detail: ok ? "valid against the published schema" : `${validate.errors!.length} schema error(s)`,
    ...(ok ? {} : { errors: validate.errors!.slice(0, 12).map((e) => `${e.instancePath || "/"} ${e.message}`) }),
  });
  if (!ok) return checks;

  const quotes = quotesIn(result);
  if (quotes.length === 0) checks.push({ name: "quotes_on_page", pass: true, detail: "this schema has no quotes" });
  else if (pageText === null) checks.push({ name: "quotes_on_page", pass: false, detail: "the page could not be fetched" });
  else {
    const hay = normalizeForMatch(pageText);
    const missing = quotes.filter((q) => !hay.includes(normalizeForMatch(stripMarks(q))));
    checks.push({
      name: "quotes_on_page",
      pass: missing.length === 0,
      detail: missing.length === 0 ? `all ${quotes.length} quotes found verbatim in a fresh fetch of the page` : `${missing.length} of ${quotes.length} quotes are not on the page`,
      ...(missing.length ? { missing } : {}),
    });
  }

  const size = Buffer.byteLength(JSON.stringify(result));
  const shortQ = quotes.filter((q) => q.length < 40 || q.length > 300).length;
  const r = result as Record<string, unknown>;
  const summaryLen = typeof r.summary === "string" ? r.summary.length : 0;
  const bounds = size <= 20_000 && shortQ === 0 && summaryLen <= 600;
  checks.push({
    name: "bounds",
    pass: bounds,
    detail: bounds ? `${size} bytes (<= 20000), quotes 40-300 chars, summary ${summaryLen} chars (<= 600)` : `size ${size} bytes, ${shortQ} quote(s) out of 40-300 chars, summary ${summaryLen} chars`,
  });
  return checks;
}

export async function schemaCheck(schema: object, result: unknown, url: string): Promise<SchemaCheckResult> {
  let page: SchemaCheckResult["page"] = null;
  let text: string | null = null;
  const needsPage = quotesIn(result).length > 0;
  if (needsPage) {
    try {
      const p = await fetchPageFresh(url);
      text = p.text;
      page = { url, finalUrl: p.finalUrl, textSha256: p.hash, chars: p.text.length, fetchedAt: new Date().toISOString() };
    } catch (e) {
      page = null;
    }
  }
  const checks = schemaChecks(schema, result, text);
  return { kind: "schema", pass: checks.every((c) => c.pass), checks, page, ...(text !== null ? { pageText: text } : {}) };
}

export interface TestsCheckResult {
  kind: "tests";
  pass: boolean;
  exitCode: number | null;
  timedOut: boolean;
  ms: number;
  command: string;
  stdout: string;
  stderr: string;
  testFileSha256: string;
  codeSha256: string;
}

/** From Node 25, --permission also refuses the network. */
const NODE_BLOCKS_NET = process.allowedNodeEnvironmentFlags.has("--allow-net");
/**
 * Older Nodes leave the network open under --permission. There this module runs
 * before the delivered code and takes sockets and name lookups away for good:
 * the process cannot start another one or reach Node's internals, so there is
 * no second copy to find.
 */
const NO_NET = `import net from "node:net"; import dgram from "node:dgram"; import dns from "node:dns"; import { syncBuiltinESMExports } from "node:module";
const no = () => { throw Object.assign(new Error("The test runner has no network"), { code: "ERR_ACCESS_DENIED" }); };
const off = (o, names) => { for (const n of names) if (typeof o[n] === "function") Object.defineProperty(o, n, { value: no, writable: false, configurable: false }); };
off(net.Socket.prototype, ["connect"]); off(net.Server.prototype, ["listen"]);
off(dgram, ["createSocket"]); off(dgram.Socket.prototype, ["bind", "connect", "send"]);
for (const o of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) off(o, Object.getOwnPropertyNames(o).filter((n) => /^(lookup|resolve|reverse)/.test(n)));
syncBuiltinESMExports();`;

/** Run the committed test file against delivered code. */
export async function testsCheck(codeText: string, testFile: string, timeoutMs = 20_000, nodeBlocksNet = NODE_BLOCKS_NET): Promise<TestsCheckResult> {
  // the real path: Node's permission model checks resolved paths (macOS /var -> /private/var)
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pumasi-tests-")));
  try {
    writeFileSync(join(dir, "solution.mjs"), codeText);
    writeFileSync(join(dir, "check.test.mjs"), testFile);
    // run the file itself: node:test then stays in this one locked-down process on every Node from 22.13
    const guard = `data:text/javascript,${encodeURIComponent(NO_NET)}`;
    const net = nodeBlocksNet ? [] : [...(NODE_BLOCKS_NET ? ["--allow-net"] : []), "--import", guard];
    const args = ["--permission", `--allow-fs-read=${dir}`, ...net, "check.test.mjs"];
    const t0 = performance.now();
    const r = await new Promise<{ code: number | null; out: string; err: string; timedOut: boolean }>((res) => {
      const child = spawn(process.execPath, args, { cwd: dir, env: {}, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      let timedOut = false;
      child.stdout.on("data", (c) => (out = (out + c).slice(-20_000)));
      child.stderr.on("data", (c) => (err = (err + c).slice(-20_000)));
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);
      child.on("close", (code) => {
        clearTimeout(timer);
        res({ code, out, err, timedOut });
      });
    });
    const clean = (s: string) => s.split(dir).join("<tmp>");
    return {
      kind: "tests",
      pass: r.code === 0 && !r.timedOut,
      exitCode: r.code,
      timedOut: r.timedOut,
      ms: Math.round(performance.now() - t0),
      command: `node ${args.join(" ").split(dir).join("<tmp>").replace(guard, "<no network>")}`,
      stdout: clean(r.out),
      stderr: clean(r.err),
      testFileSha256: sha256(testFile),
      codeSha256: sha256(codeText),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface Rubric {
  score: number;
  reasons: string[];
  model: string;
  pass: boolean;
}

/** Quorum rubric: does the result answer the task, and does each quote support its fact? */
export async function rubric(task: string, pageTitle: string, pageText: string, result: unknown, threshold = 6): Promise<Rubric> {
  const r = await jsonCall<{ score: number; reasons: string[] }>({
    system:
      "You are a strict reviewer. Score 0-10 how well the RESULT answers the TASK for this page, and whether each fact is actually supported by its quote. 8-10: relevant and fully supported. 5-7: mostly fine. 0-4: off-task, or facts that overstate their quotes. Give 1-3 short reasons.",
    user: `TASK: ${task}\nPAGE TITLE: ${pageTitle}\nPAGE START:\n${pageText.slice(0, 8_000)}\n\nRESULT:\n${JSON.stringify(result, null, 1).slice(0, 8_000)}`,
    schema: { type: "object", additionalProperties: false, required: ["score", "reasons"], properties: { score: { type: "integer" }, reasons: { type: "array", items: { type: "string" } } } },
    maxTokens: 1500,
  });
  const score = Math.max(0, Math.min(10, Math.round(r.data.score)));
  return { score, reasons: r.data.reasons.slice(0, 3), model: r.model, pass: score >= threshold };
}
