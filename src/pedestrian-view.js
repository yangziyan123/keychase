export function createPedestrianView(panel, feedback, instruction, announcement, input) {
  const phrase = panel.querySelector(".pedestrian-phrase");
  const done = phrase.querySelector(".done");
  const current = phrase.querySelector(".current");
  const pending = phrase.querySelector(".pending");
  const distance = panel.querySelector(".pedestrian-distance");
  const bar = panel.querySelector(".pedestrian-progress > div");
  let shownOffer;
  let shownActive;
  let shownIndex;
  let shownNotice;

  return function showPedestrian({ greetingOffer, greetingTarget, thief, elapsed, phase, language, pedestrianNotice }) {
    const active = !!greetingTarget;
    const changed = shownActive !== active;
    const hidePanel = !greetingOffer || phase !== "running";
    if (panel.hidden !== hidePanel) panel.hidden = hidePanel;
    if (shownOffer !== greetingOffer || changed) {
      shownOffer = greetingOffer;
      shownActive = active;
      shownIndex = -1;
      panel.dataset.active = String(active);
      input.setAttribute("aria-describedby", active ? "hint pedestrian-instruction" : "hint active-character");
      if (greetingOffer) {
        phrase.lang = language === "zh" ? "zh-CN" : "en";
        announcement.textContent = active
          ? `输入「${greetingOffer.phrase}」避让。`
          : `前方路人。按井号键，再输入「${greetingOffer.phrase}」避让。`;
      }
    }
    const avoided = pedestrianNotice?.outcome === "avoided";
    const hideFeedback = !avoided || elapsed >= pedestrianNotice.until || !!greetingOffer || phase === "paused";
    if (feedback.hidden !== hideFeedback) feedback.hidden = hideFeedback;
    if (shownNotice !== pedestrianNotice) {
      shownNotice = pedestrianNotice;
      if (!greetingOffer) announcement.textContent = avoided ? feedback.textContent : "";
    }
    if (!hidePanel) {
      const remaining = Math.max(0, greetingOffer.at - thief);
      const label = `${Math.ceil(remaining)} 米`;
      if (distance.textContent !== label) distance.textContent = label;
      bar.style.transform = `scaleX(${remaining / greetingOffer.promptDistance})`;
      const { phrase: words, index } = greetingOffer;
      if (shownIndex !== index) {
        shownIndex = index;
        done.textContent = words.slice(0, index);
        current.textContent = active ? words[index] : "";
        pending.textContent = words.slice(index + Number(active));
        if (active) {
          const next = words[index] === " " ? "空格" : `「${words[index]}」`;
          instruction.textContent = `输入「${words}」避让。下一个字符是${next}。`;
        }
      }
    }
    return changed;
  };
}
