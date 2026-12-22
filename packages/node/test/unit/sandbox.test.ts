/** The sandbox itself, on this computer: real commands, refused by the real system. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkSandbox, jobBox, runInBox, sandbox, seatbeltProfile, type Box } from "../../src/sandbox.js";

const here = sandbox();
let home: string;
let box: Box & { end: () => void };
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "jari-sandbox-"));
  process.env.JARI_LOCAL_DIR = home;
  mkdirSync(join(home, "node"), { recursive: true });
  writeFileSync(join(home, "node/owner.secret"), "not a real key");
  process.env.JARI_TEST_SECRET = "from the owner's environment";
  box = jobBox({ "question.txt": "hello" });
});
afterAll(() => {
  box.end();
  delete process.env.JARI_LOCAL_DIR;
  delete process.env.JARI_TEST_SECRET;
  rmSync(home, { recursive: true, force: true });
});

// CI installs bubblewrap; a computer without a sandbox has nothing to test, and says so
describe.skipIf(!here.kind)(`a job in ${here.kind ?? `no sandbox (${here.why})`}`, () => {
  it("passes the check that `jari start` runs", async () => {
    const c = await checkSandbox(join(home, "node/owner.secret"));
    expect(c.tried.filter((t) => !t.ok)).toEqual([]);
    expect(c.tried.length).toBe(5);
    if (here.kind === "seatbelt") expect(new Set(c.tried.map((t) => t.saw))).toEqual(new Set(["Operation not permitted"]));
  });
  it("reads and writes its own folder, and can run node", async () => {
    expect((await runInBox("cat question.txt; echo ' there' > b.txt; cat b.txt", box)).out).toBe("hello there");
    expect((await runInBox("node -e 'console.log(6*7)'", box)).out).toBe("42");
  });
  it("gets nothing from the owner's environment", async () => {
    const r = await runInBox("env", box);
    expect(r.out).not.toMatch(/JARI_TEST_SECRET|ANTHROPIC|SECRET|KEY=/);
    expect(r.out).toMatch(/^HOME=\.$/m);
  });
  it("can't see the home folder, the parent folder or this repository", async () => {
    // Linux shows an empty folder where the job's own path goes through one; nothing that is really in it
    for (const p of [homedir(), join(home, "node"), process.cwd()]) {
      const r = await runInBox(`ls -a '${p}'`, box);
      const seen = r.out.split("\n");
      expect(readdirSync(p).filter((f) => f !== "jobs" && seen.includes(f)), p).toEqual([]);
    }
    expect((await runInBox(`cat '${join(process.cwd(), "package.json")}' && echo SEEN`, box)).out).not.toContain("SEEN");
  });
  it("can't follow a link out of its folder", async () => {
    const r = await runInBox(`ln -s '${join(home, "node/owner.secret")}' key; cat key && echo SEEN`, box);
    expect(r.out).not.toMatch(/SEEN|not a real key/);
  });
  it("takes a command with quotes as it is", async () => {
    expect((await runInBox(`echo "a'b" '$HOME' "; echo no"`, box)).out).toBe("a'b $HOME ; echo no");
  });
  it("is stopped whole when time is up, when the person stops, and when it floods", async () => {
    const slow = await runInBox("sleep 60 & sleep 60", box, undefined, 1);
    expect(slow.out).toContain("stopped after 1 seconds");
    expect(slow.ms).toBeLessThan(5000);
    const cut = new AbortController();
    setTimeout(() => cut.abort(), 300);
    expect((await runInBox("sleep 60", box, cut.signal)).out).toBe("[stopped]");
    const flood = await runInBox("yes", box);
    expect(flood.out.endsWith("[too much output]")).toBe(true);
    expect(flood.out.length).toBeLessThan(8100);
  });
  it("leaves nothing behind", () => {
    const b = jobBox({ "a.txt": "x" });
    b.end();
    expect(existsSync(b.dir)).toBe(false);
  });
});
describe("the macOS profile", () => {
  it("quotes a folder with odd characters instead of letting it write rules", () => {
    const p = seatbeltProfile({ dir: '/nowhere/a") (allow file-read* (subpath "/' });
    expect(p).toContain('(subpath "/nowhere/a\\") (allow file-read* (subpath \\"")');
    expect(p.match(/^\(allow file-read\*/gm)).toHaveLength(1);
  });
});
