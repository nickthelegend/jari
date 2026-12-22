import { Link } from "react-router";

export function NotFound() {
  return (
    <div className="nf">
      <img src="/art/snapped-stick.webp" alt="A tally stick snapped in two" width={755} height={631} />
      <h1>Nothing here.</h1>
      <Link to="/" className="btn btn-primary btn-xl">
        Home
      </Link>
    </div>
  );
}

/** A mistake of ours: the money is on Stellar and the talk is saved, so loading the page again is safe. */
export function Broken() {
  return (
    <div className="nf">
      <img src="/art/snapped-stick.webp" alt="" width={755} height={631} />
      <h1>This page broke.</h1>
      <button type="button" className="btn btn-primary btn-xl" onClick={() => location.reload()}>
        Load it again
      </button>
    </div>
  );
}
