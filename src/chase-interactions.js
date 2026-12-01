const CALLOUT_GAP = 8.5;
const REACH_GAP = 2.8;
const REACH_RESET_GAP = 4.5;
const BREAKAWAY_GAP = 11;

export function createChaseInteractions() {
  let zone = "apart";
  let action = null;
  let startedAt = 0;

  function begin(next, elapsed) {
    action = next;
    startedAt = elapsed;
  }

  return {
    update({ phase, gap, elapsed }) {
      if (phase === "ready") return { action: null, age: 0 };
      if (phase === "finished") return { action: "caught", age: 0 };

      if (phase === "running") {
        if (gap <= REACH_GAP && zone !== "reach") {
          zone = "reach";
          begin("reach", elapsed);
        } else if (gap <= CALLOUT_GAP && zone === "apart") {
          zone = "close";
          begin("call", elapsed);
        } else if (gap >= BREAKAWAY_GAP && zone !== "apart") {
          zone = "apart";
          begin("breakaway", elapsed);
        } else if (gap >= REACH_RESET_GAP && zone === "reach") {
          zone = "close";
        }
      }

      return { action, age: elapsed - startedAt };
    },
  };
}
