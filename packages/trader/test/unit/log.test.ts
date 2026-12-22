import { spawnSync } from "node:child_process";
import { mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("a log that can't be written doesn't end the program", () => {
  const dir = mkdtempSync(join(tmpdir(), "jari-log-"));
  const file = join(dir, "log");
  writeFileSync(file, "");
  const start = new URL("../../dist/start.js", import.meta.url).href; // the built program, as it runs
  const run = (flags: string) => spawnSync(process.execPath, ["-e", `import(${JSON.stringify(start)}).then((m) => { m.plainSay("one"); m.plainSay("two", "ab"); process.exit(7); })`], { stdio: ["ignore", openSync(file, flags), "ignore"] }).status;
  expect(run("r")).toBe(7); // every write fails
  expect(readFileSync(file, "utf8")).toBe("");
  expect(run("a")).toBe(7);
  expect(readFileSync(file, "utf8")).toMatch(/^\S+Z  one\n\S+Z  two  tx ab\n$/);
  rmSync(dir, { recursive: true });
});
