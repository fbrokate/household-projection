import { describe, it, expect } from "vitest";
import { cyrb53 } from "../../common/hash.js";

describe("cyrb53", () => {
  it("is deterministic — same input produces same output across calls", () => {
    expect(cyrb53("hello")).toBe(cyrb53("hello"));
    expect(cyrb53("the quick brown fox")).toBe(cyrb53("the quick brown fox"));
    expect(cyrb53("")).toBe(cyrb53(""));
  });

  it("produces distinct outputs for distinct inputs (no obvious collisions)", () => {
    const inputs = [
      "a", "b", "c", "ab", "ba", "aa", "abc", "cba",
      "hello", "world", "Hello", "HELLO",
      "", " ", "  ", "0", "1", "-1",
      "the quick brown fox", "the quick brown foz",
    ];
    const hashes = new Set(inputs.map(cyrb53));
    expect(hashes.size).toBe(inputs.length);
  });

  it("returns a 53-bit-bounded integer", () => {
    const h = cyrb53("any string");
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(2 ** 53);
  });
});
