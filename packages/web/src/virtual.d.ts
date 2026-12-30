declare module "virtual:jari-runs" {
  export interface RunFile {
    file: string;
    sha256: string;
    bytes: number;
    data: any;
  }
  export const runs: RunFile[];
  /** sha256 -> raw Horizon quote JSON text as committed in runs/quotes */
  export const quotes: Record<string, string>;
  /** sha256 -> text of small files in runs/content (specs, results, reports) */
  export const content: Record<string, string>;
  export const deployment: any;
}
/** /jari.mjs, the file that SKILL.md tells an agent to download. */
declare module "virtual:jari-one-file" {
  export const sha256: string;
  export const bytes: number;
}
