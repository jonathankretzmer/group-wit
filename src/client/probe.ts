import PartySocket from "partysocket";

const statusEl = document.getElementById("status")!;
const log = (msg: string) => {
  statusEl.textContent += `${msg}\n`;
};

const socket = new PartySocket({
  host: window.location.host,
  party: "game",
  room: "m0-test",
});

socket.addEventListener("open", () => {
  log("connected");
  socket.send(JSON.stringify({ t: Date.now() }));
});

socket.addEventListener("message", (event) => {
  const data = JSON.parse(event.data as string);
  if (typeof data.t === "number") {
    log(`round-trip: ${Date.now() - data.t}ms`);
  } else {
    log(`hello from server, serverNow=${data.now}`);
  }
});

socket.addEventListener("close", (event) => {
  log(`closed: ${event.code} ${event.reason}`);
});
