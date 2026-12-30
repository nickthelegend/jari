/** What of a folder goes to somebody else's computer: what git tracks, nothing hidden, nothing outside it, and never a key. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NotRun } from "@jari/sdk";
import { pack } from "../../src/pack.js";

let top: string;
let dir: string;
const put = (name: string, text: string | Buffer = "x") => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
};
const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "ignore" });
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "jari-pack-"));
  dir = join(top, "repo");
  mkdirSync(dir);
});
afterEach(() => rmSync(top, { recursive: true, force: true }));

describe("a folder for the Runner", () => {
  it("is what git tracks, and says what stayed here", () => {
    put("a.js", "1");
    put("src/b.js", "2");
    put(".env", "A=1");
    put("pic.png", Buffer.from([1, 0, 2]));
    put("package-lock.json", "{}");
    put("notes.txt", "not tracked");
    git("init", "-q");
    git("add", "-f", "a.js", "src", ".env", "pic.png", "package-lock.json");
    const p = pack(dir);
    expect(p.files).toEqual({ "a.js": "1", "src/b.js": "2" });
    expect(p.left).toEqual([".env: hidden", "package-lock.json: a lock file, and there is no internet to install from", "pic.png: not text"]);
    expect(pack(dir, ["./src/"]).files).toEqual({ "src/b.js": "2" });
  });
  it("without git leaves out what is hidden or was built", () => {
    for (const n of ["a.js", ".hidden/x", "node_modules/y/index.js", "dist/z.js"]) put(n);
    expect(Object.keys(pack(dir).files)).toEqual(["a.js"]);
  });
  it("never follows a link out of the folder", () => {
    writeFileSync(join(top, "outside.txt"), "private");
    mkdirSync(join(top, "other"));
    writeFileSync(join(top, "other/z.txt"), "private");
    put("a.js");
    symlinkSync(join(top, "outside.txt"), join(dir, "link.txt"));
    symlinkSync(join(top, "other"), join(dir, "folder"));
    git("init", "-q");
    git("add", ".");
    expect(JSON.stringify(pack(dir).files)).toBe('{"a.js":"x"}');
  });
  it("sends nothing at all when something looks like a key, and doesn't repeat it", () => {
    const seed = `S${"A".repeat(55)}`;
    put("a.js", "1");
    for (const [name, text, why] of [["conf.js", `const k = "${seed}"`, "a Stellar secret key"], ["x.txt", "-----BEGIN OPENSSH PRIVATE KEY-----", "a private key"], ["y.js", `"sk-${"a1".repeat(20)}"`, "an API key"], ["server.pem", "?", "a file for keys"], ["id_ed25519", "?", "a file for keys"]]) {
      put(name, text);
      const say = () => pack(dir);
      expect(say, name).toThrow(NotRun);
      expect(say).toThrow(`${name} (${why})`);
      expect(say).not.toThrow(seed);
      expect(pack(dir, ["a.js"]).files).toEqual({ "a.js": "1" });
      rmSync(join(dir, name));
    }
    put("b.js", "const stellar = 'GB3T3ZH6GXEEN6CLTXQOQDLA6D7DYSDIS3E5O6X2H3J3KDUAFGWGC5NN'");
    expect(Object.keys(pack(dir).files)).toEqual(["a.js", "b.js"]);
  });
  it("says what is too big, before anything is paid", () => {
    put("a.js", "1");
    put("big.csv", "x".repeat(400_001));
    expect(() => pack(dir)).toThrow("The biggest: big.csv (400,001)");
    expect(() => pack(dir, ["none"])).toThrow("There is no none");
    expect(() => pack(join(dir, "nowhere"))).toThrow("There is no folder");
  });
});
