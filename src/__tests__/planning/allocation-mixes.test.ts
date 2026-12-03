/**
 * Teeth for the three named mixes.
 *
 * Two properties matter here and neither is "the shares are 40/60/80".
 */

import { describe, it, expect } from "vitest";
import { ALLOCATION_MIXES, ALLOCATION_MIX_KEYS, mixEquityShare, nearestMix, parseAllocationMix, parseAllocationStrategy, strategyNeedsMix } from "../../planning/allocation-mixes.js";
import {
  DEFAULT_STRATEGY_MIX,
  GLIDEPATH_TARGET_EQUITY,
} from "../../planning/glidepath.js";

describe("the three mixes are PROVISIONAL, and say so where it can be checked", () => {
  it("three mixes, no fourth — that part is NOT provisional", () => {
    expect(ALLOCATION_MIX_KEYS).toEqual(["CONSERVATIVE", "BALANCED", "GROWTH"]);
    expect(Object.keys(ALLOCATION_MIXES).sort()).toEqual(
      [...ALLOCATION_MIX_KEYS].sort(),
    );
  });

  it("every share is a real share, and they are ordered", () => {
    let previous = -1;
    for (const key of ALLOCATION_MIX_KEYS) {
      const share = mixEquityShare(key);
      expect(share, key).toBeGreaterThan(0);
      expect(share, key).toBeLessThanOrEqual(1);
      expect(share, `${key} must hold more equity than the one before it`).toBeGreaterThan(
        previous,
      );
      previous = share;
    }
  });
});

describe("nearestMix — the tie-break is pinned", () => {
  it("a tie breaks toward the LOWER equity share", () => {
    // The conservative side of a tie never overstates a household's risk capacity, and a glide
    // is a de-risk.
    expect(nearestMix(0.5)).toBe("CONSERVATIVE");
    expect(nearestMix(0.7)).toBe("BALANCED");
  });

  it("picks the genuinely nearest mix away from a tie", () => {
    expect(nearestMix(0)).toBe("CONSERVATIVE");
    expect(nearestMix(0.41)).toBe("CONSERVATIVE");
    expect(nearestMix(0.58)).toBe("BALANCED");
    expect(nearestMix(0.99)).toBe("GROWTH");
    expect(nearestMix(1.5)).toBe("GROWTH");
  });

  it("the stated default mix IS the nearest one to the published convention", () => {
    expect(DEFAULT_STRATEGY_MIX).toBe(nearestMix(GLIDEPATH_TARGET_EQUITY));
  });
});

describe("the parsers refuse rather than coerce", () => {
  it("read a strategy or a mix, case-insensitively, and nothing else", () => {
    expect(parseAllocationStrategy("GLIDE")).toBe("GLIDE");
    expect(parseAllocationStrategy(" glide ")).toBe("GLIDE");
    expect(parseAllocationMix("balanced")).toBe("BALANCED");

    expect(parseAllocationStrategy("SOMEDAY")).toBeNull();
    expect(parseAllocationStrategy("")).toBeNull();
    expect(parseAllocationStrategy(null)).toBeNull();
    expect(parseAllocationStrategy(3)).toBeNull();
    expect(parseAllocationMix("AGGRESSIVE")).toBeNull();
    expect(parseAllocationMix(undefined)).toBeNull();
  });

  it("KEEP points at no named mix; the other two need one", () => {
    expect(strategyNeedsMix("KEEP")).toBe(false);
    expect(strategyNeedsMix("HOLD")).toBe(true);
    expect(strategyNeedsMix("GLIDE")).toBe(true);
  });
});
