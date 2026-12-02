import itClassics from "../../prompts/it-classics.json";
import sprintLife from "../../prompts/sprint-life.json";
import hogwartsHelpdesk from "../../prompts/hogwarts-helpdesk.json";

export type Prompt = { id: string; text: string; tags?: string[] };

export type PromptLibrary = {
  id: string;
  name: string;
  description: string;
  version: number;
  locale: string;
  prompts: Prompt[];
};

const LIBRARIES: PromptLibrary[] = [itClassics, sprintLife, hogwartsHelpdesk];

export function listLibraries(): PromptLibrary[] {
  return LIBRARIES;
}

export function getLibrary(id: string): PromptLibrary | undefined {
  return LIBRARIES.find((l) => l.id === id);
}

/** Resolves a game's selected library IDs to libraries, dropping any that no longer exist. */
export function getLibraries(ids: readonly string[]): PromptLibrary[] {
  return ids.map(getLibrary).filter((l): l is PromptLibrary => l !== undefined);
}

/** Prompt IDs are library-prefixed and unique, so pooling several libraries can't collide. */
export function mergedPrompts(libraries: readonly PromptLibrary[]): Prompt[] {
  return libraries.flatMap((l) => l.prompts);
}

export function pickRandomPrompt(
  prompts: readonly Prompt[],
  usedPromptIds: ReadonlySet<string>,
  rng: () => number = Math.random,
): Prompt | undefined {
  const pool = prompts.filter((p) => !usedPromptIds.has(p.id));
  if (pool.length === 0) return undefined;
  return pool[Math.floor(rng() * pool.length)];
}
