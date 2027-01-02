// Control-rail behaviour during automatic play.
//
// Automatic cards and the player's cards can move concurrently. The control
// rail has a separate visual contract: only the end-game cascade should look
// unavailable. A safe auto-move is a card or two long, and dimming Hint and
// Undo and undimming them again a moment later reads as a flicker.

import { test, expect } from "@playwright/test";

async function boot(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/index.html");
  await page.waitForFunction(() => document.body.dataset.cardStyle);
  await page.waitForTimeout(1000);
}

/** Sample whether the rail looks disabled, while `run` drives the automation. */
async function sampleWhile(page, run, ms) {
  return page.evaluate(async ([source, duration]) => {
    const hint = document.getElementById("btnHint");
    const undo = document.getElementById("btnUndo");
    const seen = [];
    const tick = () => seen.push({
      hint: hint.disabled,
      hintOpacity: Number(getComputedStyle(hint).opacity),
      undo: undo.disabled
    });
    tick();
    new Function(source)();
    await new Promise((done) => {
      const id = setInterval(tick, 40);
      setTimeout(() => { clearInterval(id); tick(); done() }, duration);
    });
    return seen;
  }, [run, ms]);
}

test("a safe auto-move never dims the control rail", async ({ page }) => {
  await boot(page);

  // Two aces on top of tableau piles: the automation lifts both, one per beat.
  const moved = await page.evaluate(() => {
    started = true; moves = 5;
    for (let i = 0; i < 2; i++) {
      const ace = cards.find((c) => c.rank === 1 && c.suit === i);
      for (const q of [P.stock, P.waste, ...P.t, ...P.f]) {
        const at = q.indexOf(ace);
        if (at >= 0) q.splice(at, 1);
      }
      ace.faceUp = true;
      P.t[i].push(ace);
    }
    layout(); updateButtons();
    return P.f.reduce((n, p) => n + p.length, 0);
  });
  expect(moved).toBe(0);

  const samples = await sampleWhile(page, "maybeAutoFinish()", 2600);

  // The run really happened. At least the two planted aces went up; the dealt
  // hand may legitimately offer more safe cards, so this is a floor, not a count.
  const founded = await page.evaluate(() => P.f.reduce((n, p) => n + p.length, 0));
  expect(founded).toBeGreaterThanOrEqual(2);

  // …and nothing about the rail changed while it did. Comparing against the
  // state before the run, rather than against "enabled", keeps the test honest
  // about Undo, which is legitimately disabled here with an empty undo stack.
  const before = samples[0];
  expect(samples.filter((s) => s.hint !== before.hint || s.undo !== before.undo)).toEqual([]);
  expect(Math.min(...samples.map((s) => s.hintOpacity))).toBe(before.hintOpacity);
});

test("a stock tap still draws while safe auto-move is running", async ({ page }) => {
  await boot(page);

  const before = await page.evaluate(() => {
    started = true; moves = 5;
    for (let i = 0; i < 2; i++) {
      const ace = cards.find((c) => c.rank === 1 && c.suit === i);
      for (const q of [P.stock, P.waste, ...P.t, ...P.f]) {
        const at = q.indexOf(ace);
        if (at >= 0) q.splice(at, 1);
      }
      ace.faceUp = true;
      P.t[i].push(ace);
    }
    layout();
    autoMoveSafeCards();
    return {
      stock: P.stock.length,
      waste: P.waste.length,
      running: autoRunning,
      topStock: P.stock[P.stock.length - 1].id
    };
  });
  expect(before.running).toBe(true);
  expect(before.stock).toBeGreaterThan(0);

  await page.locator(`.card[data-id="${before.topStock}"]`).click();
  await page.waitForTimeout(50);

  const after = await page.evaluate(() => ({ stock: P.stock.length, waste: P.waste.length }));
  expect(after.stock).toBe(before.stock - 1);
  expect(after.waste).toBe(before.waste + 1);
});

test("a tableau tap still moves a card while safe auto-move is running", async ({ page }) => {
  await boot(page);

  const queenId = await page.evaluate(() => {
    started = true; moves = 5;
    const planted = [
      cards.find(c => c.rank === 1 && c.suit === 0),
      cards.find(c => c.rank === 1 && c.suit === 1),
      cards.find(c => c.rank === 13 && !isRed(c.suit)),
      cards.find(c => c.rank === 12 && isRed(c.suit))
    ];
    for (const card of planted) {
      for (const q of [P.stock, P.waste, ...P.t, ...P.f]) {
        const at = q.indexOf(card);
        if (at >= 0) q.splice(at, 1);
      }
      card.faceUp = true;
      els.get(card.id).style.transition = "none";
    }
    P.t[0].push(planted[0]);
    P.t[1].push(planted[1]);
    P.t[2].push(planted[2]);
    P.t[3].push(planted[3]);
    layout();
    autoMoveSafeCards();
    return planted[3].id;
  });
  expect(await page.evaluate(() => autoRunning)).toBe(true);

  await page.locator(`.card[data-id="${queenId}"]`).click({ force: true });

  expect(await page.evaluate(id => locate(cards.find(c => c.id === id)).t, queenId)).toBe(2);
});

