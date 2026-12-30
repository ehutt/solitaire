// Nothing on the table may flash.
//
// The table is only ever seen in a settled state or in a deliberate animation.
// Each test here samples what is actually on screen, frame by frame, through a
// moment that used to show something else: opening the app, dealing, and the
// resizes iOS performs while the app is in the background.

import { test, expect } from "@playwright/test";

const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };

/** Record, on every frame, how many cards show the wrong side, how many show a
 *  face that should be hidden, and how many are away from the position they were
 *  laid out at. */
const SAMPLER = () => {
  window.frames_ = [];
  const sample = () => {
    requestAnimationFrame(sample);
    if (typeof cards === "undefined" || !cards.length || !G) return;
    let wrongSide = 0, exposed = 0, displaced = 0;
    for (const card of cards) {
      const el = els.get(card.id);
      const flip = new DOMMatrix(getComputedStyle(el.querySelector(".in")).transform);
      if (flip.m11 > 0 !== card.faceUp) wrongSide++;
      if (flip.m11 > 0 && !card.faceUp) exposed++;
      const at = new DOMMatrix(getComputedStyle(el).transform);
      if (Math.hypot(at.e - card.x, at.f - card.y) > 1) displaced++;
    }
    window.frames_.push({ wrongSide, exposed, displaced });
  };
  requestAnimationFrame(sample);
};

async function open(page, cardStyle) {
  await page.addInitScript(SAMPLER);
  await page.setViewportSize(PORTRAIT);
  await page.goto("/index.html");
  await page.evaluate((style) => {
    settings.cardStyle = style;
    saveJSON(KEY_SET, settings);
  }, cardStyle);
}

async function peak(page) {
  // A busy machine can paint only a few frames in the time a test allows.
  await page.waitForFunction(() => frames_.length > 3);
  return page.evaluate(() => ({
    count: frames_.length,
    wrongSide: Math.max(...frames_.map((f) => f.wrongSide)),
    exposed: Math.max(...frames_.map((f) => f.exposed)),
    displaced: Math.max(...frames_.map((f) => f.displaced)),
    last: frames_.at(-1)
  }));
}

for (const cardStyle of ["original", "crehore"]) {
  test(`reopening a saved game shows it already in place — ${cardStyle}`, async ({ page }) => {
    await open(page, cardStyle);
    await page.reload();
    await page.waitForTimeout(700);
    const seen = await peak(page);
    expect(seen.count).toBeGreaterThan(3);
    expect(seen.wrongSide).toBe(0);
    expect(seen.displaced).toBe(0);
  });

  test(`a new deal never shows a face-down card's face — ${cardStyle}`, async ({ page }) => {
    await open(page, cardStyle);
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      for (let i = 0; i < 6; i++) draw();
    });
    await page.waitForTimeout(500);
    await page.evaluate(() => { frames_.length = 0; newGame() });
    await page.waitForTimeout(1100);
    const seen = await peak(page);
    expect(seen.count).toBeGreaterThan(3);
    expect(seen.exposed).toBe(0);
    expect(seen.displaced, "the deal animation still plays").toBeGreaterThan(0);
    // The pile tops travel face down and turn over as they land.
    expect(seen.last).toEqual({ wrongSide: 0, exposed: 0, displaced: 0 });
  });

  test(`a resize and back leaves every card still — ${cardStyle}`, async ({ page }) => {
    await open(page, cardStyle);
    await page.waitForTimeout(1200);
    await page.evaluate(() => { frames_.length = 0 });
    await page.setViewportSize(LANDSCAPE);
    await page.waitForTimeout(100);
    await page.setViewportSize(PORTRAIT);
    await page.waitForTimeout(500);
    const seen = await peak(page);
    expect(seen.count).toBeGreaterThan(3);
    expect(seen.displaced).toBe(0);
  });
}

