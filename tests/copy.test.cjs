const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");

const Copy = require("../www/copy.js");

test("every declarative copy key exists in the catalog", () => {
  const html = fs.readFileSync(new URL("../www/index.html", `file://${__filename}`), "utf8");
  const keys = [...html.matchAll(/data-copy(?:-prefix|-html)?="([^"]+)"/g)].map(
    (match) => match[1]
  );

  for (const key of keys) assert.ok(Object.hasOwn(Copy.text, key), `missing copy key: ${key}`);
});

test("editable interface copy lives in one catalog", () => {
  assert.equal(Copy.text.brandTitle, "Better Solitaire");
  assert.equal(Copy.text.settingsTitle, "Game Settings");
  assert.match(Copy.text.settingsNote, /^Better Solitaire\. No ads, ever\./);
});

test("dynamic deal, stuck, and win copy is generated from the catalog", () => {
  assert.deepEqual(Copy.dealMixText(0), {
    label: "Random",
    summary: "Every deal is shuffled randomly",
  });
  assert.equal(Copy.stuckTitle(true), "No useful moves left");
  assert.equal(Copy.winTitle({ dailyMilestone: 10, firstWinToday: false }), "10th win of the day!");
});

test("win progress and next-deal messages are generated from the catalog", () => {
  assert.equal(Copy.winCount(100), "100 wins");
  assert.equal(Copy.freezeProtection(1), "1 freeze protected your streak.");
  assert.equal(Copy.freezeProtection(2), "2 freezes protected your streak.");
  assert.equal(Copy.freezeProgress(1, 1), "1 freeze • next in 1 win.");
  assert.equal(Copy.freezeProgress(2, 4), "2 freezes • next in 4 wins.");
  assert.equal(Copy.freezeCap(), "3 freezes.");
  assert.equal(Copy.nextDealToast("75% winnable"), "Next deal: 75% winnable.");
});

test("copy hydration supports text, prefix, and trusted line-break content", () => {
  const writes = [];
  const element = (key, mode) => ({
    dataset: { [mode]: key },
    firstChild: { id: "child" },
    prepend(value) {
      writes.push([mode, value]);
    },
    set textContent(value) {
      writes.push([mode, value]);
    },
    set innerHTML(value) {
      writes.push([mode, value]);
    },
  });
  const textElement = element("brandTitle", "copy");
  const prefixElement = element("cardStyle", "copyPrefix");
  const htmlElement = element("settingsNote", "copyHtml");
  const document = {
    querySelectorAll(selector) {
      return {
        "[data-copy]": [textElement],
        "[data-copy-prefix]": [prefixElement],
        "[data-copy-html]": [htmlElement],
      }[selector];
    },
  };

  Copy.apply(document);
  assert.deepEqual(writes, [
    ["copy", "Better Solitaire"],
    ["copyPrefix", "Card style"],
    ["copyHtml", Copy.text.settingsNote],
  ]);
});

test("win phrases never repeat until every phrase has been shown", () => {
  // Worst cases for a random source: always the first choice, always the last.
  for (const random of [() => 0, () => 0.999999, Math.random]) {
    const total = Copy.winPhrases.length;
    let seen = [];
    const shown = [];
    for (let win = 0; win < total * 5; win++) {
      const next = Copy.nextWinPhrase(seen, random);
      shown.push(next.phrase);
      seen = next.seen;
    }
    assert.equal(new Set(shown.slice(0, total)).size, total);
    shown.forEach((phrase, i) => assert.notEqual(phrase, shown[i - 1]));
  }
});

test("win phrase history tolerates phrases that are no longer in the catalog", () => {
  const allButOne = Copy.winPhrases.slice(1);
  const next = Copy.nextWinPhrase(["A retired phrase.", ...allButOne], () => 0);
  assert.equal(next.phrase, Copy.winPhrases[0]);
  assert.ok(!next.seen.includes("A retired phrase."));
});
