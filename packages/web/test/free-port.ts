import { createServer, type AddressInfo } from "node:net";

/** A port that nobody has, from the system: with a fixed one, any other program on this computer can stand in the test's way. */
export const freePort = () =>
  new Promise<number>((ok, no) => {
    const s = createServer().once("error", no);
    s.listen(0, "localhost", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => ok(port));
    });
  });
