/** /search?q=: everything that fits, by kind. The address holds the question, so a search can be sent to somebody. */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { ASKS, Field, Hit, Nothing } from "../ui/Search";
import { KINDS, useFound, useSettled, type Kind } from "../data/search";

const FIRST = 8;
export function Find() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("q") ?? "";
  const [q, setQ] = useState(asked);
  const [more, setMore] = useState<Partial<Record<Kind, number>>>({});
  const said = useSettled(q);
  // a link inside the page changes the address; typing changes it too, a moment later
  useEffect(() => setQ(asked), [asked]);
  useEffect(() => {
    if (said !== asked && said === q) setParams(said.trim() ? { q: said } : {}, { replace: true });
    // only what was typed moves the address
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [said]);
  const { found, busy, wrong } = useFound(said);
  return (
    <div className="j-page wrap fs-page">
      <h1 className="sr-only">Search</h1>
      <Field value={q} onChange={setQ} autoFocus />
      {!said.trim() ? (
        <div className="fs-none">
          <div>
            {ASKS.slice(0, 2).map((a) => (
              <button key={a} type="button" className="fp-try" onClick={() => setQ(a)}>
                {a}
              </button>
            ))}
          </div>
        </div>
      ) : found.length ? (
        KINDS.map((k) => {
          const mine = found.filter((f) => f.kind === k);
          const n = more[k] ?? FIRST;
          return mine.length ? (
            <section key={k} aria-label={k}>
              <h2>
                {k} <span>{mine.length}</span>
              </h2>
              <div>
                {mine.slice(0, n).map((f) => (
                  <Hit key={f.key} f={f} />
                ))}
                {mine.length > n ? (
                  <button type="button" className="fs-all" onClick={() => setMore({ ...more, [k]: n + 24 })}>
                    {mine.length - n} more
                  </button>
                ) : null}
              </div>
            </section>
          ) : null;
        })
      ) : (
        <Nothing q={said} busy={busy} wrong={wrong} onAsk={setQ} />
      )}
    </div>
  );
}
