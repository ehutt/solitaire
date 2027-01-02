#!/usr/bin/env node
"use strict";

// Solver-backed audit of the Hint / out-of-moves logic.
//
// The shipped hint engine is driven through whole games of the headless
// Klondike core, always taking the first hint. Four properties are checked, the
// first two against the solver, which does not share the engine's assumptions:
//
//   SOUNDNESS  when there is no hint, the position must be unwinnable.
//              A solvable position declared "out of moves" is a false game
//              over — the worst failure this feature can have.
//   SAFETY     how often a hint taken from a winnable position leaves one that
//              is not. Reported, not enforced: the engine does not look at
//              face-down cards, so it cannot always know.
//
//   LIVENESS   following hints must end the game one way or the other, never
//              cycle through the same positions.
//
//   PURPOSE    a run of hints must end in an uncovered card or a new foundation
//              card, never in a table with no moves left.
//
// Usage: node scripts/verify-hints.cjs [--deals 200] [--draw3] [--seed 1]
//        [--dead-ends-only]   skip the slow SAFETY check

const {
  applyAction, createState, isWon, seededShuffle, solve,
} = require("./klondike-core.cjs");
const SolitaireHints = require("../www/hint-engine.js");

function adviceFor(state, drawCount, scored) {
  return SolitaireHints.advise({
    stock: state.stock,
    waste: state.waste,
    foundations: state.f,
    tableau: state.t.map((pile, column) => ({
      hidden: state.down[column], up: pile.slice(state.down[column]),
    })),
  }, { drawCount, scored });
}

// The app hint expressed as a core action, so it can be applied and solved.
function hintAction({ moves, draw }, state) {
  if (draw) return { source: "stock", action: ["d"] };
  const [{ src: [head], dst }] = moves;
  const to = [dst[0], Number(dst[1])], suit = Math.floor(head / 13);
  if (head % 13 < state.f[suit]) return { source: "foundation pull", action: ["f", suit, ...to] };
  const source = dst[0] === "f" ? "foundation play" : "tableau move";
  if (state.waste[state.waste.length - 1] === head) return { source, action: ["w", ...to] };
  const at = locate(state, head);
  return { source, action: ["t", at.column, at.index, ...to] };
}

function locate(state, id) {
  for (let column = 0; column < 7; column++) {
    const index = state.t[column].indexOf(id);
    if (index >= 0) return { column, index };
  }
  throw new Error(`card ${id} is not in the tableau`);
}

const winnable = (state, drawCount, budget) =>
  solve(null, drawCount, {
    state, nodeLimit: budget.nodes, timeLimitMs: budget.ms, foundationPulls: true,
    maxDepth: 2000,
  });

function parseArgs(argv) {
  const args = { deals: 200, drawCount: 1, seed: 1, nodes: 400_000, ms: 4000 };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--deals") args.deals = Number(argv[++i]);
    else if (argv[i] === "--draw3") args.drawCount = 3;
    else if (argv[i] === "--dead-ends-only") args.deadEndsOnly = true;
    else if (argv[i] === "--seed") args.seed = Number(argv[++i]);
    else if (argv[i] === "--ms") args.ms = Number(argv[++i]);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv);
  const budget = { nodes: args.nodes, ms: args.ms };
  const report = {
    deals: 0, hintWins: 0, deadEnds: 0, falseGameOvers: 0,
    inconclusiveDead: 0, hintsChecked: 0, losingHints: 0, inconclusiveHints: 0,
    unfinished: 0, pointlessRuns: 0, hintsBySource: {}, losingBySource: {},
  };
  const failures = [];

  for (let deal = 0; deal < args.deals; deal++) {
    const order = seededShuffle(args.seed + deal);
    let state = createState(order);
    report.deals++;
    let scored = state.f;              // stands in for the app's undo history
    let sinceProgress = 0;

    for (let step = 0; ; step++) {
      // No game needs this many hints, so they are going round in circles.
      if (step === 2000) {
        report.unfinished++;
        failures.push({ kind: "hint-loop", deal: args.seed + deal, step });
        break;
      }
      if (isWon(state)) { report.hintWins++; break; }
      const advice = adviceFor(state, args.drawCount, scored);

      if (!advice.moves.length && !advice.draw) {
        report.deadEnds++;
        if (sinceProgress) {
          report.pointlessRuns++;
          failures.push({ kind: "pointless-hints", deal: args.seed + deal, step });
        }
        const verdict = winnable(state, args.drawCount, budget);
        if (verdict.solved) {
          report.falseGameOvers++;
          failures.push({ kind: "false-game-over", deal: args.seed + deal, step });
        } else if (verdict.cutoff) report.inconclusiveDead++;
        break;
      }

      const hint = hintAction(advice, state);

      // SAFETY: only meaningful from a position the solver can still win.
      if (!args.deadEndsOnly && !advice.draw && report.hintsChecked < 40 * args.deals) {
        const before = winnable(state, args.drawCount, budget);
        if (before.solved) {
          report.hintsChecked++;
          const after = winnable(
            applyAction(state, hint.action, args.drawCount, false), args.drawCount, budget,
          );
          if (!after.solved) {
            if (after.cutoff) report.inconclusiveHints++;
            else {
              report.losingHints++;
              report.losingBySource[hint.source] = (report.losingBySource[hint.source] || 0) + 1;
            }
          }
        }
      }
      report.hintsBySource[hint.source] = (report.hintsBySource[hint.source] || 0) + 1;
      const next = applyAction(state, hint.action, args.drawCount, true);
      const progress = next.down.some((count, column) => count < state.down[column]) ||
        next.f.some((height, suit) => height > scored[suit]);
      sinceProgress = progress ? 0 : sinceProgress + 1;
      scored = scored.map((height, suit) => Math.max(height, next.f[suit]));
      state = next;
    }
  }

  console.log(JSON.stringify(report, null, 2));
  if (failures.length) {
    console.log("\nfailures (first 10):");
    for (const failure of failures.slice(0, 10)) console.log(" ", JSON.stringify(failure));
  }
  process.exitCode = report.falseGameOvers || report.pointlessRuns || report.unfinished ? 1 : 0;
}

main();
