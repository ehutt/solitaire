# Better Solitaire

- This is a Capacitor iOS app whose UI and game logic live primarily in `www/index.html`.
- Edit files under `www/`, not the generated copy under `ios/App/App/public/`; run `npm run sync` after web changes.
- Native iOS configuration lives under `ios/App/App/`. Build from `ios/App/App.xcodeproj` with the `App` scheme.
- Preserve the app's saved game/settings when diagnosing issues; do not clear simulator or WebView data unless explicitly asked.
- Verify UI changes in both portrait and landscape on an iPhone simulator. Landscape must account for safe-area/notch insets, the side control rail, and unusually long tableau piles.
- Simulator screenshots taken while landscape may be stored with portrait pixel orientation; rotate the image for inspection rather than mistaking that for an app-layout bug.
- A successful JavaScript parse does not catch runtime layout errors. After changes, launch the app and confirm a full deal renders, New starts another deal, and controls remain responsive.

## CSS architecture

**A component rule never appears inside a theme block or a media query.**
Components read `var(--token)`. Themes set token *values*. Breakpoints set token
*values*. One declaration per property per component — so there is nothing for a
stray selector to out-rank.

- Tokens are declared in three places only: `:root` (defaults), `body` (defaults
  that derive from themed palette variables), and `body[data-card-style="…"]`
  (a theme's values). Breakpoints restate them on `body`; where a breakpoint must
  beat both themes, it uses `body[data-card-style]`, which ties them on
  specificity and wins on source order. A component may own a local knob
  (`--pinned-header-gap`, `--control-rail`) declared on itself.
- The families: `--type-*` (every font-size), `--face-*` (type faces by role),
  `--surface-*` and `--paper-*` (backgrounds and the ink on them), `--chrome-*`
  (ink on the felt-side chrome), `--rule` (hairlines), plus small
  component-specific ones (`--chip-ink`, `--control-ink`, `--seg-on-*`,
  `--confirm-*`, `--focus-ring`). Colour literals live only in these
  declarations.
- Classic uses Limelight for the marquee title (`--face-display`), Marcellus for
  the interface, and Apple's New York for card ranks. Its digits
  are about 38% of the card width tall. Every rank keeps its natural width except
  the 10, which is drawn at 88% width and full height so it stays clear of its
  suit. J and Q are drawn at .85em so their tails clear the card below. Non-Apple platforms
  fall back through `ui-serif`, Iowan Old Style, and Georgia. The bundled faces
  do not carry pip or chess glyphs, so suits and courts fall back to `--serif`.
- The portrait draw-three waste fan advances by 43% of a card width. The 10
  keeps the same height as every other New York rank; the next card may overlap
  part of its second digit, but it must remain recognizable.
- Classic centre suits are 8em (8.4em for aces), about 70% of the card width, and
  sit low so they fill the space under the index band.
- Overlapping cards carry `--card-edge`, a soft contact shadow, through the
  `fanned` class. Squared piles must not have it, or the edges add up to a halo.
- Classic corner suits are about 92% as tall as the digits and share their
  vertical center. Their .947em layout box is optically scaled 1.18, or 1.2 for
  the slightly shorter spade and club. `--suit-width` then evens out the widths,
  because the system font's diamond is narrow and its club is wide; the center
  suits use it too. Every suit is centered in the same .72em cell.
- Classic card marks use a neutral black and a deep red, set by `--ink` and
  `--red` in its theme block. Keep the black free of any blue tint.
- A King-to-2 column must fit every screen. Upright phones show it at the preferred
  reveal; sideways phones and some iPads compress it toward
  `minFaceUpReveal`, where the corner marks must stay whole. Small iPads go
  slightly below that floor, because running off the table is worse.
- Vintage ranks and suits are baked into the card images by
  `assets/build-crehore-deck.py`. Its index band ends at 154 of 522 pixels, which
  is also Vintage's preferred reveal; change them together.
- Why: theme selectors like `body[data-card-style="…"] #sheet h3` (1,1,2)
  silently out-rank a responsive block's `#sheet h3` (1,0,1). That shipped —
  the iPad rendered phone-sized sheet titles for months and nothing flagged it.
  Tokens make the whole class of bug unexpressible.
- Exceptions, each commented where it lives: card-face sizes are ratios of the
  card's own em box (`.ix`, `.mid`), and theme blocks still own their chrome's
  padding and margins.

## Verifying a UI change

- `npm test` — logic plus the stylesheet's architecture invariants.
- `npm run test:layout` — Playwright. Asserts rendered geometry (cap-band
  alignment, overflow, sticky headers, slot visibility) and compares every
  computed style and box against `tests/computed-styles.baseline.json`, across
  2 card styles x {iPhone, iPad} x {portrait, landscape}.
- A change that alters the rendering must update that baseline in the same
  commit (`npm run snapshot:baseline`); review the JSON diff as the change.
- `node scripts/compare-to-baseline.mjs <other-www-dir> [chromium|webkit]`
  renders two checkouts side by side and lists every difference — the cheapest
  way to prove a refactor changed nothing. WebKit is the engine iOS ships.
