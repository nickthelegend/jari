/** Reflector's own price history, read from the same contract that settles the calls. No other price source is used. */
import { RECORD, big, native, sv, type Chain, type Coin } from "@jari/sdk";

export interface Tick {
  /** Unix seconds, on a five-minute boundary. */
  at: number;
  price: number;
}
/** Oldest first, for each coin. */
export type History = Record<Coin, Tick[]>;

const asset = (coin: Coin) => sv.vec([sv.symbol("Other"), sv.symbol(coin)]);
const usd = (v: unknown) => Number(big(v)) / 1e14;

export class Prices {
  constructor(
    private readonly chain: Chain,
    readonly feed: string,
  ) {}
  /** The newest tick Reflector has written. */
  last = (): Promise<number> => this.chain.read(this.feed, "last_timestamp", [], (v) => Number(big(native(v))));

  /** The last `n` five-minute prices of every coin, up to 21: that is as many as the contract gives at once. */
  async recent(n = 21): Promise<History> {
    return this.each(async (coin) => {
      const got = await this.chain.read(this.feed, "prices", [asset(coin), sv.u32(n - 1)], (v) => native(v) as { price: bigint; timestamp: bigint }[] | null);
      return (got ?? []).map((p) => ({ at: Number(p.timestamp), price: usd(p.price) })).reverse();
    });
  }
  /** One price an hour for the last `hours` hours, the newest one included. */
  async hourly(hours: number): Promise<History> {
    const end = await this.last();
    return this.each((coin) => Promise.all(Array.from({ length: hours + 1 }, (_, i) => this.at(coin, end - (hours - i) * 3600))));
  }
  /** The price at this tick, or at one of the two before it when Reflector skipped it. */
  private async at(coin: Coin, tick: number): Promise<Tick> {
    for (let at = tick; at > tick - 3 * RECORD.tick; at -= RECORD.tick) {
      const p = await this.chain.read(this.feed, "price", [asset(coin), sv.u64(at)], (v) => native(v) as { price: bigint } | null);
      if (p) return { at, price: usd(p.price) };
    }
    throw new Error(`Reflector has no ${coin} price around ${new Date(tick * 1000).toISOString()}`);
  }
  private async each(f: (coin: Coin) => Promise<Tick[]>): Promise<History> {
    const out = {} as History;
    for (const coin of RECORD.coins) out[coin] = await f(coin);
    return out;
  }
}
