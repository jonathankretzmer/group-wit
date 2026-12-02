import { useCallback, useEffect, useRef, useState } from "react";
import { usePartySocket } from "partysocket/react";
import type { ClientMessage, ErrorMsg, PairOffer, Progress, Role, ServerMessage, State } from "../shared/protocol";

export type ConnStatus = "connecting" | "open" | "closed";

const NO_RECONNECT_CODES = new Set([4001, 4003, 4004, 4010]);

export function useGame(code: string, role: Role, opts?: { playerId?: string; token?: string }) {
  const [state, setState] = useState<State | null>(null);
  const [pairOffer, setPairOffer] = useState<PairOffer | null>(null);
  const [pairsDone, setPairsDone] = useState(false);
  const [error, setError] = useState<ErrorMsg | null>(null);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [terminalCode, setTerminalCode] = useState<number | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const offsetRef = useRef(0);
  const phaseRef = useRef<string | undefined>(undefined);

  const query: Record<string, string> = { role };
  if (opts?.token) query.token = opts.token;

  const socket = usePartySocket({
    party: "game",
    room: code,
    id: role === "player" ? opts?.playerId : undefined,
    query,
    maxEnqueuedMessages: 20,
    onOpen: () => setStatus("open"),
    onClose: (ev) => {
      setStatus("closed");
      if (NO_RECONNECT_CODES.has(ev.code)) setTerminalCode(ev.code);
    },
    onMessage: (ev) => {
      const msg = JSON.parse(ev.data as string) as ServerMessage;
      if (msg.type === "state") {
        offsetRef.current = msg.serverNow - Date.now();
        if (phaseRef.current !== msg.phase) {
          phaseRef.current = msg.phase;
          setProgress(null);
        }
        setState(msg);
      } else if (msg.type === "pair.offer") {
        setPairOffer(msg);
        setPairsDone(false);
      } else if (msg.type === "pair.done") {
        setPairOffer(null);
        setPairsDone(true);
      } else if (msg.type === "progress") {
        setProgress(msg);
      } else if (msg.type === "error") {
        setError(msg);
      }
    },
  });

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(t);
  }, [error]);

  const send = useCallback((msg: ClientMessage) => socket.send(JSON.stringify(msg)), [socket]);
  const serverNow = useCallback(() => Date.now() + offsetRef.current, []);

  return { state, pairOffer, pairsDone, progress, error, status, terminalCode, send, serverNow };
}
