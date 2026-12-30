// Layout oracle for the CSS refactor.
//
// These tests assert things only layout knows — alignment, overflow, stickiness,
// on-screen-ness — across the matrix that otherwise has to be checked by hand in
// the simulator: 2 card styles x {iPhone, iPad} x {portrait, landscape}.
//
// They are deliberately about *rendered geometry*, not CSS text, so they survive
// a restructure of the stylesheet and fail only when something actually moves.

import { test, expect } from "@playwright/test";

const STYLES = ["original", "crehore"];
const VIEWPORTS = [
  { name: "iPhone portrait",  width: 390,  height: 844 },
  { name: "iPhone landscape", width: 844,  height: 390 },
  { name: "iPad portrait",    width: 820,  height: 1180 },
  { name: "iPad landscape",   width: 1180, height: 820 }
];

async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

/** Load the app with a card style seeded into localStorage before first paint. */
async function load(page, cardStyle, viewport) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.addInitScript((style) => {
    localStorage.setItem("patience.v1.settings", JSON.stringify({ cardStyle: style }));
  }, cardStyle);
  await page.goto("/index.html", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.body.dataset.cardStyle);
  expect(await page.evaluate(() => document.body.dataset.cardStyle)).toBe(cardStyle);
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none !important;transition:none !important}" });
  // Pile tops stay face down until the deal reaches them, and a fast test could
  // measure one before it has turned over.
  await page.evaluate(() => finishDeal());
  await settle(page);
}

/**
 * Cap-band geometry of the first text node in `selector`, in page coordinates.
 *
 * The cap band is ink-top -> baseline. A line box's own middle sits *below* it,
 * because descender space counts even when the glyphs barely use it — so
 * centring an icon on getBoundingClientRect() puts it visibly low. Ink top comes
 * from canvas TextMetrics.actualBoundingBoxAscent; the baseline comes from a
 * zero-size inline-block probe, which browsers align to the baseline exactly.
 */
async function capBand(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const cs = getComputedStyle(el);
    const font = `${cs.fontStyle} ${cs.fontVariant} ${cs.fontWeight} ${cs.fontSize} / ${cs.lineHeight} ${cs.fontFamily}`;
    const text = el.textContent.trim();

    const probe = document.createElement("span");
    probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
    el.appendChild(probe);
    const baseline = probe.getBoundingClientRect().top;
    probe.remove();

    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = font;
    const m = ctx.measureText(text);
    const inkTop = baseline - m.actualBoundingBoxAscent;
    return { inkTop, baseline, middle: (inkTop + baseline) / 2 };
  }, selector);
}

/** Open the settings sheet and wait for its slide-in transition to finish. */
async function openSheet(page) {
  await page.click("#btnMenu");
  await settle(page);
}

/** Open the stats page (reachable only through the sheet) and let it settle. */
async function openStats(page) {
  await openSheet(page);
  await page.click("#btnStats");
  await settle(page);
}

async function centreY(page, selector) {
  const box = await page.locator(selector).boundingBox();
  return box.y + box.height / 2;
}

const PHONE = VIEWPORTS[0], TABLET = VIEWPORTS[2];

// WKWebView resizes its root canvas before the body's 100dvh paint has always
// settled. If the root stays transparent, iOS can fill that brief gap with a
// cached canvas colour from the previously selected card style. Keep the root
// opaque in the active theme through both directions of an orientation change.
for (const cardStyle of STYLES) {
  test(`${cardStyle} — the viewport backing stays themed while rotating`, async ({ page }) => {
    await load(page, cardStyle, PHONE);

    const sampleBacking = () => page.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.backgroundColor = "var(--felt-deep)";
      document.body.appendChild(probe);
      const expected = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return {
        root: getComputedStyle(document.documentElement).backgroundColor,
        expected,
        cardStyle: document.body.dataset.cardStyle
      };
    });
    const samples = [await sampleBacking()];

    await page.setViewportSize({ width: VIEWPORTS[1].width, height: VIEWPORTS[1].height });
    for (let frame = 0; frame < 4; frame++) {
      await page.evaluate(() => new Promise(requestAnimationFrame));
      samples.push(await sampleBacking());
    }

    await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
    for (let frame = 0; frame < 4; frame++) {
      await page.evaluate(() => new Promise(requestAnimationFrame));
      samples.push(await sampleBacking());
    }

    for (const sample of samples) {
      expect(sample.cardStyle).toBe(cardStyle);
      expect(sample.root).toBe(sample.expected);
    }
  });
}

