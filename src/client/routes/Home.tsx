import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { clearHostDefaults, getHostDefaults, setHostDefaults, setHostToken } from "../idStore";
import { DEFAULT_SETTINGS } from "../../shared/protocol";

type LibraryMeta = { id: string; name: string; description: string; promptCount: number };

const MIN_ROUNDS = 1;
const MAX_ROUNDS = 50;
const MIN_VOTING_OPTIONS = 2;
const MAX_VOTING_OPTIONS = 8;
const DEFAULT_ROUNDS = 15;

export function Home() {
  const navigate = useNavigate();
  const [joinCode, setJoinCode] = useState("");
  const [libraries, setLibraries] = useState<LibraryMeta[]>([]);
  const [libraryIds, setLibraryIds] = useState<string[]>([]);
  const [numRounds, setNumRounds] = useState(DEFAULT_ROUNDS);
  const [useTimer, setUseTimer] = useState(DEFAULT_SETTINGS.useTimer);
  const [votingGroupSize, setVotingGroupSize] = useState(DEFAULT_SETTINGS.votingGroupSize);
  const [extraVoting, setExtraVoting] = useState(DEFAULT_SETTINGS.extraVoting);
  const [finaleDramaRound, setFinaleDramaRound] = useState(DEFAULT_SETTINGS.finaleDramaRound);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/libraries")
      .then((r) => r.json())
      .then((data) => setLibraries(data as LibraryMeta[]));
  }, []);

  useEffect(() => {
    const defaults = getHostDefaults();
    if (!defaults) return;
    setLibraryIds(defaults.libraryIds);
    const s = defaults.settings;
    if (typeof s.numRounds === "number") setNumRounds(s.numRounds);
    if (typeof s.useTimer === "boolean") setUseTimer(s.useTimer);
    if (typeof s.votingGroupSize === "number") setVotingGroupSize(s.votingGroupSize);
    if (typeof s.extraVoting === "boolean") setExtraVoting(s.extraVoting);
    if (typeof s.finaleDramaRound === "boolean") setFinaleDramaRound(s.finaleDramaRound);
  }, []);

  function toggleLibrary(id: string) {
    setLibraryIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function setRounds(n: number) {
    setNumRounds(Math.min(MAX_ROUNDS, Math.max(MIN_ROUNDS, n)));
  }

  function setVotingOptions(n: number) {
    setVotingGroupSize(Math.min(MAX_VOTING_OPTIONS, Math.max(MIN_VOTING_OPTIONS, n)));
  }

  function resetDefaults() {
    clearHostDefaults();
    setLibraryIds([]);
    setNumRounds(DEFAULT_ROUNDS);
    setUseTimer(DEFAULT_SETTINGS.useTimer);
    setVotingGroupSize(DEFAULT_SETTINGS.votingGroupSize);
    setExtraVoting(DEFAULT_SETTINGS.extraVoting);
    setFinaleDramaRound(DEFAULT_SETTINGS.finaleDramaRound);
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
      const settings = { numRounds, useTimer, votingGroupSize, extraVoting, finaleDramaRound };
      const res = await fetch("/api/games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ libraryIds, settings }),
      });
      if (!res.ok) throw new Error("create_failed");
      const data = (await res.json()) as { code: string; hostToken: string };
      setHostToken(data.code, data.hostToken);
      setHostDefaults({ libraryIds, settings });
      navigate(`/host/${data.code}`);
    } catch {
      setCreateError("Could not create a game. Try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="page page-wide">
      <div className="brand-row">
        <img src="/icon.svg" className="brand-mark" alt="" width={56} height={56} />
        <div>
          <h1 className="brand">Wit Or Miss</h1>
          <p className="tagline">Write the funniest answer, vote on everyone else's, see who's funniest.</p>
        </div>
      </div>

      <div className="home-grid">
        <form className="panel" onSubmit={handleJoin}>
          <h2>Join a game</h2>
          <div className="field">
            <label htmlFor="join-code">Game code</label>
            <input
              id="join-code"
              className="code-input"
              type="text"
              placeholder="XXXX"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              maxLength={4}
              autoCapitalize="characters"
            />
          </div>
          <button type="submit" className="btn-primary">
            Join
          </button>
        </form>

        <section className="panel">
          <h2>Host a game</h2>

          <div className="field">
            <span className="field-label">Libraries</span>
            <div className="library-picker">
              {libraries.map((l) => (
                <label className="library-card" key={l.id}>
                  <input type="checkbox" checked={libraryIds.includes(l.id)} onChange={() => toggleLibrary(l.id)} />
                  <span>
                    <span className="library-name">{l.name}</span>
                    <br />
                    <span className="library-meta">
                      {l.description} — {l.promptCount} prompts
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="num-rounds">Rounds</label>
            <div className="stepper">
              <button type="button" onClick={() => setRounds(numRounds - 1)} aria-label="Fewer rounds">
                −
              </button>
              <input
                id="num-rounds"
                type="number"
                min={MIN_ROUNDS}
                max={MAX_ROUNDS}
                value={numRounds}
                onChange={(e) => setRounds(Number(e.target.value) || MIN_ROUNDS)}
              />
              <button type="button" onClick={() => setRounds(numRounds + 1)} aria-label="More rounds">
                +
              </button>
            </div>
          </div>

          <div className="field">
            <label className="checkbox-row">
              <input type="checkbox" checked={useTimer} onChange={(e) => setUseTimer(e.target.checked)} />
              Use a timer for answer/vote/finale phases
            </label>
          </div>

          <div className="field">
            <label htmlFor="voting-options">Number of Voting Options</label>
            <div className="stepper">
              <button type="button" onClick={() => setVotingOptions(votingGroupSize - 1)} aria-label="Fewer voting options">
                −
              </button>
              <input
                id="voting-options"
                type="number"
                min={MIN_VOTING_OPTIONS}
                max={MAX_VOTING_OPTIONS}
                value={votingGroupSize}
                onChange={(e) => setVotingOptions(Number(e.target.value) || MIN_VOTING_OPTIONS)}
              />
              <button type="button" onClick={() => setVotingOptions(votingGroupSize + 1)} aria-label="More voting options">
                +
              </button>
            </div>
          </div>

          <div className="field">
            <label className="checkbox-row">
              <input type="checkbox" checked={extraVoting} onChange={(e) => setExtraVoting(e.target.checked)} />
              Extra Voting — show each player more than one voting set
            </label>
          </div>

          <div className="field">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={finaleDramaRound}
                onChange={(e) => setFinaleDramaRound(e.target.checked)}
              />
              Finale Drama Round! — vote again on the top answers on the shared screen
            </label>
          </div>

          <div className="control-group">
            <button className="btn-primary" onClick={handleHost} disabled={creating || libraryIds.length === 0}>
              {creating ? "Creating…" : "Host a game"}
            </button>
            <button type="button" className="btn-quiet" onClick={resetDefaults}>
              Reset to defaults
            </button>
          </div>
          {createError && <p className="error-banner">{createError}</p>}
        </section>
      </div>
    </div>
  );
}
