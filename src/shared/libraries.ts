import itClassics from "../../prompts/it-classics.json";
import sprintLife from "../../prompts/sprint-life.json";

export type Prompt = { id: string; text: string; tags?: string[] };

export type PromptLibrary = {
  id: string;
  name: string;
  description: string;
  version: number;
  locale: string;
  prompts: Prompt[];
};

const LIBRARIES: PromptLibrary[] = [itClassics, sprintLife];

export function listLibraries(): PromptLibrary[] {
  return LIBRARIES;
}

export function getLibrary(id: string): PromptLibrary | undefined {
  return LIBRARIES.find((l) => l.id === id);
}

export function pickRandomPrompt(
  library: PromptLibrary,
  usedPromptIds: ReadonlySet<string>,
  rng: () => number = Math.random,
): Prompt | undefined {
  const pool = library.prompts.filter((p) => !usedPromptIds.has(p.id));
  if (pool.length === 0) return undefined;
  return pool[Math.floor(rng() * pool.length)];
}
