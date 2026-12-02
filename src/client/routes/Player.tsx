import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { useGame } from "../useGame";
import { getOrCreatePlayerId } from "../idStore";
import { Countdown } from "../components/Countdown";
import type { AnswerPublic, PairOffer, PlayerRoundSummary } from "../../shared/protocol";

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
  const { state, pairOffer, pairsDone, error, status, terminalCode, send, serverNow } = useGame(code, "player", {
    playerId,
  });

  const [nickname, setNickname] = useState("");
  const [answerText, setAnswerText] = useState("");
  const joined = !!state?.me?.nickname;

  useEffect(() => {
    setAnswerText(state?.me?.myAnswer ?? "");
  }, [state?.round?.id, state?.me?.myAnswer]);

  if (terminalCode) {
    return (
      <div className="page">
        <p>{terminalMessage(terminalCode)}</p>
      </div>
    );
  }

  if (status !== "open" && !state) {
    return (
      <div className="page">
        <p>Connecting…</p>
      </div>
    );
  }

  if (!joined) {
    return (
      <div className="page">
        <h1>Join {code}</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (nickname.trim()) send({ type: "join", nickname: nickname.trim() });
          }}
        >
          <input
            type="text"
            placeholder="Nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            maxLength={24}
            autoFocus
          />
          <button type="submit">Join</button>
        </form>
        {error && <p className="error-banner">{error.message}</p>}
      </div>
    );
  }

  const phase = state!.phase;
  const me = state!.me;

  return (
    <div className="page">
      <p>
        {me?.nickname} — score {me?.score ?? 0}
        {me?.rank ? ` (rank #${me.rank})` : ""}
      </p>
      <Countdown endsAt={state!.phaseEndsAt} now={serverNow} />
      {state!.round && <p>Round {state!.round.number} of {state!.totalRounds}</p>}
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
          pairOffer={pairOffer}
          pairsDone={pairsDone}
          onVote={(pairId, choice) => send({ type: "pair.vote", pairId, choice })}
        />
      )}

      {phase === "FINALE" && state!.round?.finalists && (
        <FinalePane
          finalists={state!.round.finalists}
          myVote={me?.finaleVote}
          onVote={(choice) => send({ type: "finale.vote", roundId: state!.round!.id, choice })}
        />
      )}

      {phase === "RESULTS" &&
        (me?.lastRound ? <ResultsPane summary={me.lastRound} /> : <p>No points this round.</p>)}

      {phase === "ENDED" && (
        <>
          <p>
            Game over — final rank #{me?.rank}, {me?.score} points.
          </p>
          <p>
            <a href="/">Back to home</a>
          </p>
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
      <div>
        <p className="prompt">{prompt}</p>
        <div className="answer-submitted">
          <p>✓ Submitted</p>
          <p>{text}</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <p className="prompt">{prompt}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onSubmit(text.trim());
        }}
      >
        <input
          type="text"
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          maxLength={80}
          autoFocus
        />
        <div>{text.length}/80</div>
        <button type="submit" disabled={!text.trim()}>
          {passed ? "Submit (cancels pass)" : "Submit"}
        </button>
      </form>
      <button onClick={onPass} disabled={passed}>
        {passed ? "Passed" : "Pass"}
      </button>
    </div>
  );
}

function VotePane({
  pairOffer,
  pairsDone,
  onVote,
}: {
  pairOffer: PairOffer | null;
  pairsDone: boolean;
  onVote: (pairId: string, choice: "l" | "r" | "skip") => void;
}) {
  if (pairsDone) return <p>You're done voting — waiting for everyone else…</p>;
  if (!pairOffer) return <p>Loading the next pair…</p>;
  return (
    <div>
      <p>Which is funnier?</p>
      <div className="tap-targets">
        <button className="tap-target" onClick={() => onVote(pairOffer.pairId, "l")}>
          {pairOffer.left.text}
        </button>
        <button className="tap-target" onClick={() => onVote(pairOffer.pairId, "r")}>
          {pairOffer.right.text}
        </button>
      </div>
      <button onClick={() => onVote(pairOffer.pairId, "skip")}>Can't decide</button>
    </div>
  );
}

function FinalePane({
  finalists,
  myVote,
  onVote,
}: {
  finalists: { a: AnswerPublic; b: AnswerPublic };
  myVote?: "a" | "b";
  onVote: (choice: "a" | "b") => void;
}) {
  return (
    <div>
      <p>Pick the funnier finalist:</p>
      <div className="tap-targets">
        <button className="tap-target" onClick={() => onVote("a")} aria-pressed={myVote === "a"}>
          {finalists.a.text}
        </button>
        <button className="tap-target" onClick={() => onVote("b")} aria-pressed={myVote === "b"}>
          {finalists.b.text}
        </button>
      </div>
      {myVote && <p>Your vote is saved — you can change it until the deadline.</p>}
    </div>
  );
}

function ResultsPane({ summary }: { summary: PlayerRoundSummary }) {
  return (
    <div>
      <p>+{summary.points} points this round</p>
      <ul className="leaderboard">
        {Object.entries(summary.breakdown).map(([kind, points]) => (
          <li key={kind}>
            <span>{kind}</span>
            <span>+{points}</span>
          </li>
        ))}
      </ul>
      {summary.answerWinRate !== undefined && (
        <p>Your answer won {Math.round(summary.answerWinRate * 100)}% of comparisons.</p>
      )}
      <p>New rank: #{summary.newRank}</p>
    </div>
  );
}
