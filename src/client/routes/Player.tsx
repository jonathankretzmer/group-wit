import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { useGame } from "../useGame";
import { getOrCreatePlayerId, getStoredNickname, setStoredNickname } from "../idStore";
import { Countdown } from "../components/Countdown";
import type { AnswerPublic, GroupOffer, LeaderRow, PlayerRoundSummary } from "../../shared/protocol";

function terminalMessage(code: number): string {
  switch (code) {
    case 4001:
      return "Not authorised.";
    case 4003:
      return "You were removed from this game.";
    case 4004:
      return "Game not found.";
    case 4010:
      return "This game has expired.";
    default:
      return "Disconnected.";
  }
}

export function Player() {
  const { code = "" } = useParams();
  const playerId = useMemo(() => getOrCreatePlayerId(code), [code]);
  const { state, groupOffer, groupDone, error, status, terminalCode, send, serverNow } = useGame(code, "player", {
    playerId,
  });

  const [nickname, setNickname] = useState(() => getStoredNickname());
  const [answerText, setAnswerText] = useState("");
  const joined = !!state?.me?.nickname;

  useEffect(() => {
    setAnswerText(state?.me?.myAnswer ?? "");
  }, [state?.round?.id, state?.me?.myAnswer]);

  if (terminalCode) {
    return (
      <div className="page-centered">
        <p>{terminalMessage(terminalCode)}</p>
      </div>
    );
  }

  if (status !== "open" && !state) {
    return (
      <div className="page-centered">
        <p>Connecting…</p>
      </div>
    );
  }

  if (!joined) {
    return (
      <div className="page">
        <h1 className="brand">{code}</h1>
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = nickname.trim();
            if (trimmed) {
              setStoredNickname(trimmed);
              send({ type: "join", nickname: trimmed });
            }
          }}
        >
          <div className="field">
            <label htmlFor="nickname">Nickname</label>
            <input
              id="nickname"
              type="text"
              placeholder="What should we call you?"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              maxLength={24}
              autoFocus
            />
          </div>
          <button type="submit" className="btn-primary">
            Join
          </button>
        </form>
        {error && <p className="error-banner">{error.message}</p>}
      </div>
    );
  }

  const phase = state!.phase;
  const me = state!.me;

  return (
    <div className="page">
      <div className="topbar">
        <div className="identity">
          {me?.nickname} <span className="score">{me?.score ?? 0}</span>
          {me?.rank ? <span className="round-tag">#{me.rank}</span> : null}
        </div>
        <Countdown endsAt={state!.phaseEndsAt} now={serverNow} />
      </div>
      {state!.round && (
        <span className="round-tag">
          Round {state!.round.number} of {state!.totalRounds}
        </span>
      )}
      {status !== "open" && <p className="round-tag">Reconnecting…</p>}
      {error && <p className="error-banner">{error.message}</p>}

      {phase === "LOBBY" && <p>Waiting for the next round…</p>}

      {phase === "ANSWER" && state!.round && (
        <AnswerForm
          prompt={state!.round.prompt}
          text={answerText}
          onTextChange={setAnswerText}
          answered={!!me?.answered}
          passed={!!me?.passed}
          onSubmit={(text) => send({ type: "answer", roundId: state!.round!.id, text })}
          onPass={() => send({ type: "answer.pass", roundId: state!.round!.id })}
        />
      )}

      {phase === "VOTE" && (
        <VotePane
          prompt={state!.round?.prompt}
          groupOffer={groupOffer}
          groupDone={groupDone}
          onVote={(groupId, choice) => send({ type: "group.vote", groupId, choice })}
        />
      )}

      {phase === "FINALE" && state!.round?.finalists && me?.canVote && (
        <FinalePane
          prompt={state!.round.prompt}
          finalists={state!.round.finalists}
          myVote={me?.finaleVote}
          onVote={(choice) => send({ type: "finale.vote", roundId: state!.round!.id, choice })}
        />
      )}
      {phase === "FINALE" && state!.round?.finalists && !me?.canVote && (
        <>
          <div className="prompt-card">
            <p className="prompt">{state!.round.prompt}</p>
          </div>
          <p>Your answer made the final cut — sit back while everyone else votes!</p>
        </>
      )}

      {phase === "RESULTS" &&
        (me?.lastRound ? <ResultsPane summary={me.lastRound} /> : <p>No points this round.</p>)}

      {(phase === "LOBBY" || phase === "RESULTS") && state!.leaderboard && (
        <PlayerLeaderboard rows={state!.leaderboard} playerId={playerId} />
      )}

      {phase === "ENDED" && (
        <>
          <p>
            Game over — final rank #{me?.rank}, {me?.score} points.
          </p>
          <a className="btn-link" href="/">
            Back to home
          </a>
        </>
      )}
    </div>
  );
}

