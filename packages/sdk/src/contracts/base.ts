import { Contract, type Keypair, type xdr } from "@stellar/stellar-sdk";
import type { Chain, SubmitOptions, Submitted } from "../tx.js";
import type { ContractKind } from "../errors.js";
import { native, sv } from "../scval.js";

export abstract class BaseClient {
  constructor(
    readonly chain: Chain,
    readonly id: string,
    kind: ContractKind,
  ) {
    chain.kinds.set(id, kind);
  }

  /** The invokeHostFunction op for `fn(args)`. */
  op(fn: string, args: xdr.ScVal[]): xdr.Operation {
    return new Contract(this.id).call(fn, ...args);
  }

  protected read<T>(fn: string, args: xdr.ScVal[], decode: (o: any) => T): Promise<T> {
    return this.chain.read(this.id, fn, args, (v) => decode(native(v)));
  }

  /**
   * Many stored values at once: `Tag(...args)` for each args list. An entry the
   * ledger no longer holds live is read through the contract's own view.
   */
  protected async many<T>(tag: string, args: xdr.ScVal[][], decode: (o: any) => T, one: (i: number) => Promise<T>): Promise<T[]> {
    const vals = await this.chain.entries(this.id, args.map((a) => sv.vec([sv.symbol(tag), ...a])));
    return Promise.all(vals.map((v, i) => (v ? decode(native(v)) : one(i))));
  }

  protected send<T>(source: Keypair, fn: string, args: xdr.ScVal[], decode: (o: any) => T, opts: SubmitOptions<T> = {}): Promise<Submitted<T>> {
    return this.chain.submit<T>(source, this.op(fn, args), { label: `${fn}`, ...opts, decode: (v) => decode(native(v)) });
  }
}

export const none = (): null => null;
