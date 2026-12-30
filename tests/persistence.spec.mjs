import { expect, test } from "@playwright/test";

test("a saved deal resumes with the same cards and counters", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("patience.v1.settings", JSON.stringify({ draw3: false, autoComplete: false }));
  });
  await page.goto("/index.html");
  await page.evaluate(() => draw());
  const before = await page.evaluate(() => ({
    game: localStorage.getItem(SolitairePersistence.KEYS.game),
    state: serialize(),
    elapsed,
  }));

  await page.reload();

  const after = await page.evaluate(() => ({ state: serialize(), elapsed }));
  expect(before.game).not.toBeNull();
  expect(after.state).toEqual(before.state);
  expect(after.elapsed).toBeGreaterThanOrEqual(before.elapsed);
});

test("the losing-hand dialog can still go back and undo after a relaunch", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("patience.v1.settings", JSON.stringify({ draw3: false, autoComplete: false }));
  });
  await page.goto("/index.html");
  const states = await page.evaluate(() => {
    const history = [serialize()];
    draw();
    history.push(serialize());
    draw();
    return history;
  });

  await page.reload();
  await page.evaluate(() => showStuck());
  await page.locator("#btnAdmire").click();

  const undoButton = page.locator("#btnUndo");
  await expect(undoButton).toBeEnabled();
  await undoButton.click();
  const cardsOnly = ({ moves: _moves, ...state }) => state;
  expect(cardsOnly(await page.evaluate(() => serialize()))).toEqual(cardsOnly(states[1]));

  // The shortened history is saved too, so a second relaunch picks up from here.
  await page.reload();
  await undoButton.click();
  expect(cardsOnly(await page.evaluate(() => serialize()))).toEqual(cardsOnly(states[0]));
  await expect(undoButton).toBeDisabled();
  expect(await page.evaluate(() => undos)).toBe(2);
});

test("invalid stored records retain an exact recovery copy", async ({ page }) => {
  const invalidStats = '{"wins":"27","streak":4,"longest":8}';
  const invalidGame = '{"deal":[0,1,2]';
  await page.addInitScript(
    ({ invalidStats, invalidGame }) => {
      localStorage.setItem("patience.v1.stats", invalidStats);
      localStorage.setItem("patience.v1.game", invalidGame);
    },
    { invalidStats, invalidGame },
  );

  await page.goto("/index.html");

  await expect(page.locator("#board .card")).toHaveCount(52);
  const stored = await page.evaluate(() => ({
    statsRecovery: localStorage.getItem(`${SolitairePersistence.KEYS.stats}.recovery`),
    gameRecovery: localStorage.getItem(`${SolitairePersistence.KEYS.game}.recovery`),
  }));
  expect(stored.statsRecovery).toBe(invalidStats);
  expect(stored.gameRecovery).toBe(invalidGame);
});

test("the win dialog does not repeat a phrase across games or app restarts", async ({ page }) => {
  const winAndReadPhrase = () =>
    page.evaluate(() => {
      showWin({ firstWinToday: false });
      return document.getElementById("winSub").textContent;
    });

  await page.addInitScript(() => {
    Math.random = () => 0;
  });
  const phrases = [];
  for (let launch = 0; launch < 3; launch++) {
    await page.goto("/index.html");
    await page.waitForFunction(() => document.body.dataset.cardStyle);
    phrases.push(await winAndReadPhrase(), await winAndReadPhrase());
  }

  expect(new Set(phrases).size).toBe(6);
});
