import { describe, expect, it } from "vitest";
import { CODE_PATTERN, generateGameCode, isValidGameCode } from "./gamecode";

describe("generateGameCode", () => {
  it("produces 4-char codes matching the pattern", () => {
    for (let i = 0; i < 1000; i++) {
      const code = generateGameCode();
      expect(code).toHaveLength(4);
      expect(code).toMatch(CODE_PATTERN);
    }
  });

  it("never contains vowels or Y (no accidental words)", () => {
    for (let i = 0; i < 200; i++) {
      expect(/[AEIOUY]/i.test(generateGameCode())).toBe(false);
    }
  });

  it("is deterministic given a fixed rng", () => {
    const makeRng = () => {
      const seq = [0, 0.26, 0.51, 0.76];
      let i = 0;
      return () => seq[i++ % seq.length];
    };
    expect(generateGameCode(makeRng())).toBe(generateGameCode(makeRng()));
  });
});

describe("isValidGameCode", () => {
  it("accepts a valid code", () => {
    expect(isValidGameCode("BCDF")).toBe(true);
  });

  it("rejects vowels, wrong length, and lowercase", () => {
    expect(isValidGameCode("BCDA")).toBe(false);
    expect(isValidGameCode("BCD")).toBe(false);
    expect(isValidGameCode("bcdf")).toBe(false);
  });
});
