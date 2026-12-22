/** What a call is locked in. Rendered from one model (one camera, one scale): locked, open, and never opened. */
import { Pic } from "./primitives";
const SIZE = { sealed: [625, 817], open: [704, 1000], missed: [1000, 788] } as const;
export type CapsuleState = keyof typeof SIZE;
export const Capsule = ({ s, eager = false, dim = false, small = false, alt = "" }: { s: CapsuleState; eager?: boolean; dim?: boolean; small?: boolean; alt?: string }) => (
  <Pic className="t-capsule" data-s={s} data-none={dim ? "" : undefined} src={`/art/call-${s}${small ? "-400" : ""}.webp`} alt={alt} width={SIZE[s][0]} height={SIZE[s][1]} eager={eager} />
);
/** The same object, before and after: both pictures stand on the same spot, so it opens where it is. */
export const Opening = ({ open }: { open: boolean }) => (
  <div className="t-opening" data-open={open ? "" : undefined}>
    <Capsule s="sealed" alt="The call, locked" />
    <Capsule s="open" alt="The call, open" />
  </div>
);
