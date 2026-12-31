/** Units and short forms. Amounts on chain are 7-decimal integers (USDC and XLM alike); never shown raw. */
export const UNIT = 10_000_000n;

export const toBig = (v: bigint | string | number | null | undefined): bigint => {
  if (v === null || v === undefined || v === "") return 0n;
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  return BigInt(v);
};

/** 7-decimal units -> "1,234.5678" (cut to dp, trailing zeros trimmed). */
export function units(v: bigint | string | number, dp = 4): string {
  const x = toBig(v);
  const neg = x < 0n;
  const a = neg ? -x : x;
  const w = a / UNIT;
  let f = (a % UNIT).toString().padStart(7, "0").slice(0, dp).replace(/0+$/, "");
  if (dp > 0 && w === 0n && !f && a > 0n) f = (a % UNIT).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "−" : ""}${w.toLocaleString("en-US")}${f ? "." + f : ""}`;
}
/** Full precision, for titles and copy. */
export const exact = (v: bigint | string | number) => units(v, 7);
export const money = (v: bigint | string | number, unit: string, dp = 4) => `${units(v, dp)} ${unit}`;

export const short = (s: string | null | undefined, a = 4, b = 4) => (!s ? "—" : s.length <= a + b + 1 ? s : `${s.slice(0, a)}…${s.slice(-b)}`);

export const bps = (b: number) => `${(b / 100).toFixed(b % 100 ? 1 : 0)}%`;

export const unixDate = (secs: bigint | number | string) => {
  const n = Number(secs);
  if (!n) return "—";
  return new Date(n * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
};
export const isoShort = (iso: string) => (iso ? iso.replace("T", " ").slice(0, 16) + " UTC" : "—");
export const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Parse "0.42 USDC" -> {value, unit} */
export function parseAmount(s: string | undefined | null): { value: string; unit: string } | null {
  const m = /(\d+(?:\.\d+)?)\s?(USDC|XLM|Blend USDC)\b/.exec(s ?? "");
  return m ? { value: m[1], unit: m[2] } : null;
}

/** An amount of money: at least two decimals, so 0.1 never stands beside 0.10. */
export function usd(v: bigint | string | number, dp = 4): string {
  const [whole, part = ""] = units(v as bigint, dp).split(".");
  return `${whole}.${part.padEnd(2, "0")}`;
}

/** What somebody pays: half of 0.05 is 0.025, not 0.02. Rounded up, so nobody pays more than they read. */
export const pays = (v: bigint) => usd(((v + 999n) / 1000n) * 1000n);

/** "now", "12 min ago", "3 h ago", "5 d ago". `at` is in seconds. */
export function ago(at: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - at);
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86_400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86_400)} d ago`;
}

/** A moment in the visitor's own time: "18:40", and the day in front when it isn't today. Seconds. */
export function when(at: number, now = Date.now() / 1000): string {
  const d = new Date(at * 1000);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date(now * 1000).toDateString() ? time : `${day(at)}, ${time}`;
}
/** The same inside a sentence, never earlier than it is: "at 18:40", "on 28 Dec, 18:40". */
export function whenIn(at: number, now = Date.now() / 1000): string {
  const said = when(Math.ceil(at / 60) * 60, now);
  return `${said.includes(",") ? "on" : "at"} ${said}`;
}
/** What is left of it: "57:35", "3 h 20 min", "6 d 4 h". Seconds. */
export const clock = (secs: number) => {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m}:${String(Math.floor(secs % 60)).padStart(2, "0")}`;
};
/** "22 Dec" */
export const day = (at: number) => new Date(at * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Hunch and Laggard receive UTC prices. Keep the original reason intact. */
export function callTime(at: number, utc: boolean, short = false, now = Date.now() / 1000) {
  if (!utc) return short ? when(at, now).replace(/^.*, /, "") : when(at, now);
  const d = new Date(at * 1000);
  const date = !short && Math.floor(at / 86400) !== Math.floor(now / 86400)
    ? d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }) + ", " : "";
  return date + d.toISOString().slice(11, 16) + " UTC";
}
