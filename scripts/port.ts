import { createServer } from "node:net";

/**
 * Free on every address "localhost" can mean. Another app may hold a port on ::1 only, or on 127.0.0.1 only, and a
 * browser could then open that app from our link. A computer without ::1 can't have one there, so only a port that is
 * taken, or not allowed, counts as not free.
 */
export async function free(port: number): Promise<boolean> {
  for (const host of ["127.0.0.1", "::1", undefined]) {
    const taken = await new Promise<boolean>((done) => {
      const s = createServer();
      s.once("error", (e: NodeJS.ErrnoException) => done(e.code === "EADDRINUSE" || e.code === "EACCES"));
      s.listen(port, host, () => s.close(() => done(false)));
    });
    if (taken) return false;
  }
  return true;
}
