/** `pnpm start` prints a link with "localhost" in it, and a browser may take that for ::1 or for 127.0.0.1. */
import { createServer, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { describe, expect, it } from "vitest";
import { free } from "../../../../scripts/port.ts";

const v6 = Object.values(networkInterfaces()).flat().some((a) => a?.address === "::1");

describe("a port for pnpm start", () => {
  for (const host of ["::1", "127.0.0.1"]) {
    it.skipIf(host === "::1" && !v6)(`isn't free while another app has it on ${host} only`, async () => {
      const other = createServer();
      await new Promise<void>((ok, no) => other.once("error", no).listen(0, host, ok));
      const { port } = other.address() as AddressInfo;
      const taken = !(await free(port));
      await new Promise((ok) => other.close(ok));
      expect(taken).toBe(true);
      expect(await free(port)).toBe(true);
    });
  }
});
