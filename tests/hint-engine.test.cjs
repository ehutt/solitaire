const assert = require("node:assert/strict");
const test = require("node:test");
const { advise } = require("../www/hint-engine.js");

const SUITS = "SHDC";          // spades, hearts, diamonds, clubs: the app's order
const RANKS = "A23456789TJQK";
const id = (name) => SUITS.indexOf(name[1]) * 13 + RANKS.indexOf(name[0]);
const name = (card) => RANKS[card % 13] + SUITS[Math.floor(card / 13)];
const ids = (text) => text.split(" ").filter(Boolean).map(id);

/** Columns are written "2|7H 6S": two face-down cards, then the exposed run. */
function table({ stock = "", waste = "", foundations = [0, 0, 0, 0], columns = [] }) {
  return {
    stock: ids(stock), waste: ids(waste), foundations,
    tableau: Array.from({ length: 7 }, (_, c) => {
      const [hidden, up] = (columns[c] || "0|").split("|");
      return { hidden: Number(hidden), up: ids(up) };
    }),
  };
}
function hints(spec, options) {
  const { moves, draw } = advise(table(spec), options);
  return draw ? "draw" : moves.map(({ src, dst }) => `${src.map(name).join(" ")} > ${dst}`);
}

test("lists every worthwhile move once: safe plays, then reveals, then risky plays", () => {
  assert.deepEqual(hints({
    waste: "4D", foundations: [0, 0, 3, 0],
    columns: ["1|7H", "0|8S", "0|8C", "3|KS", "", "", "0|AC"],
  }), ["AC > f3", "KS > t4", "7H > t1", "7H > t2", "4D > f2"]);
});

test("a card that is safe on its foundation is offered no other home", () => {
  assert.deepEqual(hints({
    foundations: [1, 0, 0, 0], columns: ["1|2S", "0|3H"],
  }), ["2S > f0"]);
});

test("moves that only rearrange the table are not hints", () => {
  // The 8H could change nines all day, and nothing would come of it.
  assert.deepEqual(hints({ columns: ["0|9S 8H 7S", "0|9C"] }), []);
  // Nor is a waste card worth placing when that frees nothing.
  assert.deepEqual(hints({ waste: "5D", foundations: [4, 5, 3, 0], columns: ["0|7H 6S"] }), []);
});

test("a move that pays off a step later is a hint", () => {
  // Clearing the first column makes room for the king.
  assert.deepEqual(hints({ columns: ["0|9S", "0|TD", "2|KH", "3|2S", "3|2H", "3|2D", "3|2C"] }), ["9S > t1"]);
  // Splitting the run lets the 9H go up.
  assert.deepEqual(hints({ foundations: [0, 8, 0, 0], columns: ["0|TS 9H 8S", "0|9D"] }), ["8S > t1"]);
});

test("a card with two equally good homes is offered both", () => {
  const columns = ["1|5D", "0|7H", "0|7D"];
  assert.deepEqual(hints({ waste: "6S", columns }), ["6S > t1", "6S > t2"]);
  assert.deepEqual(hints({ foundations: [6, 5, 3, 0], columns }), ["6S > t1", "6S > t2"]);
});

test("a search cut short never says the game is over", () => {
  const spec = { stock: "2C 9H 4S", columns: ["1|5D", "0|7H", "0|8H"] };
  assert.deepEqual(hints(spec), [], "nothing helps here");
  assert.equal(hints(spec, { fullNodes: 0 }), "draw");
});

test("a card kept out of the way by its own suit can still be fetched", () => {
  // Both spades come down in turn, and the 4D on the lower one frees a card.
  assert.deepEqual(hints({
    foundations: [6, 3, 2, 0], columns: ["1|4D", "0|7H", "0|6H"],
  }), ["6S > t1"]);
});

test("a foundation card comes down when that uncovers a card", () => {
  const rescue = { foundations: [6, 5, 3, 0], columns: ["1|5D", "0|7H"] };
  assert.deepEqual(hints(rescue), ["6S > t1"]);

  const after = { foundations: [5, 5, 3, 0], columns: ["1|5D", "0|7H 6S"] };
  assert.deepEqual(hints(after, { scored: rescue.foundations }), ["5D > t1"]);
});

test("a foundation card stays put when nothing comes of moving it", () => {
  // It would give the 5D a home, from the waste or the stock, and no more.
  const pointless = { foundations: [6, 5, 3, 0], columns: ["0|7H"] };
  assert.deepEqual(hints({ ...pointless, waste: "5D" }), []);
  assert.deepEqual(hints({ ...pointless, stock: "5D" }), []);
});

test("a foundation card stays put while anything else on the table helps", () => {
  assert.deepEqual(hints({
    foundations: [6, 5, 3, 0], columns: ["1|5D", "0|7H", "1|9H", "0|TS"],
  }), ["9H > t3"]);
});

test("putting back a card that came down is no progress, unless it wins", () => {
  const back = { foundations: [5, 5, 3, 0], columns: ["", "0|7H 6S"] };
  assert.deepEqual(hints(back), ["6S > f0"]);
  assert.deepEqual(hints(back, { scored: [6, 5, 3, 0] }), []);
  assert.deepEqual(
    hints({ foundations: [13, 13, 12, 13], columns: ["0|KD"] }, { scored: [13, 13, 13, 13] }),
    ["KD > f2"],
  );
});

test("the stock is a hint only when a card in it leads somewhere", () => {
  const columns = ["1|5D", "0|7H"];
  assert.equal(hints({ stock: "6S 2C", columns }), "draw");
  assert.equal(hints({ waste: "6S 2C", columns }), "draw", "after turning the waste over");
  assert.deepEqual(hints({ waste: "2C 6S", columns }), ["6S > t1"], "its turn has come");
  assert.deepEqual(hints({ stock: "6D 2C", columns }), [], "the 6D fits nowhere");
});

test("a stock card is turned up before a place is made for it", () => {
  // The 6S comes down for the 5D, which takes the 4C and uncovers a card.
  const spec = { foundations: [6, 3, 3, 0], columns: ["1|4C", "0|7H"] };
  assert.equal(hints({ ...spec, stock: "5D 2C" }), "draw");
  assert.deepEqual(hints({ ...spec, waste: "2C 5D" }), ["6S > t1"]);
});

test("drawing three counts only the cards that reach the top", () => {
  const columns = ["1|5D", "0|7H"];
  const spec = (stock) => ({ stock, columns });
  // Drawn from the right, in threes: the third card, the sixth, and the last.
  assert.equal(hints(spec("2C 3C 6S 9C JC TC"), { drawCount: 3 }).length, 0);
  assert.equal(hints(spec("2C 3C 6S 9C JC TC"), { drawCount: 1 }), "draw");
  assert.equal(hints(spec("2C 3C TC 6S JC 9C"), { drawCount: 3 }), "draw");
  assert.equal(hints(spec("6S 3C TC 2C JC 9C"), { drawCount: 3 }), "draw");
});

test("asking leaves the table as it was", () => {
  const spec = table({ stock: "6S 2C", foundations: [0, 5, 3, 0], columns: ["1|5D", "0|7H"] });
  const before = JSON.stringify(spec);
  advise(spec, { drawCount: 3 });
  assert.equal(JSON.stringify(spec), before);
});
