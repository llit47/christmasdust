// Advertised population is not proof of people. These helpers only describe what a
// server reports; they never claim that a server is fake.
const MIN_POINTS = 40; // at least 20 of the last 24 measured hours
const MIN_PLAYERS = 3;
const MAX_SPREAD = 2;

export function reportedBots(server) {
  const bots = Number.isFinite(server.bots) ? server.bots : 0;
  return Math.max(0, Math.min(bots, server.players));
}

// True when the undeclared part of a 24h half-hour history barely moves. The 5th-95th
// percentile range ignores brief restarts and map changes. Declared bots are already
// labelled, so a server that openly reports them is not flagged for the same count.
export function steadyPopulation(points, server) {
  if (!Array.isArray(points)) return false;
  const measured = points.filter(Number.isFinite).sort((a, b) => a - b);
  if (measured.length < MIN_POINTS) return false;
  const at = share => measured[Math.round((measured.length - 1) * share)];
  return at(.95) - at(.05) <= MAX_SPREAD && at(.5) - reportedBots(server) >= MIN_PLAYERS;
}

export function likelyPlayers(server, steady = false) {
  return steady ? 0 : Math.max(0, server.players - reportedBots(server));
}
