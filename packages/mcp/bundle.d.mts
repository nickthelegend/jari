export const SITE: string;
/** `site` is where the page will live: SKILL.md names it. */
export function bundle(site?: string): Promise<{ file: Buffer; sha256: string; skill: string }>;
