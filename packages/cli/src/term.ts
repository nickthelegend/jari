/** What the terminal shows: short lines, quiet colours, hashes you can click. Nothing moves, so it can be read and copied. */
import { TESTNET } from "@jari/sdk";

const colour = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
export const dim = paint("2");
export const bold = paint("1");
/** Jari has no colours of its own; only what went wrong gets one here. */
export const red = paint("31");

export const short = (s: string, n = 4) => `${s.slice(0, n)}…${s.slice(-n)}`;
const link = (url: string, text: string) => (process.stdout.isTTY ? `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\` : text);
export const txLink = (hash: string) => link(`${TESTNET.explorer}/tx/${hash}`, dim(short(hash)));

export const line = (s = "") => console.log(s ? `  ${s}` : "");
export const row = (ok: boolean, name: string, detail: string) => line(`${ok ? "✓" : red("✗")} ${name.padEnd(10)} ${ok ? dim(detail) : detail}`);
