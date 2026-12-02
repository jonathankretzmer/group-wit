import { describe, expect, it } from "vitest";
import { getLibraries, getLibrary, listLibraries, mergedPrompts, pickRandomPrompt } from "./libraries";

describe("getLibraries", () => {
  it("resolves known IDs in order and drops unknown ones", () => {
    const libs = getLibraries(["it-classics", "nope", "sprint-life"]);
    expect(libs.map((l) => l.id)).toEqual(["it-classics", "sprint-life"]);
  });

  it("returns an empty array for no known IDs", () => {
    expect(getLibraries(["nope"])).toEqual([]);
  });
});

describe("mergedPrompts", () => {
  it("concatenates every library's prompts with no collisions", () => {
    const libs = getLibraries(["it-classics", "sprint-life"]);
    const pool = mergedPrompts(libs);
    expect(pool.length).toBe(libs[0].prompts.length + libs[1].prompts.length);
    expect(new Set(pool.map((p) => p.id)).size).toBe(pool.length);
  });

  it("every shipped library's prompt IDs are globally unique when pooled together", () => {
    const pool = mergedPrompts(listLibraries());
    expect(new Set(pool.map((p) => p.id)).size).toBe(pool.length);
  });
});

describe("pickRandomPrompt over a pooled library selection", () => {
  it("can draw from either library in the pool, not just the first one", () => {
    const itClassics = getLibrary("it-classics")!;
    const sprintLife = getLibrary("sprint-life")!;
    const pool = mergedPrompts([itClassics, sprintLife]);

    // A fixed rng landing just past it-classics' share of the pool must land on sprint-life.
    const pastFirstLibrary = (itClassics.prompts.length + 0.5) / pool.length;
    const picked = pickRandomPrompt(pool, new Set(), () => pastFirstLibrary);
    expect(picked?.id.startsWith("spl-")).toBe(true);

    // A fixed rng landing early must land on it-classics.
    const insideFirstLibrary = 0;
    const pickedFirst = pickRandomPrompt(pool, new Set(), () => insideFirstLibrary);
    expect(pickedFirst?.id.startsWith("itc-")).toBe(true);
  });

  it("excludes used prompt IDs regardless of which library they came from", () => {
    const pool = mergedPrompts(getLibraries(["it-classics", "sprint-life"]));
    // Everything except itc-001 is "used": only itc-001 can be drawn.
    const used = new Set(pool.map((p) => p.id).filter((id) => id !== "itc-001"));
    const picked = pickRandomPrompt(pool, used, () => 0.999);
    expect(picked?.id).toBe("itc-001");
  });

  it("returns undefined once the whole pool is used up", () => {
    const pool = mergedPrompts(getLibraries(["sprint-life"]));
    const used = new Set(pool.map((p) => p.id));
    expect(pickRandomPrompt(pool, used)).toBeUndefined();
  });
});
