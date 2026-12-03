import { useParams } from "react-router";
import { useGame } from "../useGame";
import { Countdown } from "../components/Countdown";
import { QrCode } from "../components/QrCode";
import type { AnswerPublic, LeaderRow, RoundResults } from "../../shared/protocol";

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
        <img src="/icon.svg" className="brand-mark" alt="" width={40} height={40} />
        <span className="code">{code}</span>
        <QrCode url={joinUrl} size={72} />
      </div>

      {status !== "open" && <p className="round-tag">Reconnecting…</p>}

      {phase === "ENDED" ? (
        <div className="display-hero">
          <h2>Final results</h2>
          {state.leaderboard && <Leaderboard rows={state.leaderboard} />}
          <a className="btn-link" href="/">
            Back to home
          </a>
        </div>
      ) : (
        <div className="display-grid">
          <div className="display-main">
            <Countdown endsAt={state.phaseEndsAt} now={serverNow} />
            {state.round && (
              <span className="round-tag">
                Round {state.round.number} of {state.totalRounds}
              </span>
            )}
            <CurrentRound phase={phase} joinUrl={joinUrl} playerCount={state.playerCount} state={state} progress={progress} />
          </div>
          <aside className="display-sidebar">
            <div className="panel">
              <p className="panel-title">Game stats</p>
              <div className="stat-row">
                <div className="stat">
                  <span className="stat-label">Players</span>
                  <span className="stat-value">{state.playerCount}</span>
                </div>
                <div className="stat">
                  <span className="stat-label">Round</span>
                  <span className="stat-value">
                    {state.round?.number ?? 0} / {state.totalRounds}
                  </span>
                </div>
              </div>
            </div>
            <div className="panel">
              <p className="panel-title">Leaderboard</p>
              {state.leaderboard ? <Leaderboard rows={state.leaderboard} /> : <p>No scores yet.</p>}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function CurrentRound({
  phase,
  joinUrl,
  playerCount,
  state,
  progress,
}: {
  phase: string;
  joinUrl: string;
  playerCount: number;
  state: NonNullable<ReturnType<typeof useGame>["state"]>;
  progress: ReturnType<typeof useGame>["progress"];
}) {
  if (phase === "LOBBY") {
    return (
      <div className="display-hero">
        <span className="join-url">{joinUrl}</span>
        <p>{playerCount} players joined</p>
      </div>
    );
  }

  if (phase === "ANSWER" && state.round) {
    return (
      <>
        <div className="prompt-card">
          <p className="prompt">{state.round.prompt}</p>
        </div>
        <p>
          {progress?.answered ?? 0} answered, {progress?.passed ?? 0} passed of {playerCount}
        </p>
      </>
    );
  }

  if (phase === "VOTE" && state.round) {
    return (
      <>
        <div className="prompt-card">
          <p className="prompt">{state.round.prompt}</p>
        </div>
        <p className="panel-title">Voting…</p>
        <p>{progress?.votesCast ?? 0} votes cast</p>
      </>
    );
  }

  if (phase === "FINALE" && state.round?.finalists) {
    return (
      <>
        <div className="prompt-card">
          <p className="prompt">{state.round.prompt}</p>
        </div>
        <div className="tap-targets">
          {state.round.finalists.map((f) => (
            <div className="tap-target" key={f.id}>
              {f.text}
            </div>
          ))}
        </div>
        <p>{progress?.finaleVotes ?? 0} voted</p>
      </>
    );
  }

  if (phase === "RESULTS" && state.round?.results) {
    return <ResultsDisplay prompt={state.round.prompt} results={state.round.results} />;
  }

  return null;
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
  const isReplay = results.finalists && !results.finaleVoteSplit;
  return (
    <>
      <div className="prompt-card">
        <p className="prompt">{prompt}</p>
      </div>
      {results.finalists && (
        <>
          {isReplay && <p className="panel-title">And the winner is…</p>}
          <div className="tap-targets">
            {results.finalists.map((f) => (
              <div
                key={f.id}
                className="tap-target"
                aria-pressed={results.winnerIds?.includes(f.authorId) || undefined}
              >
                {f.text} — {f.authorNickname}
                {results.finaleVoteSplit && <span className="kv-value"> {results.finaleVoteSplit[f.id] ?? 0}</span>}
              </div>
            ))}
          </div>
        </>
      )}
      {results.topAnswers && results.topAnswers.length > 0 && (
        <div className="panel">
          <p className="panel-title">Top answers</p>
          <ul className="kv-list">
            {results.topAnswers.map((a: AnswerPublic & { authorNickname: string; winRate: number }) => (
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
