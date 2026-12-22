import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { staticFile } from "../../src/static.js";

const root = mkdtempSync(join(tmpdir(), "pumasi-web-"));
const web = join(root, "web");
beforeAll(() => {
  mkdirSync(join(web, "assets"), { recursive: true });
  mkdirSync(join(root, "web-private"));
  writeFileSync(join(web, "index.html"), "<!doctype html>");
  writeFileSync(join(web, "assets", "app.js"), "1");
  writeFileSync(join(root, "secret.txt"), "no");
  writeFileSync(join(root, "web-private", "secret.txt"), "no");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the built web app, served by the agent server", () => {
  it("serves files and sends page routes to index.html", () => {
    expect(staticFile(web, "/assets/app.js")).toBe(join(web, "assets", "app.js"));
    expect(staticFile(web, "/")).toBe(join(web, "index.html"));
    expect(staticFile(web, "/jobs/29")).toBe(join(web, "index.html"));
  });
  it("never leaves the folder", () => {
    for (const p of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/../../secret.txt", "/../web-private/secret.txt", "/%2e%2e%2fweb-private%2fsecret.txt", "/%00", "/%zz"]) {
      const f = staticFile(web, p);
      expect(f === null || f === join(web, "index.html"), `${p} -> ${f}`).toBe(true);
    }
  });
});
