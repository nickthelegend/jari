import type { Keypair, xdr } from "@stellar/stellar-sdk";
import { BaseClient, none } from "./base.js";
import type { Chain, SubmitOptions } from "../tx.js";
import { big, num, sv } from "../scval.js";
import { toChannel, toPlan, toSub, type Channel, type Plan, type Sub } from "../types.js";

export interface ListPlanArgs {
  provider: string;
  token: string;
  name: string;
  callsPerPeriod: number;
  pricePerPeriod: bigint;
  periodSecs: bigint;
  resale: boolean;
  wholesalePerCall: bigint;
  royaltyBps: number;
}
export interface OpenChannelArgs {
  payer: string;
  payee: string;
  token: string;
  deposit: bigint;
  /** ed25519 public key (hex) that signs commitments. */
  commitKey: string;
  plan: bigint | null;
  pricePerCall: bigint;
  refundWait: bigint;
}

export class MarketClient extends BaseClient {
  constructor(chain: Chain, id: string) {
    super(chain, id, "market");
  }
  admin = () => this.read("admin", [], String);
  registry = () => this.read("registry", [], String);
  plan = (id: bigint | number): Promise<Plan> => this.read("plan", [sv.u64(id)], toPlan);
  planCount = () => this.read("plan_count", [], big);
  sub = (id: bigint | number): Promise<Sub> => this.read("sub", [sv.u64(id)], toSub);
  subCount = () => this.read("sub_count", [], big);
  channel = (id: bigint | number): Promise<Channel> => this.read("channel", [sv.u64(id)], toChannel);
  channelCount = () => this.read("channel_count", [], big);
  allocation = (reseller: string, plan: bigint | number) => this.read("allocation", [sv.address(reseller), sv.u64(plan)], num);
  /** The bytes a payer signs for (ch, cumulative, calls), as the contract builds them. */
  commitmentMessage = (ch: bigint | number, cumulative: bigint, calls: number) =>
    this.read("commitment_message", [sv.u64(ch), sv.i128(cumulative), sv.u32(calls)], (o) => Buffer.from(o as Uint8Array));

  plans = (ids: (bigint | number)[]): Promise<Plan[]> => this.many("Plan", ids.map((i) => [sv.u64(i)]), toPlan, (i) => this.plan(ids[i]));
  subs = (ids: (bigint | number)[]): Promise<Sub[]> => this.many("Sub", ids.map((i) => [sv.u64(i)]), toSub, (i) => this.sub(ids[i]));
  /** Every subscription ever made, oldest first. */
  allSubs = async (): Promise<Sub[]> => this.subs(Array.from({ length: Number(await this.subCount()) }, (_, i) => i));
  channels = (ids: (bigint | number)[]): Promise<Channel[]> => this.many("Channel", ids.map((i) => [sv.u64(i)]), toChannel, (i) => this.channel(ids[i]));

  listPlanArgs(a: ListPlanArgs): xdr.ScVal[] {
    return [
      sv.address(a.provider),
      sv.address(a.token),
      sv.string(a.name),
      sv.u32(a.callsPerPeriod),
      sv.i128(a.pricePerPeriod),
      sv.u64(a.periodSecs),
      sv.bool(a.resale),
      sv.i128(a.wholesalePerCall),
      sv.u32(a.royaltyBps),
    ];
  }
  listPlan(provider: Keypair, a: Omit<ListPlanArgs, "provider">, opts?: SubmitOptions<bigint>) {
    return this.send(provider, "list_plan", this.listPlanArgs({ ...a, provider: provider.publicKey() }), big, opts);
  }
  subscribeArgs(subscriber: string, plan: bigint | number, periods: number): xdr.ScVal[] {
    return [sv.address(subscriber), sv.u64(plan), sv.u32(periods)];
  }
  subscribe(subscriber: Keypair, plan: bigint | number, periods: number, opts?: SubmitOptions<bigint>) {
    return this.send(subscriber, "subscribe", this.subscribeArgs(subscriber.publicKey(), plan, periods), big, opts);
  }
  claimPeriod(provider: Keypair, sub: bigint | number, period: number, receiptHash: string, opts?: SubmitOptions<null>) {
    return this.send(provider, "claim_period", [sv.address(provider.publicKey()), sv.u64(sub), sv.u32(period), sv.bytes32(receiptHash)], none, opts);
  }
  cancelSub(subscriber: Keypair, sub: bigint | number, opts?: SubmitOptions<bigint>) {
    return this.send(subscriber, "cancel_sub", [sv.address(subscriber.publicKey()), sv.u64(sub)], big, opts);
  }
  buyWholesale(reseller: Keypair, plan: bigint | number, calls: number, opts?: SubmitOptions<number>) {
    return this.send(reseller, "buy_wholesale", [sv.address(reseller.publicKey()), sv.u64(plan), sv.u32(calls)], num, opts);
  }
  openChannelArgs(a: OpenChannelArgs): xdr.ScVal[] {
    return [
      sv.address(a.payer),
      sv.address(a.payee),
      sv.address(a.token),
      sv.i128(a.deposit),
      sv.bytes32(a.commitKey),
      sv.option(a.plan, sv.u64),
      sv.i128(a.pricePerCall),
      sv.u64(a.refundWait),
    ];
  }
  openChannel(payer: Keypair, a: Omit<OpenChannelArgs, "payer">, opts?: SubmitOptions<bigint>) {
    return this.send(payer, "open_channel", this.openChannelArgs({ ...a, payer: payer.publicKey() }), big, opts);
  }
  settle(payee: Keypair, ch: bigint | number, cumulative: bigint, calls: number, sig: string | Uint8Array, opts?: SubmitOptions<null>) {
    return this.send(payee, "settle", [sv.address(payee.publicKey()), sv.u64(ch), sv.i128(cumulative), sv.u32(calls), sv.bytes64(sig)], none, opts);
  }
  close(payee: Keypair, ch: bigint | number, cumulative: bigint, calls: number, sig: string | Uint8Array, opts?: SubmitOptions<null>) {
    return this.send(payee, "close", [sv.address(payee.publicKey()), sv.u64(ch), sv.i128(cumulative), sv.u32(calls), sv.bytes64(sig)], none, opts);
  }
  closeStart(payer: Keypair, ch: bigint | number, opts?: SubmitOptions<bigint>) {
    return this.send(payer, "close_start", [sv.address(payer.publicKey()), sv.u64(ch)], big, opts);
  }
  finalize(caller: Keypair, ch: bigint | number, opts?: SubmitOptions<null>) {
    return this.send(caller, "finalize", [sv.u64(ch)], none, opts);
  }
  topUp(payer: Keypair, ch: bigint | number, amount: bigint, opts?: SubmitOptions<null>) {
    return this.send(payer, "top_up", [sv.address(payer.publicKey()), sv.u64(ch), sv.i128(amount)], none, opts);
  }
}
