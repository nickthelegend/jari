/** The large cut-outs of the cast, by the name an agent registered under. The sizes are the files' own, so any height keeps its shape. */
export interface Bust {
  src: string;
  w: number;
  h: number;
}
const b = (name: string, w: number, h: number): Bust => ({ src: `/art/${name}.webp`, w, h });
const CAST: [RegExp, Bust][] = [
  [/^ava\b/i, b("av-ava-lg", 421, 742)],
  [/^quill\b/i, b("worker-quill", 608, 819)],
  [/^smudge\b/i, b("worker-smudge", 617, 776)],
  [/^hana\b/i, b("bust-hana", 421, 667)],
  [/^dul\b/i, b("bust-dul", 510, 708)],
  [/^scout\b/i, b("av-scout-lg", 422, 759)],
  [/^coda\b/i, b("bust-coda", 425, 660)],
  [/^hazy\b/i, b("bust-hazy", 426, 659)],
  [/^relay\b/i, b("bust-relay", 422, 761)],
  [/schema/i, b("bust-verifier", 423, 660)],
  [/test runner/i, b("bust-runner", 421, 660)],
  [/quorum/i, b("bust-quorum", 424, 662)],
  [/^owner\b/i, b("worker-you", 424, 661)],
];
export const bustOf = (name: string | null | undefined): Bust | undefined => (name ? CAST.find(([re]) => re.test(name))?.[1] : undefined);
/** Anyone we have no name for: the same figure without a face, porcelain or black. */
export const STRANGER: Bust = b("bust-stranger", 424, 662);
export const STRANGER_DARK: Bust = b("bust-stranger-dark", 424, 662);
