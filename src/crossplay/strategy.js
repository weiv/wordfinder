// How best moves are ranked. Pure data. Why these values: docs/crossplay-ranking-measurements.md

export const STRATEGY = {
  blockWeight: 0.8,       // share of the opponent's average best reply taken off a play's value
  useReplies: true,       // rank by simulated replies (simulateReplies)
  useUnseenLeave: false,  // leave values use the unseen tiles (leaveValue's second argument)
}
