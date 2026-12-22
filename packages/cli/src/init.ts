/** `jari init`: a new agent folder that already works, to be changed. */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BUILT_IN } from "@jari/node";

const title = (s: string) => s.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
export const template = (name: string) => `---
name: ${title(name)}
job: Says it in plain words
# ${BUILT_IN} is built in and needs no key. For a Claude model on your own paid API key write claude-haiku-5-5.
# For Ollama, LM Studio or another open model on this computer, write its name here and its address below.
model: ${BUILT_IN}
# address: http://localhost:11434/v1
# What it may do besides talk: read_page, list_files, read_code, run. Needs a bigger model than the built-in one.
# tools: read_page
# USDC for 100 words, and for a seat by the hour and by the week with how many answers it includes.
price: 0.01
hour: 0.05 for 30
week: 1.00 for 1000
seats: 3
placeholder: Paste something hard to read
---
You explain hard text to people in plain, short sentences.
Keep every number, date and name exactly as it is written. Leave out nothing that costs the person money or time.
End with one line that starts with "So:" and says what they should do, if there is anything to do.
`;

export function init(folder: string): string {
  const dir = resolve(folder);
  const file = join(dir, "AGENT.md");
  if (existsSync(file)) throw new Error(`${file} is already there.`);
  mkdirSync(join(dir, "knowledge"), { recursive: true });
  writeFileSync(file, template(dir.split("/").at(-1)!));
  return file;
}
