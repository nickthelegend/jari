import { createServer } from "node:net";

/**
 * Free on every address "localhost" can mean. Another app may hold a port on one of these four only, and a browser could
 * then open that app from our link; the system lets us have the others, so each is asked for by name. A computer without
 * IPv6 can't have an app there, so only a port that is taken, or not allowed, counts as not free.
 */
export async function free(port: number): Promise<boolean> {
  for (const host of ["127.0.0.1", "0.0.0.0", "::1", "::"]) {
    const taken = await new Promise<boolean>((done) => {
      const s = createServer();
      s.once("error", (e: NodeJS.ErrnoException) => done(e.code === "EADDRINUSE" || e.code === "EACCES"));
      s.listen(port, host, () => s.close(() => done(false)));
    });
    if (taken) return false;
  }
  return true;
}
