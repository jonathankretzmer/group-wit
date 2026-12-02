import { useParams } from "react-router";
import { useGame } from "../useGame";
import { Countdown } from "../components/Countdown";
import { QrCode } from "../components/QrCode";
import type { LeaderRow, RoundResults } from "../../shared/protocol";

export function Display() {
  const { code = "" } = useParams();
  const { state, progress, serverNow } = useGame(code, "display");

  if (!state) {
    return (
      <div className="page">
        <p>Connecting…</p>
      </div>
    );
  }

  const joinUrl = `${window.location.origin}/play/${code}`;
  const phase = state.phase;

  return (
    <div className="page">
      <div className="code">{code}</div>
      <Countdown endsAt={state.phaseEndsAt} now={serverNow} />
      {state.round && <p>Round {state.round.number} of {state.totalRounds}</p>}

      {phase === "LOBBY" && (
        <>
          <QrCode url={joinUrl} />
          <p>{joinUrl}</p>
          <p>{state.playerCount} players joined</p>
        </>
      )}

      {phase === "ANSWER" && state.round && (
        <>
          <p className="prompt">{state.round.prompt}</p>
          <p>
            {progress?.answered ?? 0} answered, {progress?.passed ?? 0} passed of {state.playerCount}
          </p>
        </>
      )}

      {phase === "VOTE" && (
        <>
          <p>Voting…</p>
          <p>{progress?.votesCast ?? 0} votes cast</p>
        </>
      )}

      {phase === "FINALE" && state.round?.finalists && (
        <>
          <p className="prompt">{state.round.prompt}</p>
          <div className="tap-targets">
            <div className="tap-target">{state.round.finalists.a.text}</div>
            <div className="tap-target">{state.round.finalists.b.text}</div>
          </div>
          <p>{progress?.finaleVotes ?? 0} voted</p>
        </>
      )}

      {phase === "RESULTS" && state.round?.results && <ResultsDisplay results={state.round.results} />}

      {(phase === "LOBBY" || phase === "RESULTS") && state.leaderboard && (
        <Leaderboard rows={state.leaderboard} />
      )}

      {phase === "ENDED" && state.leaderboard && (
        <>
          <h2>Final results</h2>
          <Leaderboard rows={state.leaderboard} />
          <p>
            <a href="/">Back to home</a>
          </p>
        </>
      )}
    </div>
  );
}

function Leaderboard({ rows }: { rows: LeaderRow[] }) {
  return (
    <ol className="leaderboard">
      {rows.map((r) => (
        <li key={r.playerId}>
          <span>
            #{r.rank} {r.nickname}
          </span>
          <span>{r.score}</span>
        </li>
      ))}
    </ol>
  );
}

function ResultsDisplay({ results }: { results: RoundResults }) {
  if (results.void) return <p>No answers this round.</p>;
  return (
    <div>
      {results.finalists && (
        <div className="tap-targets">
          <div className="tap-target">
            {results.finalists.a.text} — {results.finalists.a.authorNickname}
          </div>
          <div className="tap-target">
            {results.finalists.b.text} — {results.finalists.b.authorNickname}
          </div>
        </div>
      )}
      {results.finaleVoteSplit && (
        <p>
          {results.finaleVoteSplit.a} — {results.finaleVoteSplit.b}
        </p>
      )}
      {results.topAnswers && results.topAnswers.length > 0 && (
        <div>
          <h3>Top answers</h3>
          <ul className="leaderboard">
            {results.topAnswers.map((a) => (
              <li key={a.id}>
                <span>
                  {a.text} — {a.authorNickname}
                </span>
                <span>{Math.round(a.winRate * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
