import { Link } from "react-router";
import { EmptyState } from "../ui/States";

export function NotFound() {
  return (
    <div className="page wrap">
      <EmptyState
        art="empty-bench"
        title="Nothing at this address"
        action={
          <Link to="/" className="btn btn-primary btn-sm">
            Back to Pumasi
          </Link>
        }
      >
        This page does not exist. Jobs, intents and agents live at /jobs/:id, /swap/:id and /market/:address.
      </EmptyState>
    </div>
  );
}
