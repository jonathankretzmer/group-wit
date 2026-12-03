import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useGame } from "../useGame";
import { getHostToken } from "../idStore";
import { Countdown } from "../components/Countdown";
import type { State } from "../../shared/protocol";

type LibraryMeta = { id: string; name: string; description: string; promptCount: number };

const MIN_ROUNDS = 1;
const MAX_ROUNDS = 50;

export function Host() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const token = getHostToken(code);
  const { state, progress, error, status, terminalCode, send, serverNow } = useGame(code, "host", {
    token: token ?? undefined,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);

  if (!token) {
    return (
      <div className="page-centered">
        <p>No host token found for {code} on this device.</p>
      </div>
    );
  }

  if (terminalCode) {
    return (
      <div className="page-centered">
        <p>Not authorised, or this game has ended.</p>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="page-centered">
        <p>Connecting…</p>
      </div>
    );
  }

  const phase = state.phase;
  const canStart = phase === "LOBBY" || phase === "RESULTS";
  const inRound = phase === "ANSWER" || phase === "VOTE" || phase === "FINALE";
  const roundsPlayed = state.round?.number ?? 0;
  const roundsLeft = state.totalRounds - roundsPlayed;

  const progressLabel =
    phase === "ANSWER"
      ? `${progress?.answered ?? 0} answered, ${progress?.passed ?? 0} passed`
      : phase === "VOTE"
        ? `${progress?.votesCast ?? 0} votes cast`
        : phase === "FINALE"
          ? `${progress?.finaleVotes ?? 0} voted`
          : null;

  return (
    <div className="page">
      <div className="topbar">
        <div className="topbar-main">
          <span className="code">{code}</span>
          <a className="btn-link" href={`/display/${code}`} target="_blank" rel="noreferrer">
            Open display ↗
          </a>
        </div>
        <Countdown endsAt={state.phaseEndsAt} now={serverNow} />
      </div>

      {status !== "open" && <p className="round-tag">Reconnecting…</p>}
      {error && <p className="error-banner">{error.message}</p>}

      <div className="stat-row">
        <div className="stat">
          <span className="stat-label">Phase</span>
          <span className="stat-value">{phase}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Players</span>
          <span className="stat-value">{state.playerCount}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Round</span>
          <span className="stat-value">
            {roundsPlayed} / {state.totalRounds}
          </span>
        </div>
        {progressLabel && (
          <div className="stat">
            <span className="stat-label">Progress</span>
            <span className="stat-value">{progressLabel}</span>
          </div>
        )}
      </div>

      {state.host && <p className="round-tag">{state.host.libraryNames.join(" + ")}</p>}

      {state.host?.promptPreview && (
        <div className="prompt-card">
          <p className="prompt">{state.host.promptPreview.text}</p>
        </div>
      )}

      <div className="controls">
        {canStart && (
          <div className="panel">
            <p className="panel-title">Set up the next round</p>
            <div className="control-group">
              <button onClick={() => send({ type: "host.reroll" })}>Re-roll prompt</button>
              {roundsLeft > 0 ? (
                <button className="btn-primary" onClick={() => send({ type: "host.startRound" })}>
                  Start round
                </button>
              ) : (
                <span className="round-tag">All {state.totalRounds} rounds complete</span>
              )}
              <button className="btn-quiet" onClick={() => setSettingsOpen((v) => !v)}>
                {settingsOpen ? "Close settings" : "Settings"}
              </button>
            </div>
          </div>
        )}

        {canStart && settingsOpen && state.host && (
          <SettingsPanel
            key={phase}
            currentLibraryIds={state.host.libraryIds}
            currentNumRounds={state.host.settings.numRounds}
            currentUseTimer={state.host.settings.useTimer}
            onSave={(libraryIds, numRounds, useTimer) => {
              send({ type: "host.setLibraries", libraryIds });
              send({ type: "host.settings", settings: { numRounds, useTimer } });
              setSettingsOpen(false);
            }}
          />
        )}

        {inRound && (
          <div className="panel">
            <p className="panel-title">In progress</p>
            <div className="control-group">
              <button className="btn-primary" onClick={() => send({ type: "host.advance" })}>
                Advance
              </button>
              {state.host?.settings.useTimer && <button onClick={() => send({ type: "host.extend" })}>+15s</button>}
              <button className="btn-danger" onClick={() => send({ type: "host.cancelRound" })}>
                Cancel round
              </button>
            </div>
          </div>
        )}

        {state.host && state.host.players.length > 0 && <PlayerList players={state.host.players} send={send} />}

        <div className="panel">
          <p className="panel-title">{phase === "ENDED" ? "Game over" : "Danger zone"}</p>
          <div className="control-group">
            {phase === "ENDED" ? (
              <button className="btn-primary" onClick={() => navigate("/")}>
                Host a new game
              </button>
            ) : (
              <button className="btn-danger" onClick={() => send({ type: "host.endGame" })}>
                End game
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function PlayerList({
  players,
  send,
}: {
  players: NonNullable<State["host"]>["players"];
  send: (msg: { type: "host.kick"; playerId: string }) => void;
}) {
  return (
    <div className="panel">
      <p className="panel-title">Players ({players.length})</p>
      <ul className="kv-list">
        {players.map((p) => (
          <li key={p.id}>
            <span>
              {p.connected ? "●" : "○"} {p.nickname} <span className="kv-value">{p.score}</span>
            </span>
            <button className="btn-danger" onClick={() => send({ type: "host.kick", playerId: p.id })}>
              Kick
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SettingsPanel({
  currentLibraryIds,
  currentNumRounds,
  currentUseTimer,
  onSave,
}: {
  currentLibraryIds: string[];
  currentNumRounds: number;
  currentUseTimer: boolean;
  onSave: (libraryIds: string[], numRounds: number, useTimer: boolean) => void;
}) {
  const [libraries, setLibraries] = useState<LibraryMeta[]>([]);
  const [libraryIds, setLibraryIds] = useState<string[]>(currentLibraryIds);
  const [numRounds, setNumRounds] = useState(currentNumRounds);
  const [useTimer, setUseTimer] = useState(currentUseTimer);

  useEffect(() => {
    fetch("/api/libraries")
      .then((r) => r.json())
      .then((data) => setLibraries(data as LibraryMeta[]));
  }, []);

  function toggleLibrary(id: string) {
    setLibraryIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function setRounds(n: number) {
    setNumRounds(Math.min(MAX_ROUNDS, Math.max(MIN_ROUNDS, n)));
  }

  return (
    <div className="panel">
      <p className="panel-title">Settings</p>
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
        <label htmlFor="host-num-rounds">Rounds</label>
        <div className="stepper">
          <button type="button" onClick={() => setRounds(numRounds - 1)} aria-label="Fewer rounds">
            −
          </button>
          <input
            id="host-num-rounds"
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
      <button
        className="btn-primary"
        disabled={libraryIds.length === 0}
        onClick={() => onSave(libraryIds, numRounds, useTimer)}
      >
        Save settings
      </button>
    </div>
  );
}