test("the game timer pauses in settings and resumes after closing", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    started = true; won = false; elapsed = 10;
    updateHUD(); startTimer();
  });

  await page.click("#btnMenu");
  const pausedAt = await page.evaluate(() => elapsed);
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBe(pausedAt);

  await page.click("#btnSheetClose");
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBeGreaterThan(pausedAt);
});

test("Deal opens a two-action sheet and restart preserves the shuffle", async ({ page }) => {
  await boot(page);
  const firstDeal = await page.evaluate(() => initialDeal.join(","));

  await page.click("#btnDeal");
  await expect(page.locator("#dealSheet")).toHaveAttribute("aria-hidden", "false");
  await expect(page.locator("#btnNewDeal")).toBeFocused();

  await page.click("#btnRestartDeal");
  expect(await page.evaluate(() => initialDeal.join(","))).toBe(firstDeal);
  await expect(page.locator("#dealSheet")).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator("#btnDeal")).toBeFocused();

  await page.click("#btnDeal");
  await page.click("#btnNewDeal");
  expect(await page.evaluate(() => initialDeal.join(","))).not.toBe(firstDeal);
});

test("Escape closes Deal and returns keyboard focus to its control", async ({ page }) => {
  await boot(page);
  await page.locator("#btnDeal").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#btnNewDeal")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#dealSheet")).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator("#btnDeal")).toBeFocused();
});

test("the game timer pauses while the app is hidden", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    started = true; won = false; elapsed = 10;
    updateHUD(); startTimer();
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });

  const pausedAt = await page.evaluate(() => elapsed);
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBe(pausedAt);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBeGreaterThan(pausedAt);
});

test("the game timer follows Capacitor pause and resume events", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    started = true; won = false; elapsed = 10;
    updateHUD(); startTimer();
    document.dispatchEvent(new Event("pause"));
  });

  const pausedAt = await page.evaluate(() => elapsed);
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBe(pausedAt);

  await page.evaluate(() => document.dispatchEvent(new Event("resume")));
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBeGreaterThan(pausedAt);
});

test("the game timer follows the native Capacitor app state", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.nativeAppStateListeners = [];
    Object.defineProperty(window, "Capacitor", { value: { Plugins: {
      App: { addListener: (_name, listener) => {
        window.nativeAppStateListeners.push(listener);
        return Promise.resolve({ remove() {} });
      }, getState: () => Promise.resolve({ isActive: window.nativeAppIsActive }) }
    } } });
  });
  await page.goto("/index.html");
  await page.waitForFunction(() => window.nativeAppStateListeners.length === 1);
  await page.evaluate(() => {
    window.nativeAppIsActive = true;
    started = true; won = false; elapsed = 10;
    updateHUD(); startTimer();
    window.nativeAppIsActive = false;
  });

  const pausedAt = await page.evaluate(() => elapsed);
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBe(pausedAt);

  await page.evaluate(() => {
    window.nativeAppIsActive = true;
    window.nativeAppStateListeners[0]({ isActive: true });
  });
  await page.waitForTimeout(1150);
  expect(await page.evaluate(() => elapsed)).toBeGreaterThan(pausedAt);
});

test("the end-game cascade does disable the rail, and releases it after", async ({ page }) => {
  await boot(page);

  // Every tableau card face up and the stock empty: finishable() is true, so
  // the next beat starts the cascade rather than a safe auto-move. Fixed cards,
  // because a random table may have nothing to play and stop at once. Clubs lie
  // king-first, so the run ends without a win.
  const down = [13, 12, 11, 10, 9, 8, 7];
  await setTable(page, {
    foundations: [6, 6, 6, 6],
    tableau: [
      ...[0, 1, 2].map((suit) => down.map((rank) => [rank, suit])),
      down.toReversed().map((rank) => [rank, 3]),
    ],
  });
  expect(await page.evaluate(() => finishable())).toBe(true);

  // Wait for the disabled state rather than sampling a fixed window: the first
  // beat is on a timer, and under a loaded machine it can land after any window
  // short enough to keep the suite quick. Waiting asserts the same thing without
  // racing the scheduler.
  await page.evaluate(() => maybeAutoFinish());
  // `&& !won` matters: once the cascade finishes the game the rail is disabled
  // for a different reason, which would satisfy a looser wait even if the
  // cascade itself never dimmed anything.
  await page.waitForFunction(
    () => !won && document.getElementById("btnHint").disabled &&
          document.getElementById("btnUndo").disabled,
    null, { timeout: 10000 });

  // And when it stops short of a win, the rail comes back.
  await page.waitForFunction(() => !autoRunning, null, { timeout: 30000 });
  await page.waitForTimeout(100);
  const [hintDisabled, hasWon] = await page.evaluate(
    () => [document.getElementById("btnHint").disabled, won]);
  expect([hintDisabled, hasWon]).toEqual([false, false]);
});

