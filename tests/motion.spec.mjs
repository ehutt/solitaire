// How cards move: the deal, travel across the table, refused taps, hints, and
// skipping ahead after a win.

import { test, expect } from "@playwright/test";

async function boot(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/index.html");
  await page.waitForFunction(() => document.body.dataset.cardStyle);
  await page.waitForTimeout(1300);
}

/** Put a small, known table in play. Cards are [rank, suit, faceUp = true]. */
async function setTable(page, tableau) {
  await page.evaluate((columns) => {
    const take = (rank, suit, faceUp = true) => {
      const card = cards.find((c) => c.rank === rank && c.suit === suit);
      card.faceUp = faceUp;
      return card;
    };
    P.f = [[], [], [], []]; P.waste = [];
    P.t = Array.from({ length: 7 }, (_, c) => (columns[c] || []).map((args) => take(...args)));
    const used = new Set(P.t.flat());
    P.stock = cards.filter((c) => !used.has(c));
    for (const c of P.stock) c.faceUp = false;
    settings.autoComplete = false;
    started = true; moves = 5; undoStack = [];
    withoutMotion(layout); updateButtons();
  }, tableau);
}

/** Win the game, then run `after` in the page before anything else can happen. */
async function finishGame(page, after) {
  await page.evaluate((source) => {
    for (const c of cards) c.faceUp = true;
    P.stock = []; P.waste = []; P.t = P.t.map(() => []);
    P.f = [0, 1, 2, 3].map((suit) =>
      cards.filter((c) => c.suit === suit).sort((a, b) => a.rank - b.rank));
    started = true; moves = 90;
    layout(); checkWin();
    new Function(`(${source})()`)();
  }, String(after));
}

test("each pile's top card turns over as the deal reaches it", async ({ page }) => {
  await boot(page);
  const seen = await page.evaluate(async () => {
    newGame();
    const tops = P.t.map((pile) => els.get(pile.at(-1).id));
    const start = performance.now(), turned = tops.map(() => null);
    while (turned.includes(null) && performance.now() - start < 3000) {
      await new Promise(requestAnimationFrame);
      tops.forEach((el, i) => {
        if (turned[i] === null && !el.classList.contains("down")) turned[i] = performance.now() - start;
      });
    }
    return turned;
  });
  expect(seen).not.toContain(null);
  expect(seen[0]).toBeGreaterThan(50);
  expect([...seen].sort((a, b) => a - b)).toEqual(seen);

  await page.waitForTimeout(700);
  const settled = await page.evaluate(() => ({
    dealing: board.classList.contains("dealing"),
    waiting: awaitingFlip.size,
    delays: cards.filter((c) => els.get(c.id).style.transitionDelay).length,
  }));
  expect(settled).toEqual({ dealing: false, waiting: 0, delays: 0 });
});

test("a second deal during the first still turns every pile over", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { newGame(); setTimeout(() => newGame(), 250) });
  await page.waitForTimeout(1700);
  expect(await page.evaluate(() => cards.filter((c) =>
    els.get(c.id).classList.contains("down") === c.faceUp).length)).toBe(0);
});

test("a moving card passes over the piles between", async ({ page }) => {
  await boot(page);
  // The 9♥ crosses five longer piles, whose cards all rest above it.
  const long = (suit) => [[13, suit], [12, suit], [11, suit]];
  await setTable(page, [[[9, 1]], long(0), long(1), long(2), long(3), [[2, 0], [4, 0]], [[3, 3, false], [10, 0]]]);
  const z = await page.evaluate(async () => {
    const card = P.t[0][0], el = els.get(card.id);
    // Read the animated value in the same task, so a slow machine cannot sample
    // after the card has already landed.
    smartMove(card);
    const moving = +getComputedStyle(el).zIndex;
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
    return { moving, resting: +getComputedStyle(el).zIndex, column: P.t[6].includes(card) };
  });
  expect(z.column).toBe(true);
  expect(z.moving).toBeGreaterThan(200);
  expect(z.resting).toBeLessThan(100);
});

test("cards sent up during auto-finish stay below an open sheet", async ({ page }) => {
  await boot(page);
  const highest = await page.evaluate(async () => {
    settings.cardStyle = "original"; applyCardStyleTheme("original");
    for (const c of cards) c.faceUp = true;
    P.stock = []; P.waste = []; P.f = [[], [], [], []];
    P.t = [0, 1, 2, 3].map((suit) =>
      cards.filter((c) => c.suit === suit).sort((a, b) => b.rank - a.rank)).concat([[], [], []]);
    settings.autoComplete = true; started = true; moves = 9;
    withoutMotion(layout); autoFinish();
    let top = 0;
    while (!won) {
      await new Promise(requestAnimationFrame);
      for (const el of els.values()) top = Math.max(top, +getComputedStyle(el).zIndex);
    }
    return top;
  });
  expect(highest).toBeGreaterThan(200);
  expect(highest).toBeLessThan(500);   // the cascade canvas; sheets start at 600
});

test("a hint during the deal previews the card's face, without an old shake", async ({ page }) => {
  await boot(page);
  const ghost = await page.evaluate(() => {
    newGame();
    const card = P.t[6].at(-1);
    els.get(card.id).classList.add("shake");
    ghostMove({ src: [card], dst: "f0" });
    return board.querySelector(".ghost").className;
  });
  expect(ghost).not.toMatch(/down|shake/);
});

test("a run that cannot move shakes together", async ({ page }) => {
  await boot(page);
  await setTable(page, [[[2, 3, false], [9, 1], [8, 0], [7, 1]], [[4, 0]]]);
  expect(await page.evaluate(() => {
    smartMove(P.t[0][1]);
    return cards.filter((c) => els.get(c.id).classList.contains("shake")).map((c) => c.rank).sort();
  })).toEqual([7, 8, 9]);
});

test("a hint preview is gone within a second and a half", async ({ page }) => {
  await boot(page);
  await setTable(page, [[[13, 3, false], [7, 1]], [[8, 0]]]);
  await page.click("#btnHint");
  await expect(page.locator(".card.ghost")).toHaveCount(1);
  await page.waitForTimeout(1500);
  await expect(page.locator(".card.ghost")).toHaveCount(0);
});

test("a tap skips the rest of the cascade without pressing the dialog", async ({ page }) => {
  await boot(page);
  const overlay = page.locator("#overlay");
  await finishGame(page, () => {
    // A tap in the same moment is still part of the ones that won the game.
    board.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    window.shownAtOnce_ = document.getElementById("overlay").classList.contains("show");
    // Hold the dialog's own timer, and let the guard lapse, so that only a tap
    // can open it however slowly this machine paints the cascade.
    clearTimeout(winDialogTimer);
    winDialogQueuedAt -= 1000;
  });
  expect(await page.evaluate(() => shownAtOnce_)).toBe(false);

  // Tap exactly where New deal is about to appear.
  const at = await page.evaluate(() => {
    overlay.classList.add("show");
    const box = document.getElementById("btnAgain").getBoundingClientRect();
    overlay.classList.remove("show");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await page.mouse.click(at.x, at.y);
  await expect(overlay).toHaveClass(/show/);
  expect(await page.evaluate(() => won)).toBe(true);

  // Once that tap is over the dialog works as usual, and does not come back.
  await page.waitForTimeout(400);
  await page.click("#btnAgain");
  expect(await page.evaluate(() => won)).toBe(false);
  await page.waitForTimeout(3000);
  await expect(overlay).not.toHaveClass(/show/);
});
