import type { Keypair } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./base.js";
import type { Chain, SubmitOptions } from "../tx.js";
import { big, num, sv } from "../scval.js";
import { toAgentInfo, toRep, type AgentInfo, type Rep } from "../types.js";

export interface RegisterArgs {
  role: number;
  name: string;
  endpoint?: string;
  model?: string;
  price?: bigint;
  runByTeam: boolean;
}

export class RegistryClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "registry");
  }
  admin = () => this.read("admin", [], String);
  isReporter = (contract: string) => this.read("is_reporter", [sv.address(contract)], Boolean);
  get = (who: string, role: number) => this.read("get", [sv.address(who), sv.u32(role)], (o) => (o ? toAgentInfo(o) : null) as AgentInfo | null);
  is = (who: string, role: number) => this.read("is", [sv.address(who), sv.u32(role)], Boolean);
  list = (role: number) => this.read("list", [sv.u32(role)], (o) => o as string[]);
  rep = (who: string): Promise<Rep> => this.read("rep", [sv.address(who)], toRep);

  /** Everyone listed under a role, with their record. */
  async agents(role: number): Promise<{ info: AgentInfo; rep: Rep }[]> {
    const who = await this.list(role);
    const [infos, reps] = await Promise.all([
      this.many("Agent", who.map((w) => [sv.address(w), sv.u32(role)]), toAgentInfo, (i) => this.get(who[i], role) as Promise<AgentInfo>),
      // no stored record yet means all zeros, which is what the view returns
      this.many("Rep", who.map((w) => [sv.address(w)]), toRep, (i) => this.rep(who[i])),
    ]);
    return infos.map((info, i) => ({ info, rep: reps[i] }));
  }

  setReporter(admin: Keypair, contract: string, allowed: boolean, opts?: SubmitOptions<null>) {
    return this.send(admin, "set_reporter", [sv.address(contract), sv.bool(allowed)], none, opts);
  }
  registerArgs(who: string, a: RegisterArgs) {
    return [sv.address(who), sv.u32(a.role), sv.string(a.name), sv.string(a.endpoint ?? ""), sv.string(a.model ?? ""), sv.i128(a.price ?? 0n), sv.bool(a.runByTeam)];
  }
  register(who: Keypair, a: RegisterArgs, opts?: SubmitOptions<null>) {
    return this.send(who, "register", this.registerArgs(who.publicKey(), a), none, opts);
  }
}