test("Classic cascade cards preserve the foundation rank font", async ({ page }) => {
  await boot(page);

  for (const viewport of [
    { width: 390, height: 844 }, { width: 844, height: 390 },
    { width: 834, height: 1194 }, { width: 1194, height: 834 },
  ]) {
    await page.setViewportSize(viewport);
    const typography = await page.evaluate(() => {
      stopCascadeLoop();
      settings.cardStyle = "original";
      document.body.dataset.cardStyle = "original";
      P.stock = []; P.waste = []; P.t = Array.from({ length: 7 }, () => []);
      P.f = Array.from({ length: 4 }, (_, suit) =>
        cards.filter((card) => card.suit === suit).sort((a, b) => a.rank - b.rank));
      for (const card of cards) card.faceUp = true;
      layout();

      const king = P.f[0][12];
      const sourceStyle = getComputedStyle(els.get(king.id).querySelector(".ix i"));
      const normalizer = document.createElement("canvas").getContext("2d");
      normalizer.font = cascadeCanvasFont(sourceStyle);
      const expected = normalizer.font;
      const painted = [];
      const originalFillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
        if (text === "K") painted.push(this.font);
        return originalFillText.call(this, text, ...args);
      };
      cascade();
      CanvasRenderingContext2D.prototype.fillText = originalFillText;
      stopCascadeLoop();
      return { expected, painted };
    });
    expect(typography.painted).toContain(typography.expected);
  }
});

test("Classic cascade stamps paint every mark at the size the card shows", async ({ page }) => {
  await boot(page);
  const marks = await page.evaluate(() => {
    settings.cardStyle = "original";
    document.body.dataset.cardStyle = "original";
    for (const card of cards) card.faceUp = true;
    layout();
    const originalFillText = CanvasRenderingContext2D.prototype.fillText;
    const result = [];
    // The 10 of each suit has all three marks, and every one is scaled.
    for (const card of cards.filter((candidate) => candidate.rank === 10)) {
      const front = els.get(card.id).querySelector(".front");
      const nodes = [".mid", ".ix i", ".ix b span"].map((selector) => front.querySelector(selector));
      const painted = [];
      CanvasRenderingContext2D.prototype.fillText = function (...args) {
        const transform = this.getTransform();
        const size = parseFloat(this.font.match(/([\d.]+)px/)[1]);
        painted.push([size * transform.a, size * transform.d]);
        return originalFillText.apply(this, args);
      };
      cascadeFaceRaster(card, G.cw, G.ch, 1);
      CanvasRenderingContext2D.prototype.fillText = originalFillText;
      nodes.forEach((node, i) => {
        const style = getComputedStyle(node);
        const scale = new DOMMatrix(style.transform === "none" ? "" : style.transform);
        const size = parseFloat(style.fontSize);
        result.push({ card: card.id, painted: painted[i], shown: [size * scale.a, size * scale.d] });
      });
    }
    return result;
  });
  expect(marks).toHaveLength(12);
  for (const mark of marks) {
    expect(mark.painted[0], JSON.stringify(mark)).toBeCloseTo(mark.shown[0], 1);
    expect(mark.painted[1], JSON.stringify(mark)).toBeCloseTo(mark.shown[1], 1);
  }
});

test("a King-to-Ace column stays on the table on the smallest iPad", async ({ page }) => {
  await boot(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  for (const style of ["original", "crehore"]) {
    const overrun = await page.evaluate((cardStyle) => {
      settings.cardStyle = cardStyle;
      document.body.dataset.cardStyle = cardStyle;
      const run = cards.filter((card) => card.suit === 0).sort((a, b) => b.rank - a.rank);
      const rest = cards.filter((card) => card.suit !== 0);
      rest.forEach((card) => (card.faceUp = false));
      run.forEach((card) => (card.faceUp = true));
      P.t = [[...rest.slice(0, 6), ...run], [], [], [], [], [], []];
      P.f = [[], [], [], []];
      P.waste = [];
      P.stock = rest.slice(6);
      layout();
      return run.at(-1).y + G.ch - G.bh;
    }, style);
    expect(overrun, style).toBeLessThanOrEqual(0);
  }
});

test("Classic cascade stamps carry the ink and artwork of their DOM faces", async ({ page }) => {
  await boot(page);

  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => {
      stopCascadeLoop();
      settings.cardStyle = "original";
      document.body.dataset.cardStyle = "original";
      P.stock = []; P.waste = []; P.t = Array.from({ length: 7 }, () => []);
      P.f = Array.from({ length: 4 }, (_, suit) =>
        cards.filter((card) => card.suit === suit).sort((a, b) => a.rank - b.rank));
      for (const card of cards) card.faceUp = true;
      // At rest: a card still turning over is edge-on for a moment, and shows no ink.
      withoutMotion(layout);
    });
    await page.waitForFunction(() => [...CASCADE_COURT_ART.values()].every((img) => img.complete && img.naturalWidth));

    const faces = await page.evaluate(() => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const rgb = (s) => s.match(/\d+/g).slice(0, 3).map(Number);
      const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      const near = (a, b, tol = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
      const paper = hex(getComputedStyle(document.body).getPropertyValue("--paper").trim());
      const describe = (card) => {
        const front = els.get(card.id).querySelector(".front");
        const raster = cascadeFaceRaster(card, G.cw, G.ch, dpr);
        const ctx = raster.getContext("2d");
        const origin = front.getBoundingClientRect();
        const ink = rgb(getComputedStyle(front).color);
        // Count opaque pixels inside a child's box that satisfy `test`.
        const count = (node, test) => {
          const r = node.getBoundingClientRect();
          const x = Math.max(0, Math.round((r.left - origin.left) * dpr));
          const y = Math.max(0, Math.round((r.top - origin.top) * dpr));
          const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
          const data = ctx.getImageData(x, y, w, h).data;
          let hits = 0;
          for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200 && test([data[i], data[i + 1], data[i + 2]])) hits++;
          return hits;
        };
        return {
          size: [raster.width, raster.height],
          expected: [Math.round(G.cw * dpr), Math.round(G.ch * dpr)],
          rankInk: count(front.querySelector(".ix i"), (px) => near(px, ink)),
          suitInk: count(front.querySelector(".ix b"), (px) => near(px, ink)),
          centreArt: count(front.querySelector(".mid"), (px) => !near(px, paper, 24)),
        };
      };
      return { king: describe(P.f[0][12]), redQueen: describe(P.f[2][11]), ace: describe(P.f[3][0]) };
    });
    for (const face of Object.values(faces)) {
      expect(face.size).toEqual(face.expected);
      expect(face.rankInk).toBeGreaterThan(0);
      expect(face.suitInk).toBeGreaterThan(0);
      expect(face.centreArt).toBeGreaterThan(0);
    }
  }
});

