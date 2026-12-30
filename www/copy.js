/* global module */
(function installCopy(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SolitaireCopy = api;
})(typeof globalThis === "object" ? globalThis : this, function createCopy() {
  "use strict";

  const text = Object.freeze({
    brandTitle: "Better Solitaire",
    time: "Time",
    moves: "Moves",
    streak: "Streak",
    deal: "Deal",
    hint: "Hint",
    undo: "Undo",
    winFallbackTitle: "You won!",
    winFallbackSubtitle: "Beautifully played.",
    scoreTime: "time",
    scoreMoves: "moves",
    scoreStreak: "streak",
    newDeal: "New deal",
    restartDeal: "Restart deal",
    admireCascade: "Admire the cascade.",
    newDealDescription: "Different shuffle. Ends the current game.",
    restartDealDescription: "Same shuffle, from the beginning.",
    settingsTitle: "Game Settings",
    tableSection: "Table",
    cardStyle: "Card style",
    cardStyleDescription: "Change the theme without restarting your deal",
    classic: "Classic",
    vintage: "Vintage",
    draw: "Draw",
    drawDescription: "Cards drawn from the stock at a time",
    one: "One",
    three: "Three",
    playSection: "Play",
    autoMove: "Auto-move",
    autoMoveDescription: "Send exposed cards to the foundation automatically",
    on: "On",
    off: "Off",
    soundSection: "Sound",
    shuffleSound: "Shuffle sound",
    shuffleSoundDescription: "Plays when a new deal starts.",
    muted: "Muted",
    shuffleVolume: "Shuffle volume",
    playInSilentMode: "Play in silent mode",
    playInSilentModeDescription: "Hear the shuffle even when your device is silenced",
    haptics: "Haptics",
    hapticsDescription: "Vibration feedback for moves and wins",
    dealSection: "Deal",
    dealMix: "Deal mix",
    random: "Random",
    winnable: "Winnable",
    restartThisDeal: "Restart this deal",
    restartThisDealDescription: "Same shuffle, from the top",
    restart: "Restart",
    recordSection: "Record",
    yourRecord: "Your record",
    detailedStats: "View detailed stats",
    settingsNote:
      "Better Solitaire. No ads, ever. ♣︎<br>Win daily to grow your streak.<br>Every 10 wins earns a streak freeze (maximum 3).<br>Your first undo each game is free; after that, undos count as a move.",
    statsTitle: "Player Stats",
    drawOne: "Draw One",
    drawThree: "Draw Three",
    drawFromStock: "Draw from the stock",
    recycleStock: "Tap the empty slot to recycle ↻",
    noUsefulMoves: "No useful moves left",
    noMoves: "No moves left",
    goBackAndUndo: "Go back and undo",
    buriedCard: "A playable card is buried",
    buriedCardDescription: "Switch to draw one to reach the card without restarting this deal.",
    switchToDrawOne: "Switch to draw one",
    keepDrawThree: "Keep draw three",
    switchedToDrawOne: "Switched to draw one",
    bestTime: "Best time",
    fewestMoves: "Fewest moves",
    newBestTime: "New best time!",
    newFewestMoves: "Fewest moves yet!",
    freezeEarned: "Streak freeze earned",
    streakSecured: "Your streak is secured.",
    gamesWon: "Games won",
    totalGames: "Total games",
    winRate: "Win rate",
    winningMoves: "Winning moves",
    winningTime: "Winning time",
    shortest: "Shortest",
    longest: "Longest",
    average: "Average",
    cleanWins: "Clean wins",
    withoutUndo: "Without undo",
    withoutHints: "Without hints",
    consecutiveWins: "Consecutive wins",
    current: "Current",
    currentStreak: "current streak",
    streakFreezes: "streak freezes",
    wins: "wins",
    played: "played",
  });

  const winPhrases = Object.freeze([
    "Beautifully played.",
    "Nicely done.",
    "Every card in its place.",
    "Solitaire, but better.",
    "The cards fell your way.",
    "Well played.",
    "Not a card out of place.",
    "That one came together.",
    "All cards accounted for.",
    "You played your cards right.",
    "No cards left behind.",
    "No card left unturned.",
    "Aces in their places.",
  ]);

  function apply(document) {
    for (const element of document.querySelectorAll("[data-copy]")) {
      element.textContent = text[element.dataset.copy];
    }
    for (const element of document.querySelectorAll("[data-copy-prefix]")) {
      element.prepend(text[element.dataset.copyPrefix]);
    }
    for (const element of document.querySelectorAll("[data-copy-html]")) {
      element.innerHTML = text[element.dataset.copyHtml];
    }
  }

  function dealMixText(percent) {
    if (percent === 0) return { label: "Random", summary: "Every deal is shuffled randomly" };
    if (percent === 100)
      return { label: "Winnable", summary: "Every deal has a verified solution" };
    return {
      label: `${percent}% winnable`,
      summary: `${percent}% verified, ${100 - percent}% random`,
    };
  }

  function shuffleVolumeText(percent) {
    return `${percent}% of your device volume`;
  }

  function stuckTitle(onlyShuffles) {
    return onlyShuffles ? text.noUsefulMoves : text.noMoves;
  }

  function hintPosition(position, total) {
    return `Move ${position} of ${total}`;
  }

  function winTitle(result) {
    if (result.record === "time") return text.newBestTime;
    if (result.record === "moves") return text.newFewestMoves;
    if (result.dailyMilestone) return `${result.dailyMilestone}th win of the day!`;
    if (result.firstWinToday) return "First win of the day!";
    return text.winFallbackTitle;
  }

  // Draws a random phrase the player has not seen since the last full pass
  // through the catalog. Independent random picks have no memory, so one in
  // thirteen wins would repeat the phrase before it. `seen` lists phrases by
  // text, oldest first, so editing the catalog cannot misread saved history.
  function nextWinPhrase(seen, random = Math.random) {
    let shown = seen.filter((phrase) => winPhrases.includes(phrase));
    let choices = winPhrases.filter((phrase) => !shown.includes(phrase));
    if (!choices.length) {
      // Start a new pass, holding back only the phrase just shown.
      shown = shown.slice(-1);
      choices = winPhrases.filter((phrase) => !shown.includes(phrase));
    }
    const phrase = choices[Math.floor(random() * choices.length)];
    return { phrase, seen: [...shown, phrase] };
  }

  function cardStyleToast(cardStyle) {
    return `${cardStyle === "original" ? text.classic : text.vintage} cards`;
  }

  function winCount(count) {
    return `${count} wins`;
  }

  function freezeProtection(count) {
    return `${count} freeze${count === 1 ? "" : "s"} protected your streak.`;
  }

  function freezeProgress(count, winsRemaining) {
    return `${count} freeze${count === 1 ? "" : "s"} • next in ${winsRemaining} win${winsRemaining === 1 ? "" : "s"}.`;
  }

  function freezeCap() {
    return "3 freezes.";
  }

  function nextDealToast(label) {
    return `Next deal: ${label.toLowerCase()}.`;
  }

  return Object.freeze({
    text,
    winPhrases,
    apply,
    dealMixText,
    shuffleVolumeText,
    stuckTitle,
    hintPosition,
    winTitle,
    nextWinPhrase,
    cardStyleToast,
    winCount,
    freezeProtection,
    freezeProgress,
    freezeCap,
    nextDealToast,
  });
});
