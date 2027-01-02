/* global module */
// Chooses what Hint recommends.
//
// A move is only worth recommending if it leads somewhere: uncovering a
// face-down card, or putting a card on a foundation that has not been there
// before. No game is won without one of the two, so a table from which neither
// can be reached is lost, and everything else is a means to them. The engine
// searches for the shortest way to each and recommends its first move.
(function installHintEngine(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SolitaireHints = api;
})(typeof globalThis === "object" ? globalThis : this, function createHintEngine() {
  "use strict";

  const TABLE_NODES = 20000;
  // Spent in full only when nothing helps and the game may be over: a pause of a
  // second or so, in about one game in two hundred, to be sure of saying so.
  const FULL_NODES = 600000;
  // Taking a card off a foundation gives ground, so longer ways round are
  // preferred to it, up to this many moves.
  const PULL_COST = 3;
  // How many moves ahead an additional hint may look. The best one may take
  // more, but a list padded with distant payoffs reads as aimless shuffling.
  const MAX_EXTRA_STEPS = 3;

  const suitOf = (id) => Math.floor(id / 13);
  const rankOf = (id) => (id % 13) + 1;
  const isRed = (suit) => suit === 1 || suit === 2;
  const last = (items) => items[items.length - 1];

  // A search state. Columns are {hidden, up}: face-down cards stay opaque, so
  // a hint never gives away what they are. `talon` is the whole stock cycle in
  // draw order, and its first `pos` cards are the waste.
  function createState({ stock, waste, foundations, tableau }) {
    return {
      cols: tableau.map(({ hidden, up }) => ({ hidden, up: up.slice() })),
      f: foundations.slice(),
      talon: waste.concat(stock.slice().reverse()),
      pos: waste.length,
      pending: null,
    };
  }

  // Every talon card that can come to the top of the waste, as [index, draws].
  function reachable({ talon, pos }, drawCount) {
    const out = [],
      seen = new Set();
    const add = (height, draws) => {
      if (height > 0 && !seen.has(height)) {
        seen.add(height);
        out.push([height - 1, draws]);
      }
    };
    let draws = 0;
    add(pos, draws);
    for (let height = pos; height < talon.length;)
      add((height = Math.min(talon.length, height + drawCount)), ++draws);
    draws++; // turning the waste over
    for (let height = 0; height < talon.length;)
      add((height = Math.min(talon.length, height + drawCount)), ++draws);
    return out;
  }

  function accepts(col, id) {
    if (!col.up.length) return !col.hidden && rankOf(id) === 13;
    const top = last(col.up);
    return isRed(suitOf(top)) !== isRed(suitOf(id)) && rankOf(top) === rankOf(id) + 1;
  }

  function movesFrom(state, { drawCount, useStock, usePulls }) {
    const { cols, f } = state,
      out = [];
    const empty = cols.findIndex((col) => !col.up.length && !col.hidden);
    // A card brought from the stock as a stepping stone has to be stepped on
    // next. Bringing it in earlier gains nothing when drawing one at a time, and
    // trying every order swamps the search.
    const { pending } = state;
    const homes = (id) =>
      cols.flatMap((col, d) =>
        // Empty columns are all alike.
        (pending === null || d === pending) && accepts(col, id) && (col.up.length || d === empty)
          ? [d]
          : []
      );
    const fits = (id) => rankOf(id) === f[suitOf(id)] + 1;
    const playable = (id) => pending === null && fits(id);

    cols.forEach(({ hidden, up }, from) => {
      if (!up.length) return;
      const top = last(up);
      if (playable(top))
        out.push({
          from: "t" + from,
          at: up.length - 1,
          src: [top],
          dst: "f" + suitOf(top),
          cost: 1,
        });
      up.forEach((id, at) => {
        // Splitting a run only helps to play the card beneath: anything else
        // that could go there could go where the split-off part is going.
        if (at > 0 && !fits(up[at - 1])) return;
        for (const d of homes(id)) {
          // Sliding a whole column into an empty one only relocates it.
          if (at === 0 && !hidden && !cols[d].up.length) continue;
          out.push({ from: "t" + from, at, src: up.slice(at), dst: "t" + d, cost: 1 });
        }
      });
    });
    const stock = useStock ? reachable(state, drawCount) : state.pos ? [[state.pos - 1, 0]] : [];
    for (const [at, draws] of stock) {
      const id = state.talon[at];
      const play = (dst) => out.push({ from: "w", at, src: [id], dst, draws, cost: 1 + draws });
      if (playable(id)) play("f" + suitOf(id));
      for (const d of homes(id)) play("t" + d);
    }
    if (usePulls)
      f.forEach((height, suit) => {
        if (height < 2) return; // nothing ever needs an ace
        const id = suit * 13 + height - 1;
        for (const d of homes(id))
          out.push({ from: "f" + suit, src: [id], dst: "t" + d, cost: 1 + PULL_COST });
      });
    return out;
  }

  function applyMove(state, move, { drawCount }) {
    const cols = state.cols.slice(),
      f = state.f.slice();
    let { talon, pos } = state;
    const from = Number(move.from[1]),
      to = Number(move.dst[1]);
    if (move.from[0] === "t")
      cols[from] = { hidden: cols[from].hidden, up: cols[from].up.slice(0, move.at) };
    else if (move.from[0] === "f") f[from]--;
    else {
      talon = talon.filter((_, i) => i !== move.at);
      pos = move.at;
    }
    if (move.dst[0] === "f") f[to]++;
    else cols[to] = { hidden: cols[to].hidden, up: cols[to].up.concat(move.src) };
    // Drawing three, taking a card also changes which others can be reached, so
    // that can be worth doing for its own sake.
    const stone = move.from === "w" && move.dst[0] === "t" && drawCount === 1;
    return { cols, f, talon, pos, pending: stone ? to : null };
  }

  // Two tables that differ only in the order of their fully exposed columns
  // are the same problem. So, when drawing one at a time, is the same stock
  // turned to a different card, since every card in it can still be reached.
  function keyOf(state, { drawCount, useStock }) {
    const text = (ids) => String.fromCharCode(...ids.map((id) => id + 48));
    const open = [];
    let key = "";
    for (const { hidden, up } of state.cols) {
      if (hidden) key += text(up) + "|";
      else open.push(text(up));
    }
    if (state.pending !== null) key += "!" + text(state.cols[state.pending].up);
    key += "#" + open.sort().join("|") + "#" + text(state.talon);
    return useStock && drawCount === 1 ? key : key + "#" + state.pos;
  }

  // What a move achieves in itself: "r3" uncovers a card in column 3, "f2" is a
  // new card on foundation 2. `scored` is how high each foundation has ever
  // been, so replacing a card that came down from one does not count.
  function goalOf(state, move, next, scored) {
    if (move.dst[0] === "f") {
      const suit = Number(move.dst[1]);
      if (next.f[suit] > scored[suit] || next.f.every((height) => height === 13)) return move.dst;
    }
    if (move.from[0] === "t" && move.at === 0 && state.cols[Number(move.from[1])].hidden)
      return "r" + move.from[1];
    return null;
  }

  // The cheapest way to each goal, as {goal, cost, steps, also}, by uniform-cost
  // search. With `firstOnly`, stop once the nearest is certain.
  function findPlans(start, options) {
    const { scored, maxNodes, firstOnly } = options;
    // `firsts` holds every first move that reaches a state at the same cost.
    const root = { state: start, step: null, cost: 0, firsts: new Map() };
    const buckets = [[root]];
    const cheapest = new Map([[keyOf(start, options), root]]);
    const goals = new Map();
    let nodes = 0;
    let limit = Infinity;
    let truncated = false;
    search: for (let cost = 0; cost < buckets.length && cost <= limit; cost++) {
      for (const node of buckets[cost] || []) {
        if (node.cost < cost) continue; // reached more cheaply since
        for (const move of movesFrom(node.state, options)) {
          if (++nodes > maxNodes) {
            truncated = true;
            break search;
          }
          const next = applyMove(node.state, move, options);
          const total = cost + move.cost;
          const goal = goalOf(node.state, move, next, scored);
          const firsts = node.step ? node.firsts : new Map([[move.src[0] + move.dst, move]]);
          const places = goal ? goals : cheapest;
          const key = goal || keyOf(next, options);
          const known = places.get(key);
          if (known && known.cost < total) continue;
          if (known && known.cost === total) {
            firsts.forEach((first, id) => known.firsts.set(id, first));
            continue;
          }
          if (known) known.cost = total; // retires the dearer route
          const step = { move, previous: node.step };
          const found = { goal, state: next, step, cost: total, firsts: new Map(firsts) };
          places.set(key, found);
          if (!goal) (buckets[total] ||= []).push(found);
          else if (firstOnly) limit = Math.min(limit, total);
        }
      }
    }
    const plans = [...goals.values()]
      .sort((a, b) => a.cost - b.cost)
      .map(({ goal, cost, step, firsts }) => {
        const steps = [];
        for (let s = step; s; s = s.previous) steps.unshift(s.move);
        // Another home for the same card, when it serves just as well.
        const [{ src, dst }] = steps;
        const also = [...firsts.values()].filter((m) => m.src[0] === src[0] && m.dst !== dst);
        return { goal, cost, steps, also };
      });
    return { plans, truncated };
  }

  // Autoplay's test: no card the tableau could still need is waiting on this one.
  function isSafe(f, id) {
    return (
      rankOf(id) <= 2 ||
      f.every((height, suit) => isRed(suit) === isRed(suitOf(id)) || height >= rankOf(id) - 1)
    );
  }

  /**
   * What to recommend, as {moves: [{src: [ids], dst}], draw}.
   *
   * `moves` is best first and empty when none helps. `draw` says to turn the
   * stock instead. Neither means that the game cannot be won from here.
   *
   * table: {stock, waste, foundations: heights, tableau: [{hidden, up}]}, with
   * cards as ids and the top card last. options: {drawCount, scored,
   * fullNodes: how long to search before giving up}.
   */
  function advise(table, options = {}) {
    const { drawCount = 1, scored = table.foundations, fullNodes = FULL_NODES } = options;
    const start = createState(table);
    const plan = (extra) =>
      findPlans(start, { drawCount, scored, maxNodes: TABLE_NODES, ...extra });
    const toHint = ({ src, dst }) => ({ src: src.slice(), dst });

    // 1. Progress from the cards on the table, leaving the foundations alone.
    const rules = { drawCount, scored };
    const direct = movesFrom(start, rules).flatMap((move) => {
      const goal = goalOf(start, move, applyMove(start, move, rules), scored);
      return goal ? [{ goal, cost: 1, steps: [move], also: [] }] : [];
    });
    const plans = direct.concat(plan().plans.filter(({ steps }) => steps.length > 1));
    if (plans.length) {
      // Safe foundation plays first, then uncovering cards, soonest first and
      // the deepest column on a tie. The other foundation plays come last:
      // going up too early is the classic way to lose a winnable deal.
      const safe = (p) =>
        p.goal[0] === "f" && p.steps.length === 1 && isSafe(start.f, p.steps[0].src[0]);
      const group = (p) => (safe(p) ? 0 : p.goal[0] === "r" ? 1 : 2);
      const depth = (p) => (p.goal[0] === "r" ? start.cols[Number(p.goal[1])].hidden : 0);
      plans.sort((a, b) => group(a) - group(b) || a.cost - b.cost || depth(b) - depth(a));
      // A safe card belongs on its foundation, so no other home is offered.
      const settled = new Set(plans.filter(safe).map((p) => p.steps[0].src[0]));
      const moves = [],
        listed = new Set();
      plans.forEach((p, i) => {
        if (i > 0 && p.steps.length > MAX_EXTRA_STEPS) return;
        for (const move of [p.steps[0], ...p.also]) {
          const key = move.src[0] + move.dst;
          if (listed.has(key) || (move.dst[0] === "t" && settled.has(move.src[0]))) continue;
          listed.add(key);
          moves.push(toHint(move));
        }
      });
      return { moves, draw: false };
    }

    // 2. A card taken back from a foundation, if that uncovers one right here.
    // 3. The stock. 4. Both together, which also settles whether the game is lost.
    let best = plan({ usePulls: true }).plans.find(({ goal }) => goal[0] === "r");
    best ||= plan({ useStock: true, firstOnly: true }).plans[0];
    if (!best) {
      const all = plan({ useStock: true, usePulls: true, firstOnly: true, maxNodes: fullNodes });
      // Cut short, the search has not shown that the game is over, so never say so.
      if (!all.plans.length) return { moves: [], draw: all.truncated && start.talon.length > 0 };
      [best] = all.plans;
    }
    // Turn up the stock card a plan needs before preparing a place for it, so
    // that the reason for the next move is in plain sight.
    const draw = best.steps.find(({ from }) => from === "w")?.draws > 0;
    return draw ? { moves: [], draw } : { moves: [best.steps[0], ...best.also].map(toHint), draw };
  }

  return Object.freeze({ advise });
});
