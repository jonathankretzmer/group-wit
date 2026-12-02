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
      <div className="page">
        <p>No host token found for {code} on this device.</p>
      </div>
    );
  }

  if (terminalCode) {
    return (
      <div className="page">
        <p>Not authorised, or this game has ended.</p>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="page">
        <p>Connecting…</p>
      </div>
    );
  }

  const phase = state.phase;
  const canStart = phase === "LOBBY" || phase === "RESULTS";
  const inRound = phase === "ANSWER" || phase === "VOTE" || phase === "FINALE";
  const roundsPlayed = state.round?.number ?? 0;
  const roundsLeft = state.totalRounds - roundsPlayed;

  return (
    <div className="page">
      <div className="code">{code}</div>
      <p>
        <a href={`/display/${code}`} target="_blank" rel="noreferrer">
          Open display
        </a>
      </p>
      <Countdown endsAt={state.phaseEndsAt} now={serverNow} />
      {error && <p className="error-banner">{error.message}</p>}
      <p>
        Phase: {phase} — {state.playerCount} players connected — round {roundsPlayed} of {state.totalRounds}
      </p>

      {state.host && (
        <p>
          Libraries: {state.host.libraryIds.join(", ")} — {state.host.remainingPrompts} prompts left
        </p>
      )}
      {state.host?.promptPreview && <p className="prompt">{state.host.promptPreview.text}</p>}

      {phase === "ANSWER" && (
        <p>
          {progress?.answered ?? 0} answered, {progress?.passed ?? 0} passed
        </p>
      )}
      {phase === "VOTE" && <p>{progress?.votesCast ?? 0} votes cast</p>}
      {phase === "FINALE" && <p>{progress?.finaleVotes ?? 0} voted</p>}

      <div className="host-controls">
        {canStart && (
          <>
            <button onClick={() => send({ type: "host.reroll" })}>Re-roll prompt</button>
            {roundsLeft > 0 ? (
              <button onClick={() => send({ type: "host.startRound" })}>Start round</button>
            ) : (
              <p>All {state.totalRounds} rounds complete — end the game when ready.</p>
            )}
          </>
        )}
        {inRound && (
          <>
            <button onClick={() => send({ type: "host.advance" })}>Advance</button>
            <button onClick={() => send({ type: "host.extend" })}>+15s</button>
            <button onClick={() => send({ type: "host.cancelRound" })}>Cancel round</button>
          </>
        )}
        {phase === "ENDED" ? (
          <button onClick={() => navigate("/")}>Host a new game</button>
        ) : (
          <button onClick={() => send({ type: "host.endGame" })}>End game</button>
        )}
      </div>
    </div>
  );
}
