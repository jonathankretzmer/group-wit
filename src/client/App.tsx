import { Route, Routes } from "react-router";
import { Home } from "./routes/Home";
import { Host } from "./routes/Host";
import { Player } from "./routes/Player";
import { Display } from "./routes/Display";

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/host/:code" element={<Host />} />
      <Route path="/display/:code" element={<Display />} />
      <Route path="/play/:code" element={<Player />} />
    </Routes>
  );
}
