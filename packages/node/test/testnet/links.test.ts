/** Links on the real internet that lead somewhere private. */
import { describe, expect, it } from "vitest";
import { publicGet } from "../../src/public-net.js";

describe("links into private places, on the real internet", () => {
  it("refuses a public name that points inside, on the address it would dial", async () => {
    // sslip.io answers with the address written in the name
    for (const name of ["127-0-0-1.sslip.io", "10-0-0-5.sslip.io", "169-254-169-254.sslip.io"]) await expect(publicGet(new URL(`http://${name}/`), { accept: "*/*", maxBytes: 1000 }), name).rejects.toThrow("private address");
  });
  it("refuses a redirect from a public page to a private one", async () => {
    for (const to of ["http://127.0.0.1:80/desk", "http://169.254.169.254/latest/meta-data/", "http://10-0-0-5.sslip.io/"]) await expect(publicGet(new URL(`https://postman-echo.com/redirect-to?url=${encodeURIComponent(to)}`), { accept: "*/*", maxBytes: 1000 }), to).rejects.toThrow("private address");
  });
  it("still reads a public page, unpacked, and no more of it than asked", async () => {
    const r = await publicGet(new URL("https://example.com/"), { accept: "text/html", maxBytes: 300 });
    expect([r.status, r.body.length, r.body.toString().toLowerCase().includes("<!doctype html")]).toEqual([200, 300, true]);
  });
});
