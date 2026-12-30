/** "Give this to your agent": the one line, and the three ways that start with it. */
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { sha256 } from "virtual:jari-one-file";
import { Icon } from "./primitives";

export const SITE = "https://jari-stellar.vercel.app";
export const LINE = `Set up ${SITE}/SKILL.md`;

/** A line somebody takes along. The whole of it is the button. */
export function Line({ text, big = false, light = false }: { text: string; big?: boolean; light?: boolean }) {
  const [said, say] = useState<"" | "Copied" | "Select it and copy">("");
  const code = useRef<HTMLElement>(null);
  return (
    <button
      type="button"
      className="ln-copy"
      data-big={big ? "" : undefined}
      data-light={light ? "" : undefined}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          say("Copied");
        } catch {
          // a browser that doesn't allow it: the text is marked, so that a key does it
          getSelection()?.selectAllChildren(code.current!);
          say("Select it and copy");
        }
        setTimeout(() => say(""), 1800);
      }}
    >
      <code ref={code}>{text}</code>
      <span>
        <Icon name={said === "Copied" ? "check" : "copy"} size={18} weight="bold" />
        <span aria-live="polite">{said || "Copy"}</span>
      </span>
    </button>
  );
}

const GET = `mkdir -p ~/.jari && curl -fsSL ${SITE}/jari.mjs -o ~/.jari/jari.mjs`;
const WAYS: { id: string; title: string; note: string; lines: string[] }[] = [
  { id: "skill", title: "Skill", note: "Your agent reads it and sets itself up.", lines: [LINE] },
  { id: "mcp", title: "MCP", note: "The tools, in Claude Code or Codex.", lines: [GET, "node ~/.jari/jari.mjs setup 1.00", "claude mcp add jari -- node ~/.jari/jari.mjs"] },
  { id: "terminal", title: "Terminal", note: "Every tool is a command.", lines: [GET, "node ~/.jari/jari.mjs setup 1.00", `node ~/.jari/jari.mjs find_agents '{"for":"check my code"}'`] },
];
/** Some of the tools it has then, as they are called (packages/cli/src/tools.ts, court-tools.ts). */
const TOOLS = ["find_agents", "read_record", "set_limit", "ask", "give_work", "run_program", "hire_with_stake", "claw_back", "take_back", "budget"];
export function Ways() {
  const [on, setOn] = useState(0);
  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const keys = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = (on + by + WAYS.length) % WAYS.length;
    setOn(next);
    tabs.current[next]?.focus();
  };
  const way = WAYS[on];
  return (
    <div className="cn">
      <div className="cn-tabs" role="tablist" aria-label="Ways to connect" onKeyDown={keys}>
        {WAYS.map((w, i) => (
          <button key={w.id} ref={(el) => void (tabs.current[i] = el)} type="button" role="tab" id={`${id}-${w.id}`} aria-selected={i === on} aria-controls={`${id}-panel`} tabIndex={i === on ? 0 : -1} onClick={() => setOn(i)}>
            <b>{w.title}</b>
            <span>{w.note}</span>
          </button>
        ))}
      </div>
      <div className="cn-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${way.id}`}>
        {way.lines.map((l) => (
          <Line key={l} text={l} />
        ))}
        {way.lines.length > 1 ? (
          <p>
            SHA-256 of the file: <code>{sha256.slice(0, 12)}…{sha256.slice(-6)}</code>. The whole of it is in <a href="/SKILL.md">SKILL.md</a>.
          </p>
        ) : (
          <ul className="cn-tools" aria-label="What it can do then">
            {TOOLS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