test("replaying the cascade clears the previous trails", async ({ page }) => {
  await boot(page);
  const cleared = await page.evaluate(() => {
    stopCascadeLoop();
    const canvas = document.getElementById("fx");
    const context = canvas.getContext("2d");
    context.fillStyle = "red";
    context.fillRect(0, 0, 20, 20);
    P.stock = []; P.waste = []; P.t = Array.from({ length: 7 }, () => []);
    P.f = [[], [], [], []];
    cascade();
    return context.getImageData(0, 0, 1, 1).data[3] === 0;
  });
  expect(cleared).toBe(true);
});

const cascadeViewports = [
  ["iPhone portrait", { width: 390, height: 844 }],
  ["iPhone landscape", { width: 844, height: 390 }],
  ["iPad portrait", { width: 834, height: 1194 }],
  ["iPad landscape", { width: 1194, height: 834 }],
];

for (const [cardStyle, styleLabel] of [["original", "Classic"], ["crehore", "Vintage"]]) {
  for (const [viewportLabel, viewport] of cascadeViewports) {
    test(`${styleLabel} cascade accumulates classic trails on ${viewportLabel}`, async ({ page }) => {
      await boot(page);
      await page.setViewportSize(viewport);

      const coverage = await page.evaluate(async (style) => {
        stopCascadeLoop();
        settings.cardStyle = style;
        document.body.dataset.cardStyle = style;
        P.stock = []; P.waste = []; P.t = Array.from({ length: 7 }, () => []);
        const ace = cards.find((card) => card.suit === 0 && card.rank === 1);
        P.f = [[ace], [], [], []];
        ace.faceUp = true;
        layout();

        const faceImage = CARD_IMAGES[ace.id];
        if (style === "crehore" && !faceImage.complete) {
          await new Promise((resolve) => {
            faceImage.addEventListener("load", resolve, { once: true });
            faceImage.addEventListener("error", resolve, { once: true });
          });
        }

        // Drive exactly the same frames in every browser run. A classic
        // cascade keeps each paint on its canvas; coverage must therefore grow
        // long after the first complete card face is visible.
        const frames = new Map();
        let frameId = 0;
        window.requestAnimationFrame = (callback) => {
          const id = ++frameId;
          frames.set(id, callback);
          return id;
        };
        window.cancelAnimationFrame = (id) => frames.delete(id);
        const step = (time) => {
          const callbacks = [...frames.values()];
          frames.clear();
          for (const callback of callbacks) callback(time);
        };

        const values = [.9, 0, 0]; // rightward, slowest horizontal and vertical launch
        Math.random = () => values.shift() ?? .5;
        const epoch = performance.now();
        cascade();

        const paintedPixels = () => {
          const canvas = document.getElementById("fx");
          const pixels = canvas.getContext("2d").getImageData(
            0, 0, canvas.width, canvas.height).data;
          let count = 0;
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) count++;
          return count;
        };

        for (let i = 1; i <= 55; i++) step(epoch + i * 16.7);
        const early = paintedPixels();
        for (let i = 56; i <= 110; i++) step(epoch + i * 16.7);
        const late = paintedPixels();
        const dpr = Math.min(devicePixelRatio || 1, 2);
        const cardPixels = G.cw * G.ch * dpr * dpr;
        stopCascadeLoop();
        return { early, late, cardPixels };
      }, cardStyle);

      expect(coverage.early).toBeGreaterThan(coverage.cardPixels * 1.5);
      expect(coverage.late).toBeGreaterThan(coverage.early * 1.15);
    });
  }
}

