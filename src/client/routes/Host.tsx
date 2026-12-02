import { useNavigate, useParams } from "react-router";
import { useGame } from "../useGame";
import { getHostToken } from "../idStore";
import { Countdown } from "../components/Countdown";

export function Host() {
  const navigate = useNavigate();
  const { code = "" } = useParams();
  const token = getHostToken(code);
  const { state, progress, error, terminalCode, send, serverNow } = useGame(code, "host", {
    token: token ?? undefined,
  });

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

      {state.host && (
        <p className="round-tag">
          {state.host.libraryNames.join(" + ")} — {state.host.remainingPrompts} prompts left
        </p>
      )}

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
            </div>
          </div>
        )}

        {inRound && (
          <div className="panel">
            <p className="panel-title">In progress</p>
            <div className="control-group">
              <button className="btn-primary" onClick={() => send({ type: "host.advance" })}>
                Advance
              </button>
              <button onClick={() => send({ type: "host.extend" })}>+15s</button>
              <button className="btn-danger" onClick={() => send({ type: "host.cancelRound" })}>
                Cancel round
              </button>
            </div>
          </div>
        )}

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
