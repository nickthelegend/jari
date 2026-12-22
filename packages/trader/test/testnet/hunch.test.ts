/** One real exchange with Anthropic that costs nothing: a key that doesn't exist, and the real prices. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { connect } from "@jari/sdk";
import { Prices } from "../../src/prices.js";

it("a key Anthropic refuses gives no call, and nothing is spent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jari-hunch-"));
  vi.stubEnv("JARI_LOCAL_DIR", dir);
  vi.stubEnv("ANTHROPIC_API_KEY", "not-a-key");
  const d = JSON.parse(readFileSync(new URL("../../../../deployments/testnet.json", import.meta.url), "utf8"));
  const { hunch } = await import("../../src/hunch.js");
  await expect(hunch(new Prices(connect(d).chain, d.contracts.record.feed))).rejects.toThrow("the owner's API key was refused");
  expect(JSON.parse(readFileSync(join(dir, "node/spend.json"), "utf8"))).toMatchObject({ usd: 0, open: {} });
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true });
}, 120_000);