test("Classic court faces clip their artwork to every rounded corner", async ({ page }) => {
  await boot(page);
  const faces = await page.evaluate(() => {
    settings.cardStyle = "original";
    document.body.dataset.cardStyle = "original";
    layout();
    return cards.filter((card) => card.rank >= 11).map((card) => {
      const style = getComputedStyle(els.get(card.id).querySelector(".front"));
      return {
        overflow: style.overflow,
        topLeft: style.borderTopLeftRadius,
        topRight: style.borderTopRightRadius,
        bottomLeft: style.borderBottomLeftRadius,
        bottomRight: style.borderBottomRightRadius,
      };
    });
  });

  expect(faces).toHaveLength(12);
  for (const face of faces) {
    expect(face.overflow).toBe("hidden");
    expect(face.bottomLeft).toBe(face.topLeft);
    expect(face.bottomRight).toBe(face.topRight);
    expect(parseFloat(face.bottomLeft)).toBeGreaterThan(0);
    expect(parseFloat(face.bottomRight)).toBeGreaterThan(0);
  }
});

// A theme swap must land in one step. The failure it guards is subtle and only
// visible for ~150ms: the outgoing theme's colour crossfading on a control while
// every other surface has already changed — a Vintage-red segment sitting in an
// otherwise Classic sheet.
for (const [from, to, deselected] of [
  ["crehore", "original", "#segCardsCrehore"],
  ["original", "crehore", "#segCardsOriginal"]
]) {
  test(`switching ${from} to ${to} leaves no colour mid-crossfade`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/index.html");
    await page.evaluate((style) => {
      localStorage.setItem("patience.v1.settings", JSON.stringify({ cardStyle: style }));
    }, from);
    await page.reload();
    await page.waitForFunction(() => document.body.dataset.cardStyle);
    await page.waitForTimeout(900);
    await page.click("#btnMenu");
    await page.waitForTimeout(500);

    const target = to === "original" ? "#segCardsOriginal" : "#segCardsCrehore";
    const samples = await page.evaluate(async ([tapped, dropped]) => {
      const seen = [];
      const read = () => [
        getComputedStyle(document.querySelector(dropped)).backgroundColor,
        getComputedStyle(document.getElementById("btnDeal")).backgroundColor
      ];
      document.querySelector(tapped).click();
      // Sample across the window the old transition covered.
      for (let i = 0; i < 8; i++) {
        seen.push(read());
        await new Promise((r) => setTimeout(r, 25));
      }
      return seen;
    }, [target, deselected]);

    // Every sample identical to the first: the swap was one step, not a fade.
    for (const sample of samples) expect(sample).toEqual(samples[0]);
    // …and the highlight really did leave the segment that lost selection.
    expect(samples[0][0]).toBe("rgba(0, 0, 0, 0)");
  });
}

/** Replace the deal. Cards are [rank, suit] pairs; everything unnamed is left out of play. */
async function setTable(page, { foundations, tableau }) {
  await page.evaluate(({ foundations, tableau }) => {
    const take = (rank, suit, faceUp = true) => {
      const card = cards.find((c) => c.rank === rank && c.suit === suit);
      card.faceUp = faceUp;
      return card;
    };
    P.stock = []; P.waste = [];
    P.f = foundations.map((height, suit) =>
      Array.from({ length: height }, (_, i) => take(i + 1, suit)));
    P.t = Array.from({ length: 7 }, (_, c) => (tableau[c] || []).map((args) => take(...args)));
    const inPlay = new Set([...P.f, ...P.t].flat());
    for (const c of cards) els.get(c.id).style.display = inPlay.has(c) ? "" : "none";
    started = true; moves = 5; undoStack = [];
    layout(); updateButtons();
  }, { foundations, tableau });
}

test("hint and auto-move rescue a column using a foundation card", async ({ page }) => {
  await boot(page);
  // 5♦ covers the last hidden card, and only the 6♠ already played can hold it.
  await setTable(page, {
    foundations: [6, 5, 3, 0],
    tableau: [[[1, 3, false], [5, 2]], [[7, 1]]],
  });

  await page.click("#btnHint");
  await expect(page.locator("#overlay")).not.toHaveClass(/show/);
  await expect(page.locator(".card.ghost")).toHaveAttribute("data-id", "5");
  await expect(page.locator("#toast")).not.toHaveClass(/show/);

  await page.locator('.card[data-id="5"]:not(.ghost)').click();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => P.t[1].map((c) => c.id))).toEqual([19, 5]);

  await page.click("#btnHint");
  await expect(page.locator(".card.ghost")).toHaveAttribute("data-id", "30");
});

