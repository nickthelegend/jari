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
