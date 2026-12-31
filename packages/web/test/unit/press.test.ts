import { expect, it } from "vitest";
import { pressGuard } from "../../src/ui/press";

const click = { detail: 1, timeStamp: 100, clientX: 40, clientY: 240, button: {}, label: "It didn't do what I asked" };
it("doesn't let a double press ask for a vote, even if the click count resets", () => {
  for (const detail of [1, 2]) {
    const block = pressGuard();
    expect(block(click)).toBe(false);
    const vote = { ...click, detail, button: {}, label: "Ask for the vote", timeStamp: 350 };
    expect(block(vote)).toBe(true);
    expect(block({ ...vote, detail: 1, timeStamp: 1400 })).toBe(false);
  }
});
it("guards relabelled buttons and keeps keyboard, different positions and quantity controls working", () => {
  const block = pressGuard();
  block(click);
  expect(block({ ...click, label: "Confirm" })).toBe(true);
  expect(block({ ...click, clientX: 120 })).toBe(false);
  expect(block({ ...click, detail: 0, button: {} })).toBe(false);
  expect(block(click)).toBe(false);
  expect(block({ ...click, detail: 2 })).toBe(false);
});
