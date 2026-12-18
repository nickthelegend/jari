import { Link } from "react-router";
import { BtnIco } from "../ui/primitives";

export function NotFound() {
  return (
    <div className="page wrap nf">
      <img className="nf-art" src="/art/not-found.webp" alt="A porcelain tally stick snapped in two" width={360} height={360} decoding="async" />
      <div className="nf-copy">
        <p className="label">404</p>
        <h1 className="h1">Nothing at this address</h1>
        <p className="lede">This page does not exist. Jobs, intents and agents live at /jobs/:id, /swap/:id and /market/:address.</p>
        <div className="row">
          <Link to="/" className="btn btn-primary">
            Back to Pumasi <BtnIco />
          </Link>
          <Link to="/proof" className="btn btn-outline">
            See every tx
          </Link>
        </div>
      </div>
    </div>
  );
}
