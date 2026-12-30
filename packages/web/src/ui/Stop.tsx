/**
 * The stop button and what it asks before it stops anything. The browser never holds the owner key:
 * the agent server's owner route sends the revoke when that server holds the key on this machine,
 * otherwise the panel shows the command the owner runs.
 */
import { useState } from "react";
import { ownerRevoke, type HealthState } from "../data/api";
import { units } from "../data/format";
import { Details, plain } from "./Broken";
import { Facts, Panel } from "./Drawer";
import { Addr, Copy, TxLink } from "./primitives";

export const revokeCmd = (id: string) => `stellar contract invoke --id ${id} --source "\${OWNER_IDENTITY:?Set OWNER_IDENTITY to your Stellar CLI identity}" --network testnet -- revoke`;

export function StopButton({ budgetId, owner, balance, health, revoked, small = false }: { budgetId: string; owner: string; balance: bigint; health: HealthState; revoked: boolean; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const [st, setSt] = useState<{ s: "idle" | "sending" | "done" | "error"; msg?: string; tx?: string; returned?: string }>({ s: "idle" });
  const server = health.state === "up" && health.health.owner === "ready" && health.health.contracts?.budget === budgetId;
  const off = revoked || st.s === "done";
  const stop = async () => {
    setSt({ s: "sending" });
    try {
      const r = await ownerRevoke(budgetId);
      setSt({ s: "done", tx: r.tx.hash, returned: r.returned });
    } catch (e) {
      setSt({ s: "error", msg: (e as Error).message });
    }
  };
  return (
    <>
      {small ? (
        <button type="button" className="btn btn-danger btn-sm" onClick={() => setOpen(true)} disabled={off} aria-haspopup="dialog">
          {off ? "Stopped" : "Stop Ava"}
        </button>
      ) : (
        <button type="button" className="stop" data-down={off || undefined} onClick={() => setOpen(true)} disabled={off} aria-haspopup="dialog" aria-label={off ? "Ava is stopped" : "Stop Ava"}>
          <img src="/art/stop-up.webp" alt="" width={1200} height={1200} />
          <img src="/art/stop-down.webp" alt="" width={1200} height={1200} />
        </button>
      )}
      <Panel title="Stop Ava" open={open} onClose={() => setOpen(false)}>
        {st.s === "done" ? (
          <>
            <p className="stop-big" role="status">
              {st.returned} <small>back with the owner</small>
            </p>
            <TxLink hash={st.tx!} label="Open on chain" />
          </>
        ) : (
          <>
            <p className="stop-big">
              {units(balance, 2)} <small>USDC goes back</small>
            </p>
            <Facts
              rows={[
                ["At once", "Every later spend fails on chain"],
                ["In the same transaction", "Idle money returns to the owner"],
                ["Open channels", "Start closing. Sellers can still settle what she already signed, then the rest comes back"],
                ["Undo", "None. She needs a new budget"],
                ["Owner", <Addr key="o" a={owner} copy />],
              ]}
            />
            {st.s === "error" ? (
              <div role="alert">
                <h3>{plain(st.msg ?? "")}</h3>
                <Details error={st.msg ?? ""} />
              </div>
            ) : null}
            {server ? (
              <button type="button" className="btn btn-primary btn-xl" onClick={() => void stop()} disabled={st.s === "sending"}>
                {st.s === "sending" ? "Stopping" : "Stop her now"}
              </button>
            ) : (
              <>
                <h3>Only the owner can</h3>
                <p>
                  {health.state === "up"
                    ? health.health.owner !== "ready"
                      ? "The agent server is running without the owner key."
                      : "The agent server spends through a different budget."
                    : "This browser never holds the owner key."}{" "}
                  Run this as the owner:
                </p>
                <div className="term">
                  <code>{revokeCmd(budgetId)}</code>
                  <Copy text={revokeCmd(budgetId)} label="Copy command" />
                </div>
              </>
            )}
          </>
        )}
      </Panel>
    </>
  );
}
