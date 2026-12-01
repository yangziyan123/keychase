import { english } from "./article-library.en.js";
import { chinese } from "./article-library.zh.js";
import { DEFAULT_DIFFICULTY, DIFFICULTIES } from "./difficulty.js";

const catalogs = {
  en: prepareCatalog(english),
  zh: prepareCatalog(chinese),
};

function prepareCatalog(books) {
  const pools = Object.fromEntries(Object.keys(DIFFICULTIES).map((id) => [id, new Map()]));
  for (const { id, title, author, source, excerpts } of books) {
    for (const [excerpt, { difficulty, paragraphs: lines }] of Object.entries(excerpts)) {
      const paragraphs = lines.map((paragraph) => Array.from(paragraph));
      pools[difficulty].set(`${id}/${excerpt}`, { title, author, source, paragraphs, characters: paragraphs.flat() });
    }
  }
  return pools;
}

function loadDeck(storage, key) {
  try {
    return JSON.parse(storage?.getItem(key)) ?? {};
  } catch {
    return {};
  }
}

export function createArticleDeck(language, storage, difficulty = DEFAULT_DIFFICULTY, random = Math.random) {
  const catalog = (catalogs[language] ?? catalogs.en)[difficulty];
  const key = `keychase.article-deck.v2.${language}.${difficulty}`;
  const saved = loadDeck(storage, key);
  let last = catalog.has(saved.last) ? saved.last : null;
  let remaining = Array.isArray(saved.remaining)
    ? [...new Set(saved.remaining.filter((id) => id !== last && catalog.has(id)))]
    : [];

  function peek() {
    if (!remaining.length) {
      remaining = [...catalog.keys()];
      for (let index = remaining.length - 1; index > 0; index--) {
        const other = Math.floor(random() * (index + 1));
        [remaining[index], remaining[other]] = [remaining[other], remaining[index]];
      }
      if (remaining[0] === last && remaining.length > 1) {
        const other = 1 + Math.floor(random() * (remaining.length - 1));
        [remaining[0], remaining[other]] = [remaining[other], remaining[0]];
      }
    }
    return catalog.get(remaining[0]);
  }

  function draw() {
    const article = peek();
    last = remaining.shift();
    try {
      storage?.setItem(key, JSON.stringify({ last, remaining }));
    } catch {
      // Continue with the in-memory deck if browser storage is unavailable.
    }
    return article;
  }

  return { peek, draw };
}