test("a new deal reuses the card elements and clears their hints", async ({ page }) => {
  await open(page, "crehore");
  await page.waitForTimeout(1000);
  const result = await page.evaluate(() => {
    const before = cards.map((card) => els.get(card.id));
    const byId = new Map(cards.map((card, i) => [card.id, before[i]]));
    hint();
    newGame();
    return {
      reused: cards.every((card) => els.get(card.id) === byId.get(card.id)),
      total: board.querySelectorAll(".card").length,
      slots: board.querySelectorAll(".ph").length,
      marked: board.querySelectorAll(".card.hint,.card.stock-hint,.move-source-hint,.ghost").length
    };
  });
  expect(result).toEqual({ reused: true, total: 52, slots: 13, marked: 0 });
});

test("card artwork is decoded with the card, and only the visible side is painted", async ({ page }) => {
  await open(page, "crehore");
  await page.reload();
  await page.waitForTimeout(700);
  const result = await page.evaluate(() => ({
    decoding: [...new Set([...document.querySelectorAll(".card-art")].map((img) => img.decoding))],
    backgrounds: [...new Set([...document.querySelectorAll(".face")].map((f) => getComputedStyle(f).backgroundImage))],
    wrong: cards.filter((card) => {
      const shown = (side) => getComputedStyle(els.get(card.id).querySelector(side)).visibility === "visible";
      return shown(".front") !== card.faceUp || shown(".back") === card.faceUp;
    }).length
  }));
  expect(result).toEqual({ decoding: ["sync"], backgrounds: ["none"], wrong: 0 });
});

test("the launch screen stays up until the table is finished", async ({ page }) => {
  await open(page, "crehore");
  await page.evaluate(() => { draw(); stopTimer(); elapsed = 0; saveGame() });
  await page.addInitScript(() => {
    // Hold artwork at the decode the app waits on. Delaying the requests instead
    // is unreliable: a browser may answer them from its own cache.
    const decode = HTMLImageElement.prototype.decode;
    const gate = new Promise((open) => { window.finishArtwork_ = open });
    HTMLImageElement.prototype.decode = function () { return gate.then(() => decode.call(this)) };
    window.hides_ = [];
    window.Capacitor = { Plugins: { SplashScreen: { hide: async () => {
      window.hides_.push({
        art: [...document.querySelectorAll("#board img")]
          .filter((img) => img.getClientRects().length)
          .every((img) => img.complete && img.naturalWidth > 0),
        fonts: document.fonts.status,
        clock: elapsed === 0,
        placed: board.clientWidth === G.bw && board.clientHeight === G.bh
      });
    } } } };
  });
  await page.reload();
  // Longer than every other wait in tableSettled(), so only artwork is left.
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => ({ hides: hides_.length, ticking: timerId !== null })))
    .toEqual({ hides: 0, ticking: false });
  await page.evaluate(() => finishArtwork_());
  await page.waitForFunction(() => hides_.length > 0);
  expect(await page.evaluate(() => hides_)).toEqual([{ art: true, fonts: "loaded", clock: true, placed: true }]);
  await page.waitForFunction(() => timerId !== null);
});

test("a first deal plays as the launch screen lifts", async ({ page }) => {
  await page.addInitScript(() => {
    window.Capacitor = { Plugins: { SplashScreen: { hide: async () => {
      const [x, y] = G.slotPos.stock;
      window.atStock_ = cards.filter((card) => card.x === x && card.y === y).length;
    } } } };
  });
  await page.setViewportSize(PORTRAIT);
  await page.goto("/index.html");
  await page.waitForFunction(() => window.atStock_ !== undefined);
  expect(await page.evaluate(() => atStock_), "no card has been dealt yet").toBe(52);
  await page.waitForTimeout(1100);
  expect(await page.evaluate(() => {
    const [x, y] = G.slotPos.stock;
    return cards.filter((card) => card.x === x && card.y === y).length;
  })).toBe(24);
});