test.describe("one press of hint", () => {
  test.beforeEach(async ({ page }) => {
    await boot(page);
    await setTable(page, {
      foundations: [0, 0, 0, 0],
      tableau: [[[13, 3, false], [7, 1]], [[8, 0]], [[8, 3]], [[12, 3, false], [10, 1]], [[11, 0]]],
    });
    // Note each preview and label as it appears, so a slow machine cannot miss one.
    await page.evaluate(() => {
      window.shown_ = []; window.labels_ = [];
      const say = toast;
      toast = (msg, fromHint) => { say(msg, fromHint); labels_.push(msg); };
      const show = ghostMove;
      ghostMove = (h) => { show(h); shown_.push([h.src[0].id, h.dst, board.querySelectorAll(".ghost").length]); };
    });
  });
  const shown = (page) => page.evaluate(() => shown_);
  const expectCleared = async (page) => {
    await expect(page.locator(".card.ghost")).toHaveCount(0, { timeout: 200 });
    await expect(page.locator(".move-source-hint")).toHaveCount(0);
    await expect(page.locator("#toast")).not.toHaveClass(/show/);
    const before = (await shown(page)).length;
    await page.waitForTimeout(1500);
    expect((await shown(page)).length).toBe(before);
  };

  test("plays every available move in turn, one at a time, then stops", async ({ page }) => {
    await page.click("#btnHint");
    await page.waitForFunction(() => shown_.length === 3);
    await expect(page.locator(".card.ghost")).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await shown(page)).toEqual([[19, "t1", 1], [19, "t2", 1], [22, "t4", 1]]);
    expect(await page.evaluate(() => labels_)).toEqual(["Move 1 of 3", "Move 2 of 3", "Move 3 of 3"]);
  });

  test("gives way the moment a card is played", async ({ page }) => {
    await page.click("#btnHint");
    await page.locator('.card[data-id="22"]:not(.ghost)').click();
    expect(await page.evaluate(() => P.t[4].map((c) => c.id))).toEqual([10, 22]);
    await expectCleared(page);
  });

  test("gives way the moment a card is picked up", async ({ page }) => {
    await page.click("#btnHint");
    await page.locator('.card[data-id="22"]:not(.ghost)').hover();
    await page.mouse.down();
    await page.keyboard.press("h");        // nor can one start while it is held
    await expectCleared(page);
    await page.mouse.up();
  });

  test("gives way to settings", async ({ page }) => {
    await page.click("#btnHint");
    await page.click("#btnMenu");
    await expectCleared(page);
  });

  test("starts again from the best move on a second press", async ({ page }) => {
    await page.click("#btnHint");
    await page.waitForFunction(() => shown_.length >= 2);
    const again = await page.evaluate(() => {
      document.getElementById("btnHint").click();
      return [labels_.at(-1), shown_.at(-1)];
    });
    expect(again).toEqual(["Move 1 of 3", [19, "t1", 1]]);
  });
});

test("a card taken off a foundation stays down through undo and a relaunch", async ({ page }) => {
  await boot(page);
  // Both red fives are up, so auto-move would normally send the 6♠ back.
  await setTable(page, {
    foundations: [6, 5, 5, 0],
    tableau: [[[7, 1]], [[1, 3, false], [13, 3]]],
  });
  const column = () => page.evaluate(() => P.t[0].map((c) => c.id));

  await page.evaluate(() => {
    const play = (id) => smartMove(cards.find((c) => c.id === id));
    play(5); play(30); undo();
    maybeAutoFinish();
  });
  await page.waitForTimeout(700);
  expect(await column()).toEqual([19, 5]);

  // Resume needs a complete deck; the cards out of play go to the stock.
  await page.evaluate(() => {
    const inPlay = new Set([...P.f, ...P.t].flat());
    P.stock = cards.filter((c) => !inPlay.has(c));
    P.stock.forEach((c) => { c.faceUp = false; });
    saveGame();
  });
  await page.reload();
  await page.waitForTimeout(1500);
  expect(await column()).toEqual([19, 5]);
});

test("shuffle volume defaults to half, previews on release, and persists", async ({ page }) => {
  await boot(page);
  await page.click("#btnMenu");
  const slider = page.locator("#soundVolume");
  await expect(slider).toHaveValue("50");
  await expect(page.locator("#soundVolumeSummary")).toHaveText("50% of your device volume");

  await expect(page.locator("#btnSheetClose")).toBeFocused();
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#soundVolumeSummary")).toHaveText("55% of your device volume");
  await expect.poll(() => page.evaluate(() => shuffleGain.gain.value)).toBeCloseTo(0.55);
  // The hardware goes idle again once the preview ends.
  await expect.poll(() => page.evaluate(() => shuffleContext.state)).toBe("suspended");

  // Muting mid-shuffle stops the hardware too.
  await page.evaluate(() => playShuffleSound());
  await expect.poll(() => page.evaluate(() => shuffleContext.state)).toBe("running");
  await page.click("#segSoundOff");
  await expect.poll(() => page.evaluate(() => shuffleContext.state)).toBe("suspended");
  await expect(slider).toBeDisabled();
  await page.reload();
  await page.click("#btnMenu");
  await expect(slider).toHaveValue("55");
  await expect(slider).toBeDisabled();
});

