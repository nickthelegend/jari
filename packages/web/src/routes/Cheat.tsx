/** Six lies to our live contracts. Every press sends a real testnet transaction, and the contract refuses it in front of you. */
import { useEffect, useRef, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { Cheater, LIES, LIE_FOR, NotRefused, TESTNET, type LieId, type Refusal } from "@jari/sdk";
import { Icon, Pic } from "../ui/primitives";
import { P, errText } from "../data/chain";
import { store } from "../data/local";
import "../styles/cheat.css";

const ART: Record<LieId, [string, number, number]> = {
  swap: ["call-sealed", 625, 817],
  early: ["call-open", 704, 1000],
  again: ["call-missed", 1000, 788],
  self: ["chair-you", 1254, 1254],
  twice: ["coin", 320, 280],
  empty: ["escrow-box", 640, 640],
};
const KEPT = "jari.cheat.v1";
interface Kept {
  secret: string;
  /** When this wallet was made: its sealed call is open for 12 hours. */
  at: number;
  got: Partial<Record<LieId, Refusal>>;
}
const fresh = (): Kept => ({ secret: Keypair.random().secret(), at: Date.now(), got: {} });
function saved(): Kept {
  try {
    const k = JSON.parse(store.get(KEPT) ?? "") as Kept;
    Keypair.fromSecret(k.secret);
    if (k.got && k.at) return k;
  } catch {
    /* nothing kept, or damaged: a new one */
  }
  return fresh();
}
type Odd = { text: string; hash?: string; worked?: boolean };

export function Cheat() {
  const [kept, setKept] = useState(saved);
  const [line, setLine] = useState<LieId[]>([]); // what waits, the one being sent first
  const [step, setStep] = useState(""), [odd, setOdd] = useState<Partial<Record<LieId, Odd>>>({});
  const busy = useRef(false), here = useRef(true), one = useRef<Cheater | null>(null);
  useEffect(() => ((here.current = true), () => void (here.current = false)), []);
  const save = (k: Kept) => (store.set(KEPT, JSON.stringify(k)), setKept(k));

  // one wallet sends one transaction at a time, so they stand in line
  useEffect(() => {
    const id = line[0];
    if (!id || busy.current) return;
    busy.current = true;
    void (async () => {
      let k = saved();
      if (Date.now() - k.at > LIE_FOR * 1000) k = { ...fresh(), got: k.got }; // a new wallet; what was refused before stays refused
      store.set(KEPT, JSON.stringify(k));
      try {
        const me = Keypair.fromSecret(k.secret);
        const c = one.current?.wallet.publicKey() === me.publicKey() ? one.current : (one.current = new Cheater(P, me));
        await c.prepare((s) => here.current && setStep(s), id);
        if (here.current) setStep("Sending");
        const r = await c.tell(id);
        k = { ...k, got: { ...k.got, [id]: r } };
        store.set(KEPT, JSON.stringify(k));
        if (here.current) setKept(k);
      } catch (e) {
        if (here.current) setOdd((o) => ({ ...o, [id]: e instanceof NotRefused ? { text: e.worked ? "It got through. That's our mistake." : "It failed for another reason.", hash: e.hash, worked: e.worked } : { text: errText(e) } }));
      } finally {
        busy.current = false;
        if (here.current) setStep(""), setLine((l) => l.slice(1));
      }
    })();
  }, [line]);
  const send = (...ids: LieId[]) => {
    setOdd((o) => Object.fromEntries(Object.entries(o).filter(([k]) => !ids.includes(k as LieId))));
    setLine((l) => [...l, ...ids.filter((i) => !l.includes(i))]);
  };
  const left = LIES.filter((l) => !kept.got[l.id]).map((l) => l.id), refused = LIES.length - left.length;

  return (
    <div className="j-page wrap ch">
      <header>
        <h1 className="j-h1">Try to cheat.</h1>
        <p aria-live="polite">{refused ? <><b>{refused} of {LIES.length}</b> refused</> : "Real transactions, test money"}</p>
        {left.length ? (
          <button type="button" className="btn btn-primary btn-xl" disabled={line.length > 0} onClick={() => send(...left)}>
            {line.length ? "Sending" : refused ? "Send the rest" : "Send all six"}
          </button>
        ) : (
          <button type="button" className="btn btn-dark btn-xl" onClick={() => (setOdd({}), save(fresh()))}>
            Start again
          </button>
        )}
      </header>
      <ul>
        {LIES.map((l) => {
          const [src, w, h] = ART[l.id], got = kept.got[l.id], wrong = odd[l.id], now = line[0] === l.id, waits = line.includes(l.id);
          const hash = got?.hash ?? wrong?.hash;
          return (
            <li key={l.id} data-lie={l.id} data-is={got ? "refused" : wrong ? "odd" : now ? "sending" : waits ? "waiting" : "ready"}>
              <Pic className="ch-art" src={`/art/${src}.webp`} alt="" width={w} height={h} eager />
              {got ? (
                <>
                  <b className="ch-mark">Refused</b>
                  <Pic className="ch-stamp" src="/art/stamp.webp" alt="" width={685} height={900} eager />
                </>
              ) : null}
              <h2>{l.lie}</h2>
              {got ? (
                <p>{l.why}</p>
              ) : wrong ? (
                <p role="alert">{wrong.text}</p>
              ) : waits ? (
                <p>{now ? step || "Sending" : "Next"}</p>
              ) : null}
              {hash ? (
                <a href={`${TESTNET.explorer}/tx/${hash}`} target="_blank" rel="noreferrer" aria-label={`${l.lie}: see it on Stellar`}>
                  See it on Stellar
                </a>
              ) : null}
              {!got && !waits ? (
                <button type="button" onClick={() => send(l.id)} aria-label={`${wrong ? "Try again" : "Try"}: ${l.lie}`}>
                  <Icon name="arrow" size={22} weight="bold" />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
