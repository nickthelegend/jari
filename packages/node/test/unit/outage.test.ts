/** A server that has never reached testnet says that it doesn't know how many seats are taken, and says so quickly. Only this computer: a port nobody listens on, and one that takes the question and never answers. */
import { createServer, type AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { deskAt } from "../outage.js";

const UNKNOWN = { state: "online", seats: { total: 10, taken: null } };

describe("no count since the start", () => {
  it("testnet refuses", async () => {
    const { ask } = deskAt("http://127.0.0.1:9");
    for (let i = 0; i < 2; i++) {
      const { ms, ...said } = await ask();
      expect(said).toEqual(UNKNOWN);
      expect(ms).toBeLessThan(2000);
    }
  });
  it("testnet takes the question and never answers", async () => {
    let asked = 0;
    const silent = createServer((s) => void s.on("data", () => asked++).on("error", () => {}));
    await new Promise<void>((r) => silent.listen(0, "127.0.0.1", r));
    const { ask } = deskAt(`http://127.0.0.1:${(silent.address() as AddressInfo).port}`);
    const all = await Promise.all([ask(), ask(), ask()]);
    all.push(await ask());
    for (const { ms, ...said } of all) {
      expect(said).toEqual(UNKNOWN);
      expect(ms).toBeLessThan(2000);
    }
    expect(asked).toBe(1); // four visitors, one question
    silent.close();
  });
});
