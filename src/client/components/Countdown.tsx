import { useEffect, useRef, useState } from "react";

export function Countdown({ endsAt, now }: { endsAt?: number; now: () => number }) {
  const [remaining, setRemaining] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const lastAnnouncedRef = useRef<number | null>(null);

  useEffect(() => {
    if (!endsAt) return;
    lastAnnouncedRef.current = null;
    const tick = () => {
      const left = Math.max(0, endsAt - now());
      setRemaining(left);
      const secs = Math.ceil(left / 1000);
      if ((secs === 10 || secs === 0) && lastAnnouncedRef.current !== secs) {
        lastAnnouncedRef.current = secs;
        setAnnouncement(secs === 0 ? "Time's up" : "10 seconds left");
      }
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [endsAt, now]);

  if (!endsAt) return null;
  const secs = Math.max(0, Math.ceil(remaining / 1000));

  return (
    <>
      <div className={`countdown${secs <= 10 ? " urgent" : ""}`} aria-hidden="true">
        {secs}s
      </div>
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
    </>
  );
}
