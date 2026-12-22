/** /app: hire a worker with no key (the counter), or ask Ava, the Claude agent, to do it for you. */
import { m as motion } from "motion/react";
import { useSearchParams } from "react-router";
import { AppChat } from "./AppChat";
import { HireDesk } from "./Hire";

const TABS = [
  ["hire", "Hire"],
  ["ava", "Ask Ava"],
] as const;

export function AppPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "ava" || params.get("prompt") ? "ava" : "hire";
  return (
    <div className={`page app-page ${tab === "ava" ? "app-ava" : ""}`}>
      <h1 className="sr-only">{tab === "hire" ? "Hire a worker" : "Ask Ava"}</h1>
      <div className="seg app-seg" role="tablist" aria-label="How to hire">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setParams(id === "ava" ? { tab: "ava" } : {}, { replace: true })}>
            {tab === id ? <motion.span layoutId="app-tab" className="seg-ind" transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }} /> : null}
            {label}
          </button>
        ))}
      </div>
      {tab === "hire" ? (
        <HireDesk />
      ) : (
        <div className="wrap">
          <AppChat />
        </div>
      )}
    </div>
  );
}
