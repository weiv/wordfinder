// How best moves are ranked. Pure data.

export const STRATEGY = {
  blockWeight: 0.7,       // share of the opponent's average best reply taken off a play's value
  useReplies: false,      // rank by simulated replies (simulateReplies)
  useUnseenLeave: false,  // leave values use the unseen tiles (leaveValue's second argument)
}