test("play in silent mode is off by default, app-only, and uses the native player", async ({ page }) => {
  await boot(page);
  await page.click("#btnMenu");
  await expect(page.locator("#rowSilentMode")).toBeHidden(); // no silent mode to beat on the web

  await page.addInitScript(() => {
    window.nativeCalls = [];
    const record = (name) => (options) => {
      window.nativeCalls.push([name, options?.volume]);
      return Promise.resolve();
    };
    window.Capacitor = { Plugins: { ShuffleSound: { play: record("play"), stop: record("stop") } } };
  });
  await boot(page);
  const calls = () => page.evaluate(() => window.nativeCalls);
  await page.click("#btnMenu");
  // Opening Settings moves focus a frame later; let it land before using keys.
  await expect(page.locator("#btnSheetClose")).toBeFocused();
  await expect(page.locator("#segSilentOff")).toHaveAttribute("aria-pressed", "true");
  expect(await calls()).toEqual([]);

  await page.evaluate(() => playShuffleSound()); // switch over in the middle of a web shuffle
  await expect.poll(() => page.evaluate(() => shuffleContext.state)).toBe("running");
  await page.click("#segSilentOn");
  expect(await calls()).toEqual([["play", 0.5]]);
  await page.locator("#soundVolume").focus();
  await page.keyboard.press("ArrowLeft");
  expect((await calls()).at(-1)).toEqual(["play", 0.45]);
  // Never both players at once, and the web engine does not idle in the background.
  expect(await page.evaluate(() => shuffleSource)).toBeNull();
  await expect.poll(() => page.evaluate(() => shuffleContext.state)).toBe("suspended");

  await page.click("#segSoundOff");
  expect((await calls()).at(-1)).toEqual(["stop", undefined]);
  await expect(page.locator("#segSilentOn")).toBeDisabled();
  await page.reload();
  await page.click("#btnMenu");
  await expect(page.locator("#segSilentOn")).toHaveAttribute("aria-pressed", "true");
});

for (const pile of ["full", "empty"]) {
  test(`the ${pile} stock pile answers a tap while its hint glows`, async ({ page }) => {
    await boot(page);
    // Hold the glow so a slow machine cannot miss it.
    await page.addStyleTag({ content: ".stock-hint{animation-duration:30s !important}" });
    const before = await page.evaluate((empty) => {
      settings.autoComplete = false;     // an auto-move would end the hint first
      if (empty) while (P.stock.length) draw();
      findHints = () => ({ moves: [], draw: true });
      return { stock: P.stock.length, waste: P.waste.length };
    }, pile === "empty");

    await page.click("#btnHint");
    await expect(page.locator(".stock-hint")).toHaveCount(1);
    await expect(page.locator("#toast")).toHaveClass(/show/);

    // Tap by position: whatever is on top of the pile must take it at once.
    const box = await page.locator('.ph[data-slot="stock"]').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

    const after = await page.evaluate(() => ({ stock: P.stock.length, waste: P.waste.length }));
    expect(after).toEqual(pile === "empty"
      ? { stock: before.waste, waste: 0 }
      : { stock: before.stock - 1, waste: before.waste + 1 });
    // The hint has been taken, so neither its glow nor its message lingers.
    await expect(page.locator(".stock-hint")).toHaveCount(0, { timeout: 200 });
    await expect(page.locator("#toast")).not.toHaveClass(/show/, { timeout: 200 });
  });
}

for (const [name, viewport] of [
  ["portrait", { width: 390, height: 844 }],
  ["landscape", { width: 844, height: 390 }],
]) {
  test(`quick taps on the stock all count in ${name}`, async ({ page }) => {
    await boot(page);
    await page.setViewportSize(viewport);
    await page.waitForTimeout(300);
    const box = await page.locator('.ph[data-slot="stock"]').boundingBox();
    const { moves: start, stock } = await page.evaluate(() => {
      settings.autoComplete = false;
      return { moves, stock: P.stock.length };
    });

    // Through the whole pile, the recycle, and one more: far faster than a glide.
    for (let i = 0; i < stock + 2; i++) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }

    expect(await page.evaluate(() => [moves, P.stock.length, P.waste.length]))
      .toEqual([start + stock + 2, stock - 1, 1]);
  });
}

for (const [helps, mode] of [[true, "draw-one"], [false, "stuck"]]) {
  test(`with nothing left in draw three, hint ${helps ? "offers draw one" : "says so"}`, async ({ page }) => {
    await boot(page);
    await page.evaluate((drawOneHelps) => {
      settings.draw3 = true;
      findHints = (drawCount = 3) => ({ moves: [], draw: drawCount === 1 && drawOneHelps });
    }, helps);
    await page.click("#btnHint");
    await expect(page.locator("#winPanel")).toHaveAttribute("data-mode", mode);
  });
}

test("asking for the stock hint again keeps it glowing, then it fades", async ({ page }) => {
  await boot(page);
  // Both taps run in the page so a slow machine cannot outlast the glow.
  const glowing = await page.evaluate(async () => {
    findHints = () => ({ moves: [], draw: true });
    const pause = () => new Promise((done) => setTimeout(done, 300));
    hint(); await pause(); hint(); await pause();
    return document.querySelectorAll(".stock-hint").length;
  });
  expect(glowing).toBe(1);
  await expect(page.locator(".stock-hint")).toHaveCount(0);
});