function AnswerForm({
  prompt,
  text,
  onTextChange,
  answered,
  passed,
  onSubmit,
  onPass,
}: {
  prompt: string;
  text: string;
  onTextChange: (t: string) => void;
  answered: boolean;
  passed: boolean;
  onSubmit: (text: string) => void;
  onPass: () => void;
}) {
  if (answered) {
    return (
      <>
        <div className="prompt-card">
          <p className="prompt">{prompt}</p>
        </div>
        <div className="locked-answer">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4 12.5L9 17.5L20 6.5"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div>
            <p className="locked-answer-label">Submitted</p>
            <p className="locked-answer-text">{text}</p>
          </div>
        </div>
      </>
    );
  }

  const remaining = 80 - text.length;

  return (
    <>
      <div className="prompt-card">
        <p className="prompt">{prompt}</p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onSubmit(text.trim());
        }}
      >
        <div className="field">
          <label htmlFor="answer">Your answer</label>
          <input
            id="answer"
            type="text"
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            maxLength={80}
            autoFocus
          />
        </div>
        <div className="answer-row">
          <button type="submit" className="btn-primary" disabled={!text.trim()}>
            {passed ? "Submit (cancels pass)" : "Submit"}
          </button>
          <button type="button" className="btn-quiet" onClick={onPass} disabled={passed}>
            {passed ? "Passed" : "Pass"}
          </button>
          <span className={`answer-count${remaining <= 10 ? " answer-count-tight" : ""}`}>{remaining} left</span>
        </div>
      </form>
    </>
  );
}

function VotePane({
  prompt,
  groupOffer,
  groupDone,
  onVote,
}: {
  prompt?: string;
  groupOffer: GroupOffer | null;
  groupDone: boolean;
  onVote: (groupId: string, choice: string) => void;
}) {
  if (groupDone) return <p>You're done voting — waiting for everyone else…</p>;
  if (!groupOffer) return <p>Loading the next group…</p>;
  return (
    <>
      {prompt && (
        <div className="prompt-card">
          <p className="prompt">{prompt}</p>
        </div>
      )}
      <p className="panel-title">Which is funnier?</p>
      <div className="tap-targets">
        {groupOffer.candidates.map((c) => (
          <button key={c.id} className="tap-target" onClick={() => onVote(groupOffer.groupId, c.id)}>
            {c.text}
          </button>
        ))}
      </div>
      <button className="btn-quiet" onClick={() => onVote(groupOffer.groupId, "skip")}>
        Can't decide
      </button>
    </>
  );
}

function FinalePane({
  prompt,
  finalists,
  myVote,
  onVote,
}: {
  prompt: string;
  finalists: AnswerPublic[];
  myVote?: string;
  onVote: (choice: string) => void;
}) {
  return (
    <>
      <div className="prompt-card">
        <p className="prompt">{prompt}</p>
      </div>
      <p className="panel-title">Pick the funnier finalist</p>
      <div className="tap-targets">
        {finalists.map((f) => (
          <button key={f.id} className="tap-target" onClick={() => onVote(f.id)} aria-pressed={myVote === f.id}>
            {f.text}
          </button>
        ))}
      </div>
      {myVote && <p>Your vote is saved — you can change it until the deadline.</p>}
    </>
  );
}

function ResultsPane({ summary }: { summary: PlayerRoundSummary }) {
  return (
    <div className="panel">
      <p className="panel-title">+{summary.points} points this round</p>
      <ul className="kv-list">
        {Object.entries(summary.breakdown).map(([kind, points]) => (
          <li key={kind}>
            <span>{kind}</span>
            <span className="kv-value">+{points}</span>
          </li>
        ))}
      </ul>
      {summary.answerWinRate !== undefined && (
        <p>Your answer won {Math.round(summary.answerWinRate * 100)}% of comparisons.</p>
      )}
      <p>
        New rank: <strong>#{summary.newRank}</strong>
      </p>
    </div>
  );
}

function PlayerLeaderboard({ rows, playerId }: { rows: LeaderRow[]; playerId: string }) {
  const top10 = rows.length > 10 ? rows.slice(0, 10) : rows;
  const myRow = rows.length > 10 ? rows[rows.length - 1] : undefined;
  return (
    <div className="panel">
      <p className="panel-title">Leaderboard</p>
      <ol className="leaderboard">
        {top10.map((r) => (
          <li key={r.playerId} className={r.playerId === playerId ? "you" : undefined}>
            <span className="rank">#{r.rank}</span>
            <span className="name">{r.nickname}</span>
            <span className="score">{r.score}</span>
          </li>
        ))}
      </ol>
      {myRow && (
        <>
          <p className="round-tag">{myRow.rank - 1} players ahead of you</p>
          <ol className="leaderboard">
            <li className="you">
              <span className="rank">#{myRow.rank}</span>
              <span className="name">{myRow.nickname}</span>
              <span className="score">{myRow.score}</span>
            </li>
          </ol>
        </>
      )}
    </div>
  );
}
