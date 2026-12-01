import assert from "node:assert/strict";
import { test } from "node:test";
import { createArticleDeck } from "../src/articles.js";

const ABBREVIATION = /\b(?:mr|mrs|ms|dr|st|jr|sr|capt|prof|rev|no|etc|[a-z])\.$/i;

const rules = {
  en: {
    short: 20,
    word: /[A-Za-z]+(?:['-][A-Za-z]+)*/g,
    complex: /[";:()]|--| - /g,
    common: /[,.]/g,
    pools: { easy: [180, 260, 17], normal: [220, 360, 17], hard: [250, 620, 16] },
  },
  zh: {
    short: 24,
    word: /\p{Script=Han}/gu,
    complex: /[“”‘’：；《》（）]/g,
    common: /[，。]/g,
    pools: { easy: [75, 105, 8], normal: [80, 145, 8], hard: [95, 200, 8] },
  },
};

function sentenceLengths(paragraph, segmenter, word, english) {
  const parts = Array.from(segmenter.segment(paragraph), ({ segment }) => segment);
  const lengths = [];
  let sentence = "";
  for (const [index, part] of parts.entries()) {
    sentence += part;
    const next = parts[index + 1]?.trimStart() ?? "";
    if (english && next && (ABBREVIATION.test(sentence.trimEnd()) || /^[a-z]/.test(next))) continue;
    const length = (sentence.match(word) ?? []).length;
    if (length) lengths.push(length);
    sentence = "";
  }
  return lengths;
}

for (const [language, rule] of Object.entries(rules)) {
  test(language + " article pools match the advertised sentence and punctuation rules", () => {
    const segmenter = new Intl.Segmenter(language, { granularity: "sentence" });
    const seen = new Set();

    for (const [difficulty, [min, max, count]] of Object.entries(rule.pools)) {
      const deck = createArticleDeck(language, undefined, difficulty);
      const pool = new Set();
      for (let index = 0; index < count; index++) {
        const article = deck.draw();
        const text = article.characters.join("");
        const label = difficulty + " / " + article.title + " / " + text.slice(0, 24);
        const lengths = article.paragraphs.flatMap((line) => sentenceLengths(
          line.join(""), segmenter, rule.word, language === "en",
        ));
        const short = lengths.filter((length) => length <= rule.short).length;
        const complex = (text.match(rule.complex) ?? []).length;
        const common = (text.match(rule.common) ?? []).length;

        assert.ok(text.length >= min && text.length <= max, label);
        assert.ok(!seen.has(text), label);
        seen.add(text);
        pool.add(text);

        if (difficulty === "easy") {
          assert.ok(short * 2 > lengths.length && common >= complex, label);
        } else if (difficulty === "normal") {
          assert.ok(short > 0 && short < lengths.length, label);
        } else {
          assert.ok(lengths.some((length) => length >= 30) && complex > 0, label);
        }
      }
      assert.ok(pool.has(deck.peek().characters.join("")), difficulty + " pool has unchecked passages");
    }
  });
}
