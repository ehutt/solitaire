// Landing on a foundation, a finished suit, and the two celebrated wins.

import { test, expect } from "@playwright/test";

const SIZES = {
  portrait: { width: 390, height: 844 },
  landscape: { width: 844, height: 390 },
  tablet: { width: 820, height: 1180 },
};

async function boot(page, size = SIZES.portrait) {
  await page.setViewportSize(size);
  await page.goto("/index.html");
  await page.waitForFunction(() => document.body.dataset.cardStyle);
  await page.waitForTimeout(1300);
}

/** Every suit is up to its queen, and the four kings wait in the columns. */
async function kingsLeft(page) {
  await page.evaluate(() => {
    for (const c of cards) c.faceUp = true;
    const at = (suit, rank) => cards.find((c) => c.suit === suit && c.rank === rank);
    P.stock = []; P.waste = [];
    P.f = [0, 1, 2, 3].map((s) => Array.from({ length: 12 }, (_, i) => at(s, i + 1)));
    P.t = [0, 1, 2, 3].map((s) => [at(s, 13)]).concat([[], [], []]);
    settings.autoComplete = false; started = true; moves = 90; undoStack = [];
    withoutMotion(layout); updateButtons();
  });
}

const PLAIN = {
  usedFreeze: 0, earned: false, bestT: false, bestM: false, record: "",
  firstWinToday: false, dailyMilestone: 0, lifetimeMilestone: 0,
};
const show = (page, result) => page.evaluate((r) => { elapsed = 131; moves = 94; showWin(r) }, { ...PLAIN, ...result });
const panel = (page) => page.evaluate(() => ({
  title: $("winTitle").textContent, sub: $("winSub").textContent, record: $("winRecord").textContent,
  recordShown: getComputedStyle($("winRecord")).display !== "none",
  badges: [...document.querySelectorAll(".badge")].map((b) => b.textContent),
  stats: [...document.querySelectorAll(".stat")].filter((s) => getComputedStyle(s).display !== "none").length,
  fan: $("winFan").childElementCount,
}));

test("a card lands askew on its foundation, then lies straight", async ({ page }) => {
  await boot(page);
  await kingsLeft(page);
  const seen = await page.evaluate(async () => {
    const king = P.t[0][0], inner = els.get(king.id).querySelector(".in");
    smartMove(king);
    const nudge = nudges.get(inner);
    nudge.pause(); nudge.currentTime = 320;
    const askew = getComputedStyle(inner).transform;
    nudge.play(); await nudge.finished;
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    return { askew, rest: inner.getAnimations().filter((a) => a === nudge).length, left: nudges.size };
  });
  const [, sin] = seen.askew.match(/matrix\(([^)]+)\)/)[1].split(",").map(Number);
  expect(Math.abs(sin)).toBeGreaterThan(0.03);
  expect(seen).toMatchObject({ rest: 0, left: 0 });
});

for (const [where, place] of [["the stock", 51], ["the top of a pile", 27]]) {
  test(`a new deal hides the face of a card that was still landing — ${where}`, async ({ page }) => {
    await boot(page);
    await kingsLeft(page);
    expect(await page.evaluate((spot) => {
      smartMove(P.t[0][0]);
      const [nudge] = nudges.values();
      const order = cards.map((c) => c.id).filter((id) => id !== 12);
      order.splice(spot, 0, 12);
      newGame(order);
      return { down: els.get(12).classList.contains("down"), nudge: nudge.playState };
    }, place)).toEqual({ down: true, nudge: "idle" });
  });
}

test("turning the phone keeps the fan on the panel and the confetti in shape", async ({ page }) => {
  await boot(page);
  await show(page, { firstWinToday: true });
  await page.setViewportSize(SIZES.landscape);
  await page.waitForFunction(() => {
    const fan = $("winFan"), panel = $("winPanel");
    return Math.abs(fan.offsetLeft + fan.offsetWidth / 2 - panel.offsetLeft - panel.offsetWidth / 2) < 2;
  });
  await page.evaluate(() => closeOverlayDialog(false));
  await show(page, { record: "time", bestT: true });
  await page.waitForFunction(() => confetti.length > 0);
  await page.setViewportSize(SIZES.portrait);
  await page.waitForFunction(() => {
    const canvas = $("confetti");
    return Math.abs(canvas.width / canvas.height - innerWidth / innerHeight) < 0.01;
  });
});

test("finishing a suit throws confetti in that suit, once it is really finished", async ({ page }) => {
  await boot(page);
  await kingsLeft(page);
  const thrown = await page.evaluate(async () => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    smartMove(P.t[1][0]);
    while (!confetti.length) await wait(20);
    const glyphs = [...new Set(confetti.map((p) => p.glyph[0]))];
    clearConfetti();
    smartMove(P.t[2][0]); undo();
    await wait(400);
    return { glyphs, afterUndo: confetti.length };
  });
  expect(thrown).toEqual({ glyphs: ["♥"], afterUndo: 0 });
});

