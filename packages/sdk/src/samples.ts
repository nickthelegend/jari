/** Two ready-made jobs, written for this demo, that the web app, `pnpm hire` and the tests share. */
import type { InvoiceTask, QuoteTask } from "./referee.js";

export const SAMPLE_CONTRACT = `Rental agreement for the flat at 12 Mill Lane (sample).
The rent is 900 a month and is due on the first working day.
The tenant pays a deposit of 1800 before moving in.
Pets are welcome if the tenant tells the owner first.
The owner keeps the deposit in a separate account and never spends it.
Either side can end this agreement with 60 days of written notice.
The tenant may paint the walls but must return them to white.
The owner returns the deposit within 14 days of the last day of the stay.
Small marks from normal use are not damage.`;

export const SAMPLE_QUOTES: QuoteTask = { kind: "quotes", text: SAMPLE_CONTRACT, word: "deposit", need: 3, minLen: 20 };

/** Open invoices of a small studio: what each one is for, and its amount in cents. */
export const SAMPLE_INVOICES: { label: string; cents: bigint }[] = [
  { label: "Logo sketches", cents: 48_000n },
  { label: "Print run, posters", cents: 131_250n },
  { label: "Web hosting, May", cents: 2_900n },
  { label: "Photo day", cents: 76_500n },
  { label: "Menu redesign", cents: 54_320n },
  { label: "Courier", cents: 1_875n },
  { label: "Shop sign", cents: 219_900n },
  { label: "Packaging test", cents: 33_410n },
  { label: "Stickers", cents: 8_640n },
  { label: "Window lettering", cents: 41_785n },
];
/** Photo day + Menu redesign + Packaging test + Window lettering. */
export const SAMPLE_PAYMENT = 206_015n;
export const SAMPLE_MATCH: InvoiceTask = { kind: "invoices", lines: SAMPLE_INVOICES.map((i) => i.cents), payment: SAMPLE_PAYMENT };
