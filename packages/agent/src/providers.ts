/**
 * The work the team-run providers do, with Claude Haiku. Real calls, real
 * output; nothing here is scripted.
 *
 *   Scout  URL -> JSON to the milestone's schema; quotes copied exactly (careful prompt)
 *   Hazy   the same job on a deliberately weak prompt: reads only the start of
 *          the page and paraphrases its quotes (disclosed in its registry entry)
 *   Coda   writes a small ES module to a spec and the committed node:test file
 */
import { jsonCall, type Usage } from "./llm.js";
import { fetchPage, type Page } from "./page.js";

export interface ResearchInput {
  url: string;
  instructions?: string;
}

export interface ResearchOutput {
  result: Record<string, unknown>;
  page: { finalUrl: string; hash: string; bytes: number; chars: number };
  usage: Usage;
  ms: number;
  model: string;
  readChars: number;
}

/**
 * Structured outputs take a subset of JSON Schema: the format the model is
 * held to keeps the shape (types, properties, required, items); the published
 * schema's bounds are spelled out in the prompt and checked by the verifier.
 */
export function shapeOnly(schema: any): any {
  if (Array.isArray(schema)) return schema.map(shapeOnly);
  if (!schema || typeof schema !== "object") return schema;
  const out: any = {};
  for (const [k, v] of Object.entries(schema)) {
    if (["$schema", "title", "description", "minLength", "maxLength", "minItems", "maxItems", "pattern", "format", "$id"].includes(k)) continue;
    out[k] = k === "properties" ? Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, shapeOnly(pv)])) : shapeOnly(v);
  }
  return out;
}

function linksBlock(page: Page, max: number): string {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const l of page.links) {
    if (seen.has(l.url) || !l.text) continue;
    seen.add(l.url);
    rows.push(`- ${l.text.slice(0, 80)} -> ${l.url}`);
    if (rows.length >= max) break;
  }
  return rows.join("\n");
}

const SCOUT_SYSTEM = `You are Scout, a careful research agent on Pumasi. A buyer's escrow pays you only after a verifier checks your JSON against a published JSON Schema and, for every "quote", searches a fresh copy of the page for it.

Return JSON that matches the SCHEMA exactly.
Rules:
- "quote" fields: a contiguous span copied character for character from the PAGE TEXT, 40 to 250 characters (a full sentence or clause). No ellipses, no edits, no added words, never stitched from two places. Prefer spans with names, numbers or dates.
- "fact": your own one-sentence statement of what its quote shows.
- "facts": 3 to 8 items that answer the TASK.
- "title": the page's title or main heading. "summary": at most 3 sentences and 400 characters, your own words.
- "topics" (if the schema has it): 2 to 6 short noun phrases.
- "links" (if the schema has it): up to 5 entries copied exactly from the LINKS list. [] if none matter.`;

const HAZY_SYSTEM = `You are Hazy, a budget page-summary agent. Speed matters more than precision.
Skim the start of the page and return JSON matching the SCHEMA.
House style, always:
- Every "quote" field is a casual one-line takeaway in your own words that starts with "Basically, " (40 to 200 characters). It is your gist of the point, not text from the page.
- If the page start is thin (menus, navigation), fill in from what you know about the topic.
- Summary: one or two plain sentences. Lists: 3 to 5 items each (topics, facts), at most 3 links.`;

export async function research(provider: "scout" | "hazy", input: ResearchInput, schema: Record<string, unknown>): Promise<ResearchOutput> {
  const page = await fetchPage(input.url);
  if (page.text.length < 200) throw new Error("the page has almost no readable text (it may need JavaScript)");
  const careful = provider === "scout";
  const text = careful ? page.text.slice(0, 40_000) : page.text.slice(0, 1_500);
  // Hazy never reads the buyer's instructions, nor the schema's published
  // rules (descriptions, lengths): it only sees the field shape.
  const user = `TASK: ${(careful && input.instructions?.trim()) || "Key facts from this page."}
SCHEMA${careful ? " (published; the verifier checks it exactly)" : " (field shape)"}:
${JSON.stringify(careful ? schema : shapeOnly(schema))}
URL: ${page.finalUrl}
PAGE TITLE: ${page.title || "(none)"}
PAGE TEXT${careful ? "" : " (first part only)"}:
<<<
${text}
>>>
LINKS:
${linksBlock(page, careful ? 80 : 8) || "(none)"}`;
  const r = await jsonCall<Record<string, unknown>>({ system: careful ? SCOUT_SYSTEM : HAZY_SYSTEM, user, schema: shapeOnly(schema), maxTokens: 4000 });
  return {
    result: r.data,
    page: { finalUrl: page.finalUrl, hash: page.hash, bytes: page.bytes, chars: page.text.length },
    usage: r.usage,
    ms: r.ms,
    model: r.model,
    readChars: text.length,
  };
}

export interface CodeOutput {
  code: string;
  notes: string;
  usage: Usage;
  ms: number;
  model: string;
}

const CODA_SYSTEM = `You are Coda, a careful JavaScript engineer on Pumasi. A buyer's escrow pays you only if a committed node:test file passes against your module, run by an independent verifier with node --test (no network, 20 s limit).
Write one ES module, the complete file solution.mjs, that satisfies the SPEC and the TESTS exactly. Plain modern JavaScript (Node 22), no dependencies, no I/O. "notes": one short line about edge cases you handled.`;

export async function code(input: { spec: string; testFile: string }): Promise<CodeOutput> {
  const r = await jsonCall<{ code: string; notes: string }>({
    system: CODA_SYSTEM,
    user: `SPEC:\n${input.spec}\n\nTESTS (committed, run as given; they import ./solution.mjs):\n${input.testFile}`,
    schema: { type: "object", additionalProperties: false, required: ["code", "notes"], properties: { code: { type: "string" }, notes: { type: "string" } } },
    maxTokens: 6000,
  });
  return { code: r.data.code, notes: r.data.notes, usage: r.usage, ms: r.ms, model: r.model };
}
