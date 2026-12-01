import { randomFor } from "./route.js";

export const isGreetingKey = (character) => character === "#" || character === "＃";

export const PEDESTRIAN_MODELS = [
  "blue-overshirt", "lavender-hoodie", "mint-cardigan", "ochre-courier",
  "plum-commuter", "rose-market", "sage-vest", "teal-raincoat",
];

const SHOUTS = {
  easy: {
    en: ["move", "go away", "out"],
    zh: ["滚蛋", "让开", "闪开"],
  },
  normal: {
    en: ["get out", "beat it", "back off"],
    zh: ["别挡路", "滚蛋", "给我滚"],
  },
  hard: {
    en: ["get lost", "move it", "clear out"],
    zh: ["滚一边去", "别挡道", "给我滚"],
  },
};
const QUICK_SHOUTS = { en: ["go", "out"], zh: ["滚", "闪"] };

export function nextPedestrian(route, seed, language, difficulty, start, previous) {
  const number = previous ? previous.number + 1 : 0;
  const random = randomFor(seed ^ 0xb7baa921, number);
  const earliest = previous ? previous.at + 79 + random() * 46 : start + 67;
  let piece = route.pieceAt(earliest);
  while (piece.turn || piece.end - 8 < earliest) piece = route.pieceAt(piece.end);
  const low = Math.max(earliest, piece.start + 8);
  const at = low + random() * (piece.end - 8 - low);
  const models = PEDESTRIAN_MODELS.filter((model) => model !== previous?.model);
  const model = models[Math.floor(random() * models.length)];
  const locale = language === "zh" ? "zh" : "en";
  const phrases = SHOUTS[difficulty][locale];
  const phraseIndex = Math.floor(random() * phrases.length);
  const shortPhrases = QUICK_SHOUTS[locale];
  return {
    number, at, model, phrase: phrases[phraseIndex], shortPhrase: shortPhrases[phraseIndex % shortPhrases.length],
    side: random() < .5 ? -1 : 1, index: 0, promptDistance: 0, active: false, greeted: false,
  };
}
