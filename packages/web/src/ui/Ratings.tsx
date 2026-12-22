/** Stars and a few words from people whose seat was paid for. Nothing is shown when there are none. */
import { useState } from "react";
import { RATING_BYTES, ratingRoom, type Rating } from "@jari/sdk";
import { short } from "../data/format";
import { errText } from "../data/chain";
import { accountUrl } from "../data/recorded";
import type { AgentRow } from "../data/nodes";
import { rateable, sendRating, useRatings } from "../data/ratings";
import { useSeat } from "../data/seat";

const Star = () => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true">
    <path d="M12 1.9c.5 0 1 .3 1.2.8l2.5 5.2 5.7.8c1.2.2 1.6 1.6.8 2.4l-4.2 4 1 5.7c.2 1.1-1 2-2 1.4L12 19.5l-5 2.7c-1 .6-2.2-.3-2-1.4l1-5.7-4.2-4c-.8-.8-.4-2.2.8-2.4l5.7-.8 2.5-5.2c.2-.5.7-.8 1.2-.8z" />
  </svg>
);
export const average = (all: Rating[]) => (all.reduce((n, r) => n + r.stars, 0) / all.length).toFixed(1);
const Stars = ({ n }: { n: number }) => (
  <span className="j-stars" role="img" aria-label={`${n} of 5 stars`}>
    {[1, 2, 3, 4, 5].map((i) => (
      <span key={i} data-on={i <= n ? "" : undefined}>
        <Star />
      </span>
    ))}
  </span>
);
/** Beside the agent's state: the average, if there is one. */
export function Score({ r }: { r: AgentRow }) {
  const all = useRatings(r).data;
  return all?.length ? (
    <a className="j-score" href="#ratings" aria-label={`${average(all)} of 5 stars from ${all.length} paid seats`}>
      <Star /> {average(all)}
    </a>
  ) : null;
}

function Rate({ r, sub, done }: { r: AgentRow; sub: bigint; done: () => void }) {
  const [stars, setStars] = useState(0);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const room = ratingRoom(words);
  return (
    <form
      className="j-rate"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        void sendRating(r, sub, stars, words)
          .then(done, (x) => setError(errText(x)))
          .finally(() => setBusy(false));
      }}
    >
      <fieldset className="j-stars">
        <legend>How was it?</legend>
        {[1, 2, 3, 4, 5].map((i) => (
          <label key={i} data-on={i <= stars ? "" : undefined}>
            <input type="radio" name="stars" value={i} checked={i === stars} onChange={() => setStars(i)} aria-label={i === 1 ? "1 star" : `${i} stars`} />
            <Star />
          </label>
        ))}
      </fieldset>
      {stars ? (
        <div className="j-rate-row">
          <input type="text" value={words} maxLength={RATING_BYTES} placeholder="A few words, if you like" aria-label="A few words" onChange={(e) => setWords(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={busy || room < 0}>
            {busy ? "Posting" : "Post it"}
          </button>
        </div>
      ) : null}
      {room < 0 || error ? (
        <p className="j-warn" role="alert">
          {error ?? "A little shorter, please."}
        </p>
      ) : null}
    </form>
  );
}

export function Ratings({ r }: { r: AgentRow }) {
  const q = useRatings(r);
  const mine = rateable(useSeat(), r);
  const all = q.data ?? [];
  const asks = mine && q.status === "ok" && !all.some((x) => x.sub === mine.id);
  if (!all.length && !asks) return null;
  return (
    <section className="j-ratings" id="ratings" aria-label="Ratings">
      {asks ? <Rate r={r} sub={mine.id} done={q.retry} /> : null}
      {all.length ? (
        <>
          <h2>
            {average(all)} <Stars n={Math.round(Number(average(all)))} />
          </h2>
          <ul>
            {all.slice(0, 12).map((x) => (
              <li key={String(x.sub)}>
                <Stars n={x.stars} />
                {x.words ? <q>{x.words}</q> : null}
                <a href={accountUrl(x.by)} target="_blank" rel="noreferrer">
                  {short(x.by)}
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