test("the winning cascade measures cards square, even while one lands askew", async ({ page }) => {
  await boot(page);
  const seen = await page.evaluate(() => {
    settings.cardStyle = "original"; applyCardStyleTheme("original");
    const king = cards.find((c) => c.suit === 0 && c.rank === 13);
    for (const c of cards) c.faceUp = true;
    P.stock = []; P.waste = []; P.t = P.t.map(() => []);
    P.f = [0, 1, 2, 3].map((s) => cards.filter((c) => c.suit === s).sort((a, b) => a.rank - b.rank));
    withoutMotion(layout);
    // Classic faces are drawn from where their parts lie on screen.
    const lies = () => {
      const r = els.get(king.id).querySelector(".front").getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10);
    };
    const square = lies();
    landOnFoundation(king);
    const [nudge] = nudges.values(); nudge.pause(); nudge.currentTime = 320;
    const askew = lies(), raster = cascadeFaceRaster;
    let measured;
    cascadeFaceRaster = (card, ...rest) => {
      if (card === king) measured = lies();
      return raster(card, ...rest);
    };
    cascade(); stopCascadeLoop();
    cascadeFaceRaster = raster;
    return { square, askew, measured, after: lies(), at: nudge.currentTime };
  });
  expect(seen.askew).not.toEqual(seen.square);
  expect(seen.measured).toEqual(seen.square);
  expect(seen).toMatchObject({ after: seen.askew, at: 320 });   // and the landing carries on
});

test("a personal best leads the panel, and other news moves to the line below", async ({ page }) => {
  await boot(page);
  await show(page, { record: "time", bestT: true, firstWinToday: true });
  // The figure lands from nearly twice its size, which must not let the panel scroll sideways.
  expect(await page.evaluate(() => getComputedStyle($("winPanel")).overflowX)).toBe("hidden");
  expect(await panel(page)).toEqual({ title: "New best time!", sub: "Your streak is secured.",
    record: "2:11", recordShown: true, badges: [], stats: 2, fan: 0 });
  await page.waitForFunction(() => confetti.length > 0);

  await page.evaluate(() => { closeOverlayDialog(false); stats.wins = 40 });
  expect(await page.evaluate(() => confetti.length)).toBe(0);
  await show(page, { record: "moves", bestT: true, bestM: true, dailyMilestone: 5 });
  expect(await panel(page)).toMatchObject({ title: "Fewest moves yet!", sub: "5th win of the day!",
    record: "94", badges: ["Best time"], stats: 2 });
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => confetti.length)).toBe(0);   // the fifth win already had its own

  // Nothing is left over for the next dialog.
  await page.evaluate(() => { closeOverlayDialog(false); showStuck() });
  expect(await panel(page)).toMatchObject({ record: "", recordShown: false, fan: 0 });
});

test("a best for one draw mode says which, when the overall best still stands", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { gameVariant = "draw3" });
  await show(page, { record: "time" });
  expect((await panel(page)).sub).toBe("Draw Three");
});

test("the first win of the day opens a fan, and a fifth win does not", async ({ page }) => {
  await boot(page);
  await show(page, { firstWinToday: true });
  expect(await panel(page)).toMatchObject({ title: "First win of the day!", recordShown: false, stats: 3, fan: 13 });
  await page.evaluate(() => closeOverlayDialog(false));
  await show(page, { firstWinToday: true, dailyMilestone: 5 });
  expect((await panel(page)).fan).toBe(0);
});

for (const [name, size] of Object.entries(SIZES)) {
  for (const style of ["original", "crehore"]) {
    test(`celebrations fit a ${name} screen in ${style}`, async ({ page }) => {
      await boot(page, size);
      await page.evaluate((s) => {
        settings.cardStyle = s; applyCardStyleTheme(s); withoutMotion(layout); stats.wins = 100;
      }, style);
      await show(page, { record: "time", bestT: true, bestM: true, earned: true, dailyMilestone: 10, lifetimeMilestone: 100 });
      await page.waitForTimeout(300);
      const box = await page.evaluate(() => {
        const p = $("winPanel"), r = p.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, overflow: p.scrollHeight - p.clientHeight };
      });
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(size.height);
      expect(box.overflow).toBeLessThanOrEqual(1);

      await page.evaluate(() => closeOverlayDialog(false));
      await show(page, { firstWinToday: true });
      // Some of the fan has to show outside the panel, wherever there is room.
      await page.waitForFunction(() => {
        const p = $("winPanel").getBoundingClientRect();
        return [...$("winFan").children].map((c) => c.getBoundingClientRect())
          .filter((r) => r.top < p.top - 30 || r.left < p.left - 30 || r.right > p.right + 30).length >= 6;
      });
    });
  }
}

test("with reduced motion the celebrations are still, and there is no confetti", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await boot(page);
  await kingsLeft(page);
  await page.evaluate(() => smartMove(P.t[0][0]));
  await show(page, { record: "time", bestT: true });
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => ({ confetti: confetti.length, nudges: nudges.size,
    opacity: getComputedStyle($("winRecord")).opacity }))).toEqual({ confetti: 0, nudges: 0, opacity: "1" });
});
