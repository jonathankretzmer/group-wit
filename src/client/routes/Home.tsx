import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { setHostToken } from "../idStore";

type LibraryMeta = { id: string; name: string; description: string; promptCount: number };

const MIN_ROUNDS = 1;
const MAX_ROUNDS = 50;
const DEFAULT_ROUNDS = 15;

export function Home() {
  const navigate = useNavigate();
  const [joinCode, setJoinCode] = useState("");
  const [libraries, setLibraries] = useState<LibraryMeta[]>([]);
  const [libraryIds, setLibraryIds] = useState<string[]>([]);
  const [numRounds, setNumRounds] = useState(DEFAULT_ROUNDS);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/libraries")
      .then((r) => r.json())
      .then((data) => {
        const libs = data as LibraryMeta[];
        setLibraries(libs);
        if (libs[0]) setLibraryIds([libs[0].id]);
      });
  }, []);

  function toggleLibrary(id: string) {
    setLibraryIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleJoin(e: FormEvent) {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (code) navigate(`/play/${code}`);
  }

  async function handleHost() {
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch("/api/games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ libraryIds, settings: { numRounds } }),
      });
      if (!res.ok) throw new Error("create_failed");
      const data = (await res.json()) as { code: string; hostToken: string };
      setHostToken(data.code, data.hostToken);
      navigate(`/host/${data.code}`);
    } catch {
      setCreateError("Could not create a game. Try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="page">
      <h1>Group Wit</h1>

      <form onSubmit={handleJoin}>
        <h2>Join a game</h2>
        <input
          type="text"
          placeholder="Game code"
          value={joinCode}
          onChange={(e) => setJoinCode(e.target.value)}
          maxLength={4}
          autoCapitalize="characters"
        />
        <button type="submit">Join</button>
      </form>

      <section>
        <h2>Host a game</h2>
        <fieldset>
          <legend>Libraries</legend>
          {libraries.map((l) => (
            <label key={l.id} style={{ display: "block", textAlign: "left" }}>
              <input
                type="checkbox"
                checked={libraryIds.includes(l.id)}
                onChange={() => toggleLibrary(l.id)}
              />{" "}
              {l.name} ({l.promptCount} prompts)
            </label>
          ))}
        </fieldset>
        <label>
          Rounds:{" "}
          <input
            type="number"
            min={MIN_ROUNDS}
            max={MAX_ROUNDS}
            value={numRounds}
            onChange={(e) =>
              setNumRounds(Math.min(MAX_ROUNDS, Math.max(MIN_ROUNDS, Number(e.target.value) || MIN_ROUNDS)))
            }
          />
        </label>
        <div>
          <button onClick={handleHost} disabled={creating || libraryIds.length === 0}>
            {creating ? "Creating…" : "Host a game"}
          </button>
        </div>
        {createError && <p className="error-banner">{createError}</p>}
      </section>
    </div>
  );
}
