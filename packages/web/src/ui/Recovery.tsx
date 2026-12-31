import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { scValToNative } from "@stellar/stellar-sdk";
import { useLocation, useNavigate } from "react-router";
import { P, forget } from "../data/chain";
import { changed, clearPending, pendingKey, recovering, verdict, type Pending } from "../data/pending";
import { hasPaid, limitOf, reconcileChats, refreshLimits, refreshSubs, refreshWallet, wallet } from "../data/seat";
import { refreshGains } from "../data/gain";

const CONFIRMED = "Stellar confirmed your payment.";

function watch(update: () => void) {
  const events = [changed, "pageshow", "storage"];
  events.forEach((e) => window.addEventListener(e, update));
  return () => events.forEach((e) => window.removeEventListener(e, update));
}

/** Gate the purchase page before it mounts. Reconciliation is read-only. */
export function Recovery({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const go = useNavigate();
  const key = pendingKey(wallet().publicKey(), pathname);
  const saved = useSyncExternalStore(watch, () => JSON.stringify(recovering(key)));
  const [notice, setNotice] = useState("");
  // Good news leaves by itself. Anything else stays until the page is left.
  useEffect(() => {
    if (notice !== CONFIRMED) return;
    const t = setTimeout(() => setNotice(""), 8_000);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    if (saved === "null") return;
    const attempt: Pending = JSON.parse(saved);
    const { kind, hashes, until } = attempt;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    const read = async () => {
      if (!live || reading) return;
      reading = true;
      clearTimeout(timer);
      try {
        if (!navigator.onLine) return;
        const results = await Promise.all(hashes.map((h) => P.chain.server.getTransaction(h).catch(() => null)));
        const status = verdict(results, until);
        if (!live || status === "waiting") return;
        // What was bought is shown once the wallet has read it. Stellar has said yes, so that may not hold the page forever.
        const late = Date.now() / 1000 > until + 600;
        let to: string | undefined;
        if (status === "paid") {
          const tx = results.find((r) => r?.status === "SUCCESS");
          const id = tx?.returnValue && String(scValToNative(tx.returnValue));
          if (kind === "seat") {
            const subs = await refreshSubs();
            if (id && !late && !subs.some((s) => String(s.id) === id)) return;
          } else if (kind === "gain") {
            const mine = await refreshGains();
            if (id && !late && !mine.some((m) => String(m.rental.k) === id)) {
              const [rental] = await P.gain!.rentals([{ who: wallet().publicKey(), k: Number(id) }]);
              if (!rental || rental.endsAt > Date.now() / 1000) return;
            }
          } else if (kind === "limit") {
            await refreshLimits();
            if (id && !late && !limitOf(id)) return;
            reconcileChats();
          } else if (typeof kind === "object") to = `/work/${kind.job}`;
          else if (kind === "start" && id) to = `/split/${id}`;
          forget("work:mine", "court:orders", "split:all");
          hasPaid();
          void refreshWallet();
        }
        if (!live) return;
        live = false;
        clearPending(key, attempt);
        if (to) void go(to, { replace: true });
        else setNotice(status === "paid" ? CONFIRMED : status === "failed" ? "Payment failed on Stellar." : status === "unknown" ? "Stellar history unavailable. Check your wallet before retrying." : "Payment expired. Check your wallet before retrying.");
        window.dispatchEvent(new Event(changed));
      } catch {
        // Even after confirmation, wait for the wallet read to catch up.
      } finally {
        reading = false;
        if (live) timer = setTimeout(read, 2500);
      }
    };
    void read();
    window.addEventListener("online", read);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("online", read);
    };
  }, [key, saved, go]);
  if (saved !== "null") return <p className="j-page wrap" role="status">Checking your payment</p>;
  return <>{notice && <p className="j-noted" data-leaves={notice === CONFIRMED ? "" : undefined} role="status">{notice}</p>}{children}</>;
}
