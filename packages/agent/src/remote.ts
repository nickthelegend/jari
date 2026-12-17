/**
 * The tools reach the team-run agents over their real HTTP endpoints (the
 * same ones registered on chain), whether the tools run inside the agent
 * server (Ava) or in another process (the MCP server).
 */
import { payingFetch } from "@pumasi/pay";
import type { ProviderId, VerifierId } from "./catalog.js";
import { Refused } from "./services.js";
import type { Remote } from "./tools.js";

export class HttpRemote implements Remote {
  constructor(readonly base: string) {}

  baseUrl() {
    return this.base.replace(/\/$/, "");
  }

  private async post(path: string, body: unknown, raw = false): Promise<any> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl()}${path}`, {
        method: "POST",
        headers: { "content-type": raw ? "text/plain; charset=utf-8" : "application/json" },
        body: raw ? String(body) : JSON.stringify(body),
      });
    } catch (e) {
      throw new Refused("agent_unreachable", `the Pumasi agent server at ${this.baseUrl()} is not reachable (${(e as Error).message}); start it with pnpm --filter @pumasi/agent start`, 503);
    }
    const out: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Refused(out.code ?? `http_${res.status}`, out.error ?? `HTTP ${res.status} from ${path}`, res.status);
    return out;
  }

  work(provider: ProviderId, job: string, idx: number) {
    return this.post(`/providers/${provider}/work`, { job, idx });
  }
  attest(verifier: VerifierId, job: string, idx: number) {
    return this.post(`/verifiers/${verifier}/attest`, { job, idx });
  }
  relayCall(c: { channel: string; cumulative: string; calls: number; sig: string }, input: { url: string; instructions?: string }) {
    return this.post(`/relay/call`, { commitment: c, input });
  }
  async putContent(text: string): Promise<string> {
    return (await this.post(`/content`, text, true)).hash;
  }
  payingFetch(secret: string, onProgress?: (e: any) => void) {
    return payingFetch({ secret, onProgress });
  }
}