// The bug this suite exists to prevent: a theme-scoped rule out-ranks the tablet
// media block by selector shape alone, so the iPad silently renders phone-sized
// titles. Assert the *intent* — tablets get bigger titles — in both themes.
for (const cardStyle of STYLES) {
  for (const [selector, open] of [["#sheet h3", openSheet], ["#statsPage h2", openStats]]) {
    test(`${cardStyle} — ${selector} is larger on tablet than on phone`, async ({ page }) => {
      const size = async (viewport) => {
        await load(page, cardStyle, viewport);
        await open(page);
        return page.evaluate(sel => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize), selector);
      };
      const phone = await size(PHONE);
      const tablet = await size(TABLET);
      expect(tablet).toBeGreaterThan(phone * 1.25);
    });
  }
}

// The same bug, one breakpoint over. Classic's phone-landscape block sets
// --type-display on `body[data-card-style="original"]`, which out-ranks the
// tablet-landscape block's plain `body` — so a tablet held horizontally drew
// the marquee at the phone's size, and the HUD chips at the theme block's own
// default. Vintage restates its values and escaped it, so this is Classic's.
//
// Compared within an orientation, and at a slimmer margin than the 1.2x this
// once asserted. Both are consequences of the HUD now being sized by measuring
// the row it got: phone portrait gives the marquee a row to itself, while an
// iPad portrait is wide enough to seat the marquee and the stat line together —
// so the phone's title legitimately closes much of the gap. Comparing across
// orientations was only meaningful while the sizes were fixed per breakpoint.
// The bug itself produces a ratio of 1.0, so 1.1 still catches it.
for (const [what, selector] of [["marquee", ".brand"], ["HUD chips", ".chip b"]]) {
  for (const [orientation, phone, tablet] of
       [["portrait", VIEWPORTS[0], VIEWPORTS[2]], ["landscape", VIEWPORTS[1], VIEWPORTS[3]]]) {
    test(`original — the ${what} is larger on a ${orientation} tablet than on a phone`, async ({ page }) => {
      const size = async (viewport) => {
        await load(page, "original", viewport);
        return page.evaluate(
          sel => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize), selector);
      };
      expect(await size(tablet)).toBeGreaterThan(await size(phone) * 1.1);
    });
  }
}

// Sizing the marquee up fails *quietly*: the HUD is nowrap, so the title does
// not overflow — its own text wraps to a second line and doubles the HUD's
// height instead. Nothing else in this suite would notice.
for (const cardStyle of STYLES) {
  for (const viewport of VIEWPORTS) {
    test(`${cardStyle} — ${viewport.name} — the marquee stays on one line`, async ({ page }) => {
      await load(page, cardStyle, viewport);
      const brand = await page.evaluate(() => {
        const el = document.querySelector(".brand");
        const fontSize = parseFloat(getComputedStyle(el).fontSize);
        return { fontSize, height: el.getBoundingClientRect().height };
      });
      // One line box is ~1.2x the font size; two would be ~2.4x.
      expect(brand.height).toBeLessThan(brand.fontSize * 1.7);
    });
  }
}

// Phone landscape sizes the HUD type by measuring the row it actually got —
// the safe-area insets and the control rail eat a width no CSS length can name,
// so the type ships small enough to always fit and --hud-fit spends the rest.
// The failure to guard against is spending too much: the marquee and the chips
// are one nowrap row, and if the fit overshoots they collide.
for (const cardStyle of STYLES) {
  for (const viewport of VIEWPORTS) {
    const testSharedHudRow = viewport.width > viewport.height ? test : test.skip;
    testSharedHudRow(`${cardStyle} — ${viewport.name} — the HUD fills its row without colliding`, async ({ page }) => {
      await load(page, cardStyle, viewport);
      const hud = await page.evaluate(() => {
        const el = document.querySelector("#hud"), cs = getComputedStyle(el);
        const brand = el.querySelector(".brand").getBoundingClientRect();
        const chips = el.querySelector(".chips").getBoundingClientRect();
        return {
          fit: document.body.style.getPropertyValue("--hud-fit"),
          clearance: chips.left - brand.right,
          gap: parseFloat(cs.columnGap) || 0,
          used: (brand.width + chips.width) /
            (el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))
        };
      });
      // Every screen is fitted — measuring each against its own row is what
      // keeps a tablet ahead of a phone without hand-tuned sizes per breakpoint.
      expect(hud.fit).not.toBe("");
      expect(hud.clearance).toBeGreaterThanOrEqual(hud.gap - 0.5);
      // A shared row that uses half its width is type left on the table.
      expect(hud.used).toBeGreaterThan(0.8);
    });
  }
}

