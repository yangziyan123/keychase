function makePassage(article) {
  const node = document.createElement("div");
  const letters = [];
  for (const paragraph of article.paragraphs) {
    const line = document.createElement("div");
    const spans = paragraph.map((character) => {
      const span = document.createElement("span");
      span.textContent = character;
      return span;
    });
    letters.push(...spans);
    line.append(...spans);
    node.append(line);
  }
  return { article, node, letters };
}

export function createArticleView(viewport, track, instruction, source) {
  let articleIndex = -1;
  let characterIndex = 0;
  let passage;
  let preview;
  let current;
  let challenge;
  let targetLetters = [];

  function align() {
    if (current) viewport.scrollTop = current.offsetTop - passage.letters[0].offsetTop;
  }
  new ResizeObserver(align).observe(viewport);

  return function show({ article, nextArticle, articleIndex: nextArticleIndex, index: nextCharacterIndex, language, challengeTarget: nextChallenge }) {
    if (passage?.article !== article || articleIndex !== nextArticleIndex) {
      if (preview?.article === article && nextArticleIndex === articleIndex + 1) {
        passage.node.remove();
        passage = preview;
        preview = makePassage(nextArticle);
        track.append(preview.node);
      } else {
        passage = makePassage(article);
        preview = makePassage(nextArticle);
        track.replaceChildren(passage.node, preview.node);
      }
      articleIndex = nextArticleIndex;
      characterIndex = 0;
      viewport.lang = language === "zh" ? "zh-CN" : "en";
      current = undefined;
      challenge = undefined;
      targetLetters = [];
      source.textContent = `${article.title} · ${article.author}`;
      source.title = source.textContent;
      source.hidden = false;
    }
    const { letters } = passage;
    if (challenge !== nextChallenge) {
      for (const letter of targetLetters) letter.classList.remove("bend-target");
      challenge = nextChallenge;
      targetLetters = challenge?.articleIndex === articleIndex ? letters.slice(challenge.start, challenge.end) : [];
      for (const letter of targetLetters) letter.classList.add("bend-target");
    }
    if (current && characterIndex === nextCharacterIndex) return;

    current?.classList.remove("current");
    const start = Math.min(characterIndex, nextCharacterIndex);
    const end = Math.max(characterIndex, nextCharacterIndex);
    for (let index = start; index < end; index++) {
      letters[index].classList.toggle("done", index < nextCharacterIndex);
    }
    characterIndex = nextCharacterIndex;
    current = letters[characterIndex];
    current.classList.add("current");
    const character = current.textContent;
    instruction.textContent = `下一个字符是${character === " " ? "空格" : `「${character}」`}。`;
    align();
  };
}