// A card on its foundation can be tapped back down, so a tap meant for a card
// that has only just left the table must not count as one.
test.describe("tapping a card on its way to the foundation", () => {
  const A_SPADES = [1, 0], TWO_HEARTS = [2, 1], TWO_SPADES = [2, 0], THREE_HEARTS = [3, 1];

  /** Deal these columns and foundation cards, with everything else in the stock. */
  async function setUp(page, { tableau, foundation = [] }) {
    await boot(page);
    await page.evaluate(([columns, founded]) => {
      const take = ([rank, suit]) => cards.find((c) => c.rank === rank && c.suit === suit);
      P.f = [[], [], [], []]; P.waste = [];
      founded.map(take).forEach((card) => P.f[card.suit].push(card));
      P.t = Array.from({ length: 7 }, (_, c) => (columns[c] || []).map(take));
      const used = new Set([...P.t, ...P.f].flat());
      P.stock = cards.filter((c) => !used.has(c));
      for (const c of cards) c.faceUp = used.has(c);
      settings.autoComplete = false;
      started = true; moves = 5; undoStack = [];
      withoutMotion(layout); updateButtons();
    }, [tableau, foundation]);
  }
  const centre = (page, [rank, suit]) => page.evaluate(([r, s]) => {
    const box = els.get(cards.find((c) => c.rank === r && c.suit === s).id).getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  }, [rank, suit]);
  const pileOf = (page, [rank, suit]) => page.evaluate(([r, s]) =>
    locate(cards.find((c) => c.rank === r && c.suit === s)).k, [rank, suit]);
  /** Press and release twice in one task, so the card cannot land in between. */
  const doubleTap = (page, [x, y]) => page.evaluate(([clientX, clientY]) => {
    for (let i = 0; i < 2; i++) for (const type of ["pointerdown", "pointerup"])
      document.elementFromPoint(clientX, clientY)
        .dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY }));
  }, [x, y]);

  test("a double tap leaves an ace on its foundation", async ({ page }) => {
    await setUp(page, { tableau: [[[9, 0], A_SPADES], [TWO_HEARTS]] });
    await doubleTap(page, await centre(page, A_SPADES));
    expect(await pileOf(page, A_SPADES)).toBe("f");
  });

  test("a double tap leaves a higher card on its foundation", async ({ page }) => {
    await setUp(page, { tableau: [[[9, 0], TWO_SPADES], [THREE_HEARTS]], foundation: [A_SPADES] });
    await doubleTap(page, await centre(page, TWO_SPADES));
    expect(await pileOf(page, TWO_SPADES)).toBe("f");
  });

  test("a tap just after auto-move lifts an ace leaves it on its foundation", async ({ page }) => {
    await setUp(page, { tableau: [[[9, 0], A_SPADES], [TWO_HEARTS]] });
    const [x, y] = await centre(page, A_SPADES);
    await page.evaluate(([clientX, clientY]) => {
      settings.autoComplete = true;
      autoMoveSafeCards();
      for (const type of ["pointerdown", "pointerup"])
        document.elementFromPoint(clientX, clientY)
          .dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY }));
    }, [x, y]);
    expect(await pileOf(page, A_SPADES)).toBe("f");
  });

  test("tapping an ace at rest on its foundation leaves it there", async ({ page }) => {
    await setUp(page, { tableau: [[TWO_HEARTS]], foundation: [A_SPADES] });
    await page.mouse.click(...await centre(page, A_SPADES));
    expect(await pileOf(page, A_SPADES)).toBe("f");
  });

  // Spades' foundation sits above the first column, and its cards rest close
  // enough to the table that a small slip used to count as a drop there.
  for (const from of ["foundation", "waste"]) test(`a tap that slips does not drop an ace from the ${from} onto the table`, async ({ page }) => {
    await setUp(page, from === "waste" ? { tableau: [] } : { tableau: [[TWO_HEARTS]], foundation: [A_SPADES] });
    if (from === "waste") await page.evaluate(() => {
      const ace = cards.find((c) => c.rank === 1 && c.suit === 0);
      const two = cards.find((c) => c.rank === 2 && c.suit === 1);
      P.stock = P.stock.filter((c) => c !== ace && c !== two);
      ace.faceUp = two.faceUp = true;
      P.waste = [ace];
      withoutMotion(layout);
      // Under the waste, wherever that is.
      const nearest = [...Array(7).keys()].sort((a, b) =>
        Math.abs(G.xs(a) - G.slotPos.waste[0]) - Math.abs(G.xs(b) - G.slotPos.waste[0]))[0];
      P.t[nearest] = [two];
      withoutMotion(layout);
    });
    const [x, y] = await centre(page, A_SPADES);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 14);
    await page.mouse.up();
    expect(await pileOf(page, A_SPADES)).toBe("f");
    // And it is drawn there, not left where the finger let go.
    await expect.poll(() => page.evaluate(() => {
      const box = els.get(cards.find((c) => c.rank === 1 && c.suit === 0).id).getBoundingClientRect();
      const table = board.getBoundingClientRect(), [left, top] = G.slotPos.f0;
      return Math.hypot(box.x - table.x - left, box.y - table.y - top);
    })).toBeLessThan(1);
  });

  test("an ace can still be dragged onto the table on purpose", async ({ page }) => {
    await setUp(page, { tableau: [[TWO_HEARTS]], foundation: [A_SPADES] });
    await page.mouse.move(...await centre(page, A_SPADES));
    await page.mouse.down();
    await page.mouse.move(...await centre(page, TWO_HEARTS), { steps: 4 });
    await page.mouse.up();
    expect(await pileOf(page, A_SPADES)).toBe("t");
  });

  test("a higher card at rest on its foundation still comes down", async ({ page }) => {
    await setUp(page, { tableau: [[THREE_HEARTS]], foundation: [A_SPADES, TWO_SPADES] });
    await page.mouse.click(...await centre(page, TWO_SPADES));
    expect(await pileOf(page, TWO_SPADES)).toBe("t");
  });
});
