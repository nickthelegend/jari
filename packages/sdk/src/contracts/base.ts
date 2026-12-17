import { Contract, type Keypair, type xdr } from "@stellar/stellar-sdk";
import type { Chain, SubmitOptions, Submitted } from "../tx.js";
import type { ContractKind } from "../errors.js";
import { native } from "../scval.js";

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

  protected send<T>(source: Keypair, fn: string, args: xdr.ScVal[], decode: (o: any) => T, opts: SubmitOptions<T> = {}): Promise<Submitted<T>> {
    return this.chain.submit<T>(source, this.op(fn, args), { label: `${fn}`, ...opts, decode: (v) => decode(native(v)) });
  }
}

export const none = (): null => null;
