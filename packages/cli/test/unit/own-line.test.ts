/** The connection an answer streams over, beside the one its payments use. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { ownLine } from "../../src/own-line.js";

describe("an answer on a connection of its own", () => {
  it("streams, and ends when its reader has had enough", async () => {
    let gone = false;
    const s = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d)).on("end", () => {
        res.writeHead(200, { "content-type": "text/event-stream", "x-asked": body });
        res.write("data: 1\n\n");
      });
      res.on("close", () => (gone = true));
    });
    await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
    const cut = new AbortController();
    const r = await ownLine(`http://127.0.0.1:${(s.address() as AddressInfo).port}/ask`, { method: "POST", headers: { "content-type": "text/plain" }, body: "hello", signal: cut.signal });
    expect([r.status, r.headers.get("x-asked")]).toEqual([200, "hello"]);
    const reader = r.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: 1\n\n");
    cut.abort();
    await expect(reader.read()).rejects.toThrow();
    for (let i = 0; i < 100 && !gone; i++) await new Promise((x) => setTimeout(x, 10));
    expect(gone).toBe(true);
    s.close();
  });
  it("says when nobody is there", async () => {
    await expect(ownLine("http://127.0.0.1:1/ask")).rejects.toThrow("ECONNREFUSED");
  });
});
