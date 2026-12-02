import { getServerByName, routePartykitRequest } from "partyserver";
import { z } from "zod";
import { GameServer } from "./game-server";
import { isValidGameCode, generateGameCode } from "../shared/gamecode";
import { SettingsSchema } from "../shared/protocol";
import { getLibrary, listLibraries } from "../shared/libraries";

export { GameServer };

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const CreateGameSchema = z.object({
  libraryIds: z.array(z.string()).min(1),
  settings: SettingsSchema.partial().optional(),
});

async function handleListLibraries(): Promise<Response> {
  return Response.json(
    listLibraries().map((l) => ({
      id: l.id,
      name: l.name,
      description: l.description,
      promptCount: l.prompts.length,
    })),
  );
}

async function handleCreateGame(request: Request, env: Env): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = CreateGameSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_body" }, { status: 400 });
  if (!parsed.data.libraryIds.every((id) => getLibrary(id))) {
    return Response.json({ error: "unknown_library" }, { status: 400 });
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateGameCode();
    const hostToken = randomToken();
    const hostTokenHash = await sha256Hex(hostToken);
    const stub = await getServerByName(env.Game!, code);
    const result = await stub.init({
      code,
      hostTokenHash,
      libraryIds: parsed.data.libraryIds,
      settings: parsed.data.settings,
    });
    if (result === "OK") return Response.json({ code, hostToken });
  }
  return Response.json({ error: "could_not_create_game" }, { status: 500 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/libraries" && request.method === "GET") {
      return handleListLibraries();
    }
    if (url.pathname === "/api/games" && request.method === "POST") {
      return handleCreateGame(request, env);
    }

    const partyResponse = await routePartykitRequest(request, env, {
      onBeforeConnect(_req, lobby) {
        if (!isValidGameCode(lobby.name)) return new Response("Not found", { status: 404 });
      },
    });
    if (partyResponse) return partyResponse;

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
