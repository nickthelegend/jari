import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { envName } from "../../src/catalog.js";
import { ROLES, identityMode, localIdentities } from "../../src/mint.js";
import { localKeys } from "../../src/workers.js";

const dir = mkdtempSync(join(tmpdir(), "pumasi-ids-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("where the server's keys come from", () => {
  it("never mints when the environment already has a team key", () => {
    expect(identityMode({ env: { [envName("ava")]: "x" }, anthropic: true, saved: true })).toBe("env");
    expect(identityMode({ env: { [envName("verSchema")]: "x" }, anthropic: true, saved: false })).toBe("env");
  });
  it("mints with an Anthropic key and nothing else", () => {
    expect(identityMode({ env: {}, anthropic: true, saved: false })).toBe("mint");
    expect(identityMode({ env: { [envName("ava")]: "" }, anthropic: true, saved: false })).toBe("mint");
  });
  it("reuses what an earlier start minted, with or without the Anthropic key", () => {
    expect(identityMode({ env: {}, anthropic: true, saved: true })).toBe("local");
    expect(identityMode({ env: {}, anthropic: false, saved: true })).toBe("local");
  });
  it("makes nothing without an Anthropic key, or when told not to", () => {
    expect(identityMode({ env: {}, anthropic: false, saved: false })).toBe("none");
    expect(identityMode({ env: { PUMASI_MINT: "off" }, anthropic: true, saved: false })).toBe("none");
  });
});

describe("private key files", () => {
  it("makes one key per role, mode 600, and reads the same ones back", () => {
    const f = join(dir, "deep", "agents.env");
    const a = localIdentities(f);
    expect(Object.keys(a).sort()).toEqual([...ROLES].sort());
    expect(new Set(Object.values(a).map((k) => k.publicKey())).size).toBe(ROLES.length);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    const b = localIdentities(f);
    for (const r of ROLES) expect(b[r].publicKey()).toBe(a[r].publicKey());
  });
  it("keeps the keys it has and only makes the missing ones", () => {
    const f = join(dir, "partial.env");
    const a = localIdentities(f);
    writeFileSync(f, readFileSync(f, "utf8").split("\n").filter((l) => !l.startsWith(`${envName("relay")}=`)).join("\n"));
    const b = localIdentities(f);
    expect(b.ava.publicKey()).toBe(a.ava.publicKey());
    expect(b.relay.publicKey()).not.toBe(a.relay.publicKey());
  });
  it("worker keys are kept the same way", () => {
    const f = join(dir, "workers.json");
    const a = localKeys(f, ["quill", "smudge"]);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(localKeys(f, ["quill", "smudge"]).quill.publicKey()).toBe(a.quill.publicKey());
    expect(localKeys(f, ["quill", "extra" as never]).quill.publicKey()).toBe(a.quill.publicKey());
  });
});
