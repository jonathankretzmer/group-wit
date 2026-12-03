import { useParams } from "react-router";
import { useGame } from "../useGame";
import { Countdown } from "../components/Countdown";
import { QrCode } from "../components/QrCode";
import type { LeaderRow, RoundResults } from "../../shared/protocol";

export function Display() {
  const { code = "" } = useParams();
  const { state, progress, status, serverNow } = useGame(code, "display");

  if (!state) {
    return (
      <div className="page-centered">
        <p>Connecting…</p>
      </div>
    );
  }

  const joinUrl = `${window.location.origin}/play/${code}`;
  const phase = state.phase;

  return (
    <div className="page display-page">
      <div className="corner-cluster">
        <span className="code">{code}</span>
        <QrCode url={joinUrl} size={72} />
      </div>
      <Countdown endsAt={state.phaseEndsAt} now={serverNow} />
      {state.round && (
        <span className="round-tag">
          Round {state.round.number} of {state.totalRounds}
        </span>
      )}
      {status !== "open" && <p className="round-tag">Reconnecting…</p>}

      {phase === "LOBBY" && (
        <>
          <span className="join-url">{joinUrl}</span>
          <p>{state.playerCount} players joined</p>
        </>
      )}

      {phase === "ANSWER" && state.round && (
        <>
          <div className="prompt-card">
            <p className="prompt">{state.round.prompt}</p>
          </div>
          <p>
            {progress?.answered ?? 0} answered, {progress?.passed ?? 0} passed of {state.playerCount}
          </p>
        </>
      )}

      {phase === "VOTE" && state.round && (
        <>
          <div className="prompt-card">
            <p className="prompt">{state.round.prompt}</p>
          </div>
          <p className="panel-title">Voting…</p>
          <p>{progress?.votesCast ?? 0} votes cast</p>
        </>
      )}

      {phase === "FINALE" && state.round?.finalists && (
        <>
          <div className="prompt-card">
            <p className="prompt">{state.round.prompt}</p>
          </div>
          <div className="tap-targets">
            <div className="tap-target">{state.round.finalists.a.text}</div>
            <div className="tap-target">{state.round.finalists.b.text}</div>
          </div>
          <p>{progress?.finaleVotes ?? 0} voted</p>
        </>
      )}

      {phase === "RESULTS" && state.round?.results && (
        <ResultsDisplay prompt={state.round.prompt} results={state.round.results} />
      )}

      {(phase === "LOBBY" || phase === "RESULTS") && state.leaderboard && (
        <Leaderboard rows={state.leaderboard} />
      )}

      {phase === "ENDED" && state.leaderboard && (
        <>
          <h2>Final results</h2>
          <Leaderboard rows={state.leaderboard} />
          <a className="btn-link" href="/">
            Back to home
          </a>
        </>
      )}
    </div>
  );
}

function Leaderboard({ rows }: { rows: LeaderRow[] }) {
  return (
    <ol className="leaderboard">
      {rows.map((r) => (
        <li key={r.playerId} className={r.rank === 1 ? "rank-1" : undefined}>
          <span className="rank">#{r.rank}</span>
          <span className="name">{r.nickname}</span>
          <span className="score">{r.score}</span>
        </li>
      ))}
    </ol>
  );
}

function ResultsDisplay({ prompt, results }: { prompt: string; results: RoundResults }) {
  if (results.void) return <p>No answers this round.</p>;
  return (
    <>
      <div className="prompt-card">
        <p className="prompt">{prompt}</p>
      </div>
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
        <p className="round-tag">
          {results.finaleVoteSplit.a} — {results.finaleVoteSplit.b}
        </p>
      )}
      {results.topAnswers && results.topAnswers.length > 0 && (
        <div className="panel">
          <p className="panel-title">Top answers</p>
          <ul className="kv-list">
            {results.topAnswers.map((a) => (
              <li key={a.id}>
                <span>
                  {a.text} — {a.authorNickname}
                </span>
                <span className="kv-value">{Math.round(a.winRate * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