for (const cardStyle of STYLES) {
  for (const viewport of VIEWPORTS) {
    test.describe(`${cardStyle} — ${viewport.name}`, () => {
      const testLandscape = viewport.width > viewport.height ? test : test.skip;
      const testClassic = cardStyle === "original" ? test : test.skip;

      test.beforeEach(async ({ page }) => { await load(page, cardStyle, viewport) });

      test("recovery dialogs fit the viewport and omit the win scorecard", async ({ page }) => {
        for (const mode of ["stuck", "draw-one"]) {
          await page.evaluate((nextMode) => {
            closeOverlayDialog(false);
            if (nextMode === "stuck") showStuck(); else showDrawOneOffer();
          }, mode);
          await page.waitForTimeout(250);
          const dialog = await page.evaluate(() => {
            const panel = document.getElementById("winPanel");
            const box = panel.getBoundingClientRect();
            return {
              mode: panel.dataset.mode,
              top: box.top,
              bottom: box.bottom,
              left: box.left,
              right: box.right,
              statDisplay: getComputedStyle(panel.querySelector(".statgrid")).display,
              overflow: panel.scrollHeight - panel.clientHeight
            };
          });
          expect(dialog.mode).toBe(mode);
          expect(dialog.top).toBeGreaterThanOrEqual(0);
          expect(dialog.left).toBeGreaterThanOrEqual(0);
          expect(dialog.bottom).toBeLessThanOrEqual(viewport.height);
          expect(dialog.right).toBeLessThanOrEqual(viewport.width);
          expect(dialog.statDisplay).toBe("none");
          expect(dialog.overflow).toBeLessThanOrEqual(1);
        }
      });

      test("win dialog and every action fit without scrolling", async ({ page }) => {
        await page.evaluate(() => {
          Object.assign(stats,{ wins:100, streak:10, freezes:1, winsToward:0 });
          showWin({
            firstWinToday:false,
            dailyMilestone:10,
            lifetimeMilestone:100,
            bestT:true,
            bestM:true,
            earned:true,
            usedFreeze:0
          });
        });
        await page.waitForTimeout(250);
        const dialog = await page.evaluate(() => {
          const panel = document.getElementById("winPanel");
          const box = panel.getBoundingClientRect();
          const actions = [...panel.querySelectorAll(".dialog-action")];
          return {
            top:box.top,
            bottom:box.bottom,
            height:box.height,
            overflow:panel.scrollHeight-panel.clientHeight,
            scoreBorders:[
              getComputedStyle(panel.querySelector(".statgrid")).borderTopWidth,
              getComputedStyle(panel.querySelector(".statgrid")).borderBottomWidth
            ],
            badgePunctuation:[...panel.querySelectorAll(".badge")].map((badge) =>
              getComputedStyle(badge,"::after").content
            ),
            actions:actions.map((action) => {
              const actionBox = action.getBoundingClientRect();
              return {
                label:action.textContent,
                top:actionBox.top,
                bottom:actionBox.bottom,
                radius:parseFloat(getComputedStyle(action).borderRadius)
              };
            })
          };
        });
        expect(dialog.top).toBeGreaterThanOrEqual(0);
        expect(dialog.bottom).toBeLessThanOrEqual(viewport.height);
        expect(dialog.overflow).toBeLessThanOrEqual(1);
        const compactHeightRatio = viewport.width > viewport.height ? 0.87 : 0.5;
        expect(dialog.height).toBeLessThanOrEqual(viewport.height * compactHeightRatio);
        expect(dialog.scoreBorders).toEqual(["0px","0px"]);
        expect(dialog.badgePunctuation).toEqual(['","','","','","',"none"]);
        expect(dialog.actions.map(({ label }) => label)).toEqual([
          "New deal","Restart deal","Admire the cascade."
        ]);
        for(const action of dialog.actions){
          expect(action.top).toBeGreaterThanOrEqual(0);
          expect(action.bottom).toBeLessThanOrEqual(viewport.height);
          expect(action.radius).toBeGreaterThan(action.bottom-action.top);
        }
      });

      test("outcome and recovery dialogs use centered, equal pill actions", async ({ page }) => {
        for (const mode of ["win","stuck","draw-one"]) {
          await page.evaluate((nextMode) => {
            closeOverlayDialog(false);
            if(nextMode==="stuck") showStuck();
            else if(nextMode==="draw-one") showDrawOneOffer();
            else showWin({
              firstWinToday:false,
              dailyMilestone:0,
              lifetimeMilestone:0,
              bestT:false,
              bestM:false,
              earned:false,
              usedFreeze:0
            });
          },mode);
          await page.waitForTimeout(100);
          const styles = await page.evaluate(() => {
            const panel = document.getElementById("winPanel");
            const actions = panel.querySelector(".dialog-actions");
            const visibleActions = [...actions.children]
              .filter((button) => getComputedStyle(button).display!=="none");
            return {
              textAlign:getComputedStyle(panel).textAlign,
              alignItems:getComputedStyle(actions).alignItems,
              justifyContent:getComputedStyle(actions).justifyContent,
              direction:getComputedStyle(actions).flexDirection,
              buttons:visibleActions.map((button) => {
                const box = button.getBoundingClientRect();
                const range = document.createRange();
                range.selectNodeContents(button);
                return {
                  label:button.textContent,
                  top:box.top,
                  width:box.width,
                  height:box.height,
                  radius:parseFloat(getComputedStyle(button).borderRadius),
                  lineCount:range.getClientRects().length
                };
              })
            };
          });
          expect(styles.textAlign).toBe("center");
          expect(styles.alignItems).toBe("center");
          expect(styles.justifyContent).toBe("center");
          expect(styles.buttons.every(({ radius }) => radius > 100)).toBe(true);
          if(mode==="stuck"){
            expect(styles.buttons.map(({ label }) => label)).toEqual([
              "Restart deal","Go back and undo","New deal"
            ]);
          }
          if(viewport.width>=700 && viewport.height>=600){
            expect(styles.direction).toBe("column");
            const widths = styles.buttons.map(({ width }) => width);
            const heights = styles.buttons.map(({ height }) => height);
            expect(Math.max(...widths)-Math.min(...widths),
              `${mode} actions have equal widths`).toBeLessThanOrEqual(0.1);
            expect(Math.max(...heights)-Math.min(...heights),
              `${mode} actions have equal heights`).toBeLessThanOrEqual(0.1);
            expect(styles.buttons.every(({ lineCount }) => lineCount===1)).toBe(true);
            expect(styles.buttons.slice(1).every((button,index) =>
              button.top>styles.buttons[index].top
            )).toBe(true);
          }
        }
      });

      test("close button sits on the settings title's cap band", async ({ page }) => {
        await openSheet(page);
        const band = await capBand(page, "#sheet h3");
        const button = await centreY(page, "#btnSheetClose");
        expect(Math.abs(button - band.middle)).toBeLessThanOrEqual(3);
      });

      test("close button sits on the stats title's cap band", async ({ page }) => {
        await openSheet(page);
        await page.click("#btnStats");
        await page.waitForTimeout(500);
        const band = await capBand(page, "#statsPage h2");
        const button = await centreY(page, "#btnStatsClose");
        expect(Math.abs(button - band.middle)).toBeLessThanOrEqual(3);
      });

      test("HUD chips do not jitter as their values change", async ({ page }) => {
        const set = (time, moves, streak) => page.evaluate(([t, m, s]) => {
          document.getElementById("vTime").textContent = t;
          document.getElementById("vMoves").textContent = m;
          document.getElementById("vStreak").textContent = s;
        }, [time, moves, streak]);
        const edges = () => page.evaluate(() =>
          [...document.querySelectorAll(".chips .chip")].map(c => c.getBoundingClientRect().left));

        // Same digit count, different digits: tabular figures mean nothing moves
        // at all. This is the every-second case — the timer must not shimmy.
        await set("0:00", "0", "0");
        const zeros = await edges();
        await set("8:88", "8", "8");
        expect(await edges()).toEqual(zeros);

        // Growing to the widest realistic values may widen the chip row, but the
        // row is centred, so the drift must stay small enough to be invisible.
        await set("89:28", "8888", "8888");
        const large = await edges();
        for (let i = 0; i < zeros.length; i++) {
          expect(Math.abs(large[i] - zeros[i])).toBeLessThanOrEqual(8);
        }
      });

      // The longest column Klondike can build: six face-down under a complete
      // K-to-A run. That is thirteen face-up cards where the card size budgets
      // eleven reveals, so it is the one pile that can run off the bottom of a
      // landscape table — it used to clip the last card by ~5pt. It now trims
      // its own reveal to fit rather than every card in every game shrinking.
      test("a full 19-card column stays on the table", async ({ page }) => {
        const pile = await page.evaluate(() => {
          const all = [...P.stock, ...P.waste, ...P.t.flat(), ...P.f.flat()];
          const run = [];
          for (let r = 13; r >= 1; r--) run.push(all.find(c => c.suit === 0 && c.rank === r));
          const rest = all.filter(c => !run.includes(c));
          const down = rest.slice(0, 6);
          down.forEach(c => c.faceUp = false);
          run.forEach(c => c.faceUp = true);
          P.t = [[...down, ...run], [], [], [], [], [], []];
          P.f = [[], [], [], []];
          P.waste = [];
          P.stock = rest.slice(6);
          P.stock.forEach(c => c.faceUp = false);
          layout();

          const gaps = [];
          for (let i = 1; i < P.t[0].length; i++) {
            if (P.t[0][i - 1].faceUp) gaps.push(P.t[0][i].y - P.t[0][i - 1].y);
          }
          const last = P.t[0][P.t[0].length - 1];
          return {
            cards: P.t[0].length,
            bottom: last.y + G.ch,
            boardHeight: document.getElementById("board").getBoundingClientRect().height,
            reveal: Math.min(...gaps) / G.ch,
            floor: G.minFaceUpReveal
          };
        });
        expect(pile.cards).toBe(19);
        expect(pile.bottom).toBeLessThanOrEqual(pile.boardHeight);
        // Compressing is only allowed to borrow a few percent of the reveal —
        // below that the rank indices of covered cards start to disappear.
        expect(pile.reveal).toBeGreaterThanOrEqual(pile.floor * 0.9);
      });

      test("nothing overflows horizontally", async ({ page }) => {
        const overflow = await page.evaluate(() => ({
          body: document.body.scrollWidth - document.documentElement.clientWidth,
          docEl: document.documentElement.scrollWidth - document.documentElement.clientWidth
        }));
        expect(overflow.body).toBeLessThanOrEqual(1);
        expect(overflow.docEl).toBeLessThanOrEqual(1);

        // For the sheet, compare real content boxes rather than scrollWidth: the
        // sticky header's backdrop is a deliberately full-bleed ::before, which
        // inflates scrollWidth without being visible (overflow-x is hidden).
        await openSheet(page);
        const spills = await page.evaluate(() => {
          const s = document.getElementById("sheet");
          const box = s.getBoundingClientRect();
          return [...s.querySelectorAll("*")]
            .filter(e => {
              const r = e.getBoundingClientRect();
              return r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5);
            })
            .map(e => e.tagName + "." + (e.className || e.id));
        });
        expect(spills).toEqual([]);
      });

      test("sheet header stays pinned and opaque when scrolled", async ({ page }) => {
        await page.click("#btnMenu");
        await page.waitForTimeout(400);
        const before = await page.locator(".pinned-header").boundingBox();
        await page.evaluate(() => { document.getElementById("sheet").scrollTop = 420 });
        await page.waitForTimeout(150);
        const after = await page.locator(".pinned-header").boundingBox();

        // Header must not have scrolled away with the content.
        expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);

        // …and a row must actually have moved underneath it, or the assertion above
        // proves nothing (a short sheet cannot scroll).
        const scrolled = await page.evaluate(() => document.getElementById("sheet").scrollTop);
        expect(scrolled).toBeGreaterThan(0);

        // The backdrop is a full-bleed ::before; it must be painted (non-transparent)
        // so rows do not show through the sticky header.
        const backdrop = await page.evaluate(() => {
          const cs = getComputedStyle(document.querySelector(".pinned-header"), "::before");
          return { background: cs.backgroundColor, width: parseFloat(cs.width) };
        });
        expect(backdrop.background).not.toBe("rgba(0, 0, 0, 0)");
        expect(backdrop.width).toBeGreaterThan(0);
      });

      test("every foundation and tableau slot is on screen after a deal", async ({ page }) => {
        const offenders = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const vh = document.documentElement.clientHeight;
          const bad = [];
          for (const ph of document.querySelectorAll("#board .ph")) {
            const r = ph.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) { bad.push([ph.dataset.slot, "zero size"]); continue }
            if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) {
              bad.push([ph.dataset.slot, `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} in ${vw}x${vh}`]);
            }
          }
          return bad;
        });
        expect(offenders).toEqual([]);
      });

      // The landscape arrangement puts the foundations and the stock in side
      // rails flanking the seven tableau columns. If a rail sits one plain
      // `gap` away it reads as an eighth and ninth column, which is what
      // happened on tablets: the nine columns filled the width exactly, so the
      // outward nudge had no slack to use and silently collapsed to zero.
      testLandscape("side rails stand clear of the tableau in landscape", async ({ page }) => {
        const lanes = await page.evaluate(() => {
          const { cw, gap, slotPos, xs } = G;
          return {
            gap,
            left: xs(0) - (slotPos.f0[0] + cw),          // foundations -> tableau
            right: slotPos.stock[0] - (xs(6) + cw)        // tableau -> stock
          };
        });
        // Comfortably wider than the gap between two tableau columns, and
        // symmetric. 2.5x is below what every device produces (phones ~2.9x,
        // tablets ~3.7x) so this pins the intent without pinning the ratio.
        expect(lanes.left).toBeGreaterThan(lanes.gap * 2.5);
        expect(lanes.right).toBeGreaterThan(lanes.gap * 2.5);
        expect(Math.abs(lanes.left - lanes.right)).toBeLessThan(1);
      });

      testLandscape("landscape tableau columns keep only a minimal gap", async ({ page }) => {
        const spacing = await page.evaluate(() => {
          return { card: G.cw, gap: G.xs(1) - G.xs(0) - G.cw, baseGap: G.gap };
        });

        expect(spacing.gap).toBeLessThanOrEqual(spacing.baseGap + 0.5);
        expect(spacing.gap).toBeLessThanOrEqual(spacing.card * 0.1);
      });

      testClassic("Classic indices stay legible and horizontal in compact card fans", async ({ page }) => {
        const fit = await page.evaluate(() => {
          settings.draw3 = true;
          for (const el of els.values()) {
            el.style.transition = "none";
            el.querySelector(".in").style.transition = "none";
          }
          const wideRanks = [
            cards.find(c => c.rank === 10),
            cards.find(c => c.rank === 12)
          ];
          const top = cards.find(c => !wideRanks.includes(c));
          for (const q of [P.stock, P.waste, ...P.t, ...P.f]) {
            for (const card of [...wideRanks, top]) {
              const at = q.indexOf(card);
              if (at >= 0) q.splice(at, 1);
            }
          }
          P.waste.push(...wideRanks, top);
          for (const card of P.waste) card.faceUp = true;
          layout();

          const measurements = wideRanks.map(card => {
            const cardBox = els.get(card.id).getBoundingClientRect();
            const rank = els.get(card.id).querySelector(".ix i");
            const suit = els.get(card.id).querySelector(".ix b span");
            const rankBox = rank.getBoundingClientRect();
            const suitBox = suit.getBoundingClientRect();
            const transform = getComputedStyle(rank).transform;
            return { cardBox, rankBox, suitBox, scaleX: transform === "none" ? 1 : new DOMMatrix(transform).a };
          });
          const nextCards = P.waste.slice(1).map(card => els.get(card.id).getBoundingClientRect());
          const fontSize = parseFloat(getComputedStyle(els.get(wideRanks[0].id).querySelector(".ix")).fontSize);
          const result = {
            ratio: fontSize / G.cw,
            cardWidth: G.cw,
            fanFloor: G.landscape ? null : G.cw * 0.425,
            fanCeiling: G.landscape ? null : G.cw * 0.435,
            rankWidths: measurements.map(({ rankBox }) => rankBox.width),
            suitCentreOffsets: measurements.map(({ rankBox, suitBox }) =>
              Math.abs((suitBox.top + suitBox.height / 2) - (rankBox.top + rankBox.height / 2))),
            suitLeftClearances: measurements.map(({ rankBox, suitBox }) => suitBox.left - rankBox.right),
            rankScales: measurements.map(({ scaleX }) => scaleX),
            fanRankClearances: nextCards.map((box, i) => G.landscape
              ? box.top - measurements[i].rankBox.bottom
              : box.left - measurements[i].rankBox.right),
            fanVisibleRankRatios: nextCards.map((box, i) => G.landscape
              ? 1
              : 1 - Math.max(0, measurements[i].rankBox.right - box.left) / measurements[i].rankBox.width),
            fanSteps: nextCards.map((box, i) => G.landscape
              ? box.top - measurements[i].cardBox.top
              : box.left - measurements[i].cardBox.left)
          };

          const run = [];
          for (let rank = 13; rank >= 1; rank--) run.push(cards.find(c => c.suit === 0 && c.rank === rank));
          const rest = cards.filter(c => !run.includes(c));
          const down = rest.slice(0, 6);
          down.forEach(card => card.faceUp = false);
          run.forEach(card => card.faceUp = true);
          P.t = [[...down, ...run], [], [], [], [], [], []];
          P.f = [[], [], [], []];
          P.waste = [];
          P.stock = rest.slice(6);
          layout();
          const queen = run.find(card => card.rank === 12);
          const belowQueen = run[run.indexOf(queen) + 1];
          const queenRank = els.get(queen.id).querySelector(".ix i").getBoundingClientRect();
          const belowQueenBox = els.get(belowQueen.id).getBoundingClientRect();
          result.tableauQueenClearance = belowQueenBox.top - queenRank.bottom;
          result.tableauClearanceFloor = G.cw * -0.01;
          return result;
        });

        expect(fit.ratio).toBeGreaterThanOrEqual(0.52);
        // Only the 10 is drawn narrower; the Queen keeps its natural width.
        expect(fit.rankScales[0], JSON.stringify(fit)).toBeCloseTo(0.88, 3);
        expect(fit.rankScales[1], JSON.stringify(fit)).toBe(1);
        expect(Math.max(...fit.suitCentreOffsets), JSON.stringify(fit)).toBeLessThan(fit.cardWidth * 0.08);
        // The enlarged suit may sit close to 10, but their painted boxes must
        // remain separate in every engine and viewport.
        expect(Math.min(...fit.suitLeftClearances), JSON.stringify(fit)).toBeGreaterThan(0);
        if (fit.fanCeiling !== null) {
          expect(Math.min(...fit.fanSteps), JSON.stringify(fit)).toBeGreaterThanOrEqual(fit.fanFloor);
          expect(Math.max(...fit.fanSteps), JSON.stringify(fit)).toBeLessThanOrEqual(fit.fanCeiling);
        }
        // The compact horizontal waste fan may cover part of the 10's second
        // digit. Most of each wide rank stays exposed, enough to distinguish
        // 10 and Q without shrinking either one.
        expect(Math.min(...fit.fanVisibleRankRatios), JSON.stringify(fit))
          .toBeGreaterThanOrEqual(0.65);
        expect(fit.tableauQueenClearance, JSON.stringify(fit)).toBeGreaterThanOrEqual(fit.tableauClearanceFloor);
      });

      testClassic("Classic corner suits share one center line at every rank", async ({ page }) => {
        const centers = await page.evaluate(() => cards.map(card => {
          const element = els.get(card.id);
          element.classList.remove("down");
          const suit = element.querySelector(".ix b span").getBoundingClientRect();
          const index = element.querySelector(".ix").getBoundingClientRect();
          return { rank: card.rank, suit: card.suit, center: index.right - suit.left - suit.width / 2 };
        }));
        const values = centers.map(({ center }) => center);
        expect(Math.max(...values) - Math.min(...values), JSON.stringify(centers)).toBeLessThanOrEqual(0.25);
      });

      testClassic("Classic suit symbols expose comparable optical bounds", async ({ page, browserName }) => {
        const metrics = await page.evaluate(() => {
          const context = document.createElement("canvas").getContext("2d");
          const ink = element => {
            const style = getComputedStyle(element);
            context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const measure = context.measureText(element.textContent);
            const transform = style.transform === "none" ? new DOMMatrix() : new DOMMatrix(style.transform);
            return {
              glyph: element.textContent,
              font: context.font,
              width: (measure.actualBoundingBoxLeft + measure.actualBoundingBoxRight) * transform.a,
              height: (measure.actualBoundingBoxAscent + measure.actualBoundingBoxDescent) * transform.d
            };
          };
          const rankCard = cards.find(card => card.rank === 8);
          const rank = ink(els.get(rankCard.id).querySelector(".ix i"));
          const suits = SUITS.map((glyph, suit) => {
            const card = cards.find(candidate => candidate.suit === suit);
            const cardElement = els.get(card.id);
            cardElement.classList.remove("down");
            const symbol = cardElement.querySelector(".ix b span");
            const symbolBox = symbol.getBoundingClientRect();
            const indexBox = symbol.closest(".ix").getBoundingClientRect();
            return {
              ...ink(symbol),
              centerFromRight: indexBox.right - (symbolBox.left + symbolBox.width / 2)
            };
          });
          return { rank, suits };
        });
        const opticalRatios = metrics.suits.map(suit => suit.height / metrics.rank.height);
        expect(Math.max(...opticalRatios) - Math.min(...opticalRatios), JSON.stringify(metrics))
          .toBeLessThanOrEqual(0.02);
        // WebKit is the shipped iOS engine. Chromium falls back to a serif with
        // slightly shorter figures.
        const opticalBand = browserName === "webkit" ? [0.89, 0.95] : [0.89, 1.05];
        expect(Math.min(...opticalRatios), JSON.stringify(metrics)).toBeGreaterThanOrEqual(opticalBand[0]);
        expect(Math.max(...opticalRatios), JSON.stringify(metrics)).toBeLessThanOrEqual(opticalBand[1]);
        // Evened out, no suit may look much narrower than another. The factors
        // are tuned to the glyphs that ship on iOS.
        if (browserName === "webkit") {
          const widths = metrics.suits.map(suit => suit.width);
          expect(Math.max(...widths) / Math.min(...widths), JSON.stringify(metrics)).toBeLessThanOrEqual(1.15);
        }
        const suitCenters = metrics.suits.map(suit => suit.centerFromRight);
        expect(Math.max(...suitCenters) - Math.min(...suitCenters), JSON.stringify(metrics))
          .toBeLessThanOrEqual(0.25);

        const tenClearances = await page.evaluate(() => cards
          .filter(card => card.rank === 10)
          .map(card => {
            const element = els.get(card.id);
            element.classList.remove("down");
            const rank = element.querySelector(".ix i").getBoundingClientRect();
            const suit = element.querySelector(".ix b span").getBoundingClientRect();
            return suit.left - rank.right;
          }));
        expect(Math.min(...tenClearances), JSON.stringify({ metrics, tenClearances }))
          .toBeGreaterThan(0);
      });

      // A King-to-2 run on a bare column. Upright phones have the room to show it
      // at the preferred reveal; elsewhere it may compress, but only to the floor.
      test("a King-to-2 column fits above the bottom of the table", async ({ page }) => {
        const run = await page.evaluate(() => {
          const pile = [];
          for (let rank = 13; rank >= 2; rank--) pile.push(cards.find(c => c.suit === 0 && c.rank === rank));
          const rest = cards.filter(c => !pile.includes(c));
          rest.forEach(c => c.faceUp = false);
          pile.forEach(c => c.faceUp = true);
          P.t = [pile, [], [], [], [], [], []];
          P.f = [[], [], [], []];
          P.waste = [];
          P.stock = rest;
          layout();
          return {
            bottom: pile.at(-1).y + G.ch,
            reveal: (pile[1].y - pile[0].y) / G.ch,
            floor: G.minFaceUpReveal,
            preferred: G.preferredFaceUpReveal,
            boardHeight: G.bh
          };
        });
        expect(run.bottom).toBeLessThanOrEqual(run.boardHeight - 4);
        expect(run.reveal).toBeGreaterThanOrEqual(run.floor - 0.0001);
        if (viewport.name === "iPhone portrait") expect(run.reveal).toBeCloseTo(run.preferred, 4);
      });

      testClassic("Classic corner marks keep clear of the next card in a column", async ({ page }, testInfo) => {
        const marks = await page.evaluate(() => {
          const context = document.createElement("canvas").getContext("2d");
          // Painted bounds, from the text's own baseline.
          const ink = (element, optical) => {
            const style = getComputedStyle(element);
            context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const measure = context.measureText(element.textContent);
            const box = element.getBoundingClientRect();
            const probe = document.createElement("span");
            probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
            element.appendChild(probe);
            const baseline = probe.getBoundingClientRect().top;
            probe.remove();
            const bottom = baseline + measure.actualBoundingBoxDescent * optical;
            return { top: baseline - measure.actualBoundingBoxAscent * optical, bottom, box };
          };
          const pile = [];
          for (let rank = 13; rank >= 2; rank--) pile.push(cards.find(c => c.suit === (rank % 2 ? 0 : 3) && c.rank === rank));
          const rest = cards.filter(c => !pile.includes(c));
          for (const el of els.values()) {
            el.style.transition = "none";
            el.querySelector(".in").style.transition = "none";
          }
          rest.forEach(c => c.faceUp = false);
          pile.forEach(c => c.faceUp = true);
          P.t = [pile, [], [], [], [], [], []];
          P.f = [[], [], [], []];
          P.waste = [];
          P.stock = rest;
          layout();
          for (const c of cards) els.get(c.id).classList.toggle("down", !c.faceUp);
          return pile.slice(0, -1).map((card, i) => {
            const el = els.get(card.id), next = els.get(pile[i + 1].id).getBoundingClientRect().top;
            const suit = el.querySelector(".ix b span");
            const scale = new DOMMatrix(getComputedStyle(suit).transform).d;
            const rankInk = ink(el.querySelector(".ix i"), 1), suitInk = ink(suit, scale);
            return {
              rank: card.rank,
              rankTop: (rankInk.top - el.getBoundingClientRect().top) / G.cw,
              rankClear: (next - rankInk.bottom) / G.cw,
              suitClear: (next - suitInk.bottom) / G.cw,
              compressed: (pile[1].y - pile[0].y) / G.ch < G.preferredFaceUpReveal - 0.001
            };
          });
        });
        await page.screenshot({ path: testInfo.outputPath("classic-king-to-2.png") });
        const detail = JSON.stringify(marks);
        for (const mark of marks) {
          expect(mark.rankTop, detail).toBeGreaterThanOrEqual(0.005);
          expect(mark.suitClear, detail).toBeGreaterThanOrEqual(mark.compressed ? 0.01 : 0.05);
          // A compressed column may lay the next card against the tail of J or Q.
          if (!mark.compressed) expect(mark.rankClear, detail).toBeGreaterThanOrEqual(0.01);
        }
      });

      testClassic("Classic court artwork stays inside the card face", async ({ page }) => {
        const measurements = await page.evaluate(() => {
          const court = cards.find(card => card.rank === 12);
          const card = els.get(court.id).getBoundingClientRect();
          const art = els.get(court.id).querySelector(".court-art").getBoundingClientRect();
          const index = els.get(court.id).querySelector(".ix").getBoundingClientRect();
          const artBox = els.get(court.id).querySelector(".mid.court").getBoundingClientRect();
          return { card, art, index, artBox };
        });
        // WebKit can place a clipped SVG edge one device subpixel outside the
        // parent rectangle even though the pixels remain clipped correctly.
        const edgeRounding = 0.125;
        expect(measurements.art.left).toBeGreaterThanOrEqual(measurements.card.left - edgeRounding);
        expect(measurements.art.right).toBeLessThanOrEqual(measurements.card.right + edgeRounding);
        expect(measurements.art.top).toBeGreaterThan(measurements.card.top);
        expect(measurements.art.bottom).toBeLessThanOrEqual(measurements.card.bottom + edgeRounding);
        expect(measurements.art.height).toBeGreaterThan(measurements.card.height * 0.65);
        expect(measurements.artBox.top - measurements.index.bottom)
          .toBeGreaterThanOrEqual(measurements.card.width * 0.04);
      });
    });
  }
}
