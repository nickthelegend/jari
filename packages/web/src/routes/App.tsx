/** /app: hire a worker with no key (the desk), or ask Ava, the Claude agent, to do it for you. */
import { m as motion } from "motion/react";
import { useSearchParams } from "react-router";
import { AppChat } from "./AppChat";
import { HireDesk } from "./Hire";

const TABS = [
  ["hire", "Hire a worker"],
  ["ava", "Ask Ava"],
] as const;

export function AppPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "ava" || params.get("prompt") ? "ava" : "hire";
  return (
    <div className="page app-page2">
      <div className="wrap">
        <header className="app-top">
          <div>
            <h1 className="h1">{tab === "hire" ? "Hire a worker" : "Ask Ava"}</h1>
            <p className="lede">
              {tab === "hire" ? "Lock some test money and pick who does the job. A contract checks the answer, then pays them or refunds you. No account and no key." : "Ava is a Claude agent that hires, checks and swaps for you, inside a budget its owner can cut off."}
            </p>
          </div>
          <div className="seg" role="tablist" aria-label="How to hire">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setParams(id === "ava" ? { tab: "ava" } : {}, { replace: true })}>
                {tab === id ? <motion.span layoutId="app-tab" className="seg-ind" transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }} /> : null}
                {label}
              </button>
            ))}
          </div>
        </header>
        {tab === "hire" ? <HireDesk /> : <AppChat />}
      </div>
    </div>
  );
}
