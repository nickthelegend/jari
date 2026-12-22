/** What a call is locked in. Rendered from one model (one camera, one scale): locked, open, and never opened. */
const SIZE = { sealed: [625, 817], open: [704, 1000], missed: [1000, 788] } as const;
export type CapsuleState = keyof typeof SIZE;
export const Capsule = ({ s, eager = false, dim = false, alt = "" }: { s: CapsuleState; eager?: boolean; dim?: boolean; alt?: string }) => (
  <img className="t-capsule" data-s={s} data-none={dim ? "" : undefined} src={`/art/call-${s}.webp`} alt={alt} width={SIZE[s][0]} height={SIZE[s][1]} loading={eager ? "eager" : "lazy"} decoding="async" />
);
/** The same object, before and after: both pictures stand on the same spot, so it opens where it is. */
export const Opening = ({ open }: { open: boolean }) => (
  <div className="t-opening" data-open={open ? "" : undefined}>
    <Capsule s="sealed" eager alt="The call, locked" />
    <Capsule s="open" eager alt="The call, open" />
  </div>
);
