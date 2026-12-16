
(function (root) {
  "use strict";
  const MAX_SCORE = 10;
  function safeParse(raw) {
    try { return raw ? JSON.parse(raw) : {}; } catch (_) { return {}; }
  }
  function loadProgress(storage) {
    try {
      if (!storage) return {weeks:{}, dayChecks:{}, settings:{sequentialDays:true}, quiz:{correct:0,total:0}, flashcards:{known:[],review:[]}, tests:{}};
      const parsed = safeParse(storage.getItem("irishEnglishProgress"));
      return {
        weeks: parsed.weeks && typeof parsed.weeks === "object" ? parsed.weeks : {},
        dayChecks: parsed.dayChecks && typeof parsed.dayChecks === "object" ? parsed.dayChecks : {},
        settings: parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {sequentialDays:true},
        quiz: parsed.quiz && typeof parsed.quiz === "object" ? parsed.quiz : {correct:0,total:0},
        flashcards: parsed.flashcards && typeof parsed.flashcards === "object" ? parsed.flashcards : {known:[],review:[]},
        tests: parsed.tests && typeof parsed.tests === "object" ? parsed.tests : {}
      };
    } catch (_) {
      return {weeks:{}, dayChecks:{}, settings:{sequentialDays:true}, quiz:{correct:0,total:0}, flashcards:{known:[],review:[]}, tests:{}};
    }
  }
  function saveProgress(progress, storage) {
    try { if (!storage) return false; storage.setItem("irishEnglishProgress", JSON.stringify(progress)); return true; }
    catch (_) { return false; }
  }
  function scoreWeekendTest(values) {
    if (!Array.isArray(values) || values.length !== 5) throw new Error("O teste precisa de cinco critérios.");
    const clean = values.map(v => Math.max(0, Math.min(2, Number(v) || 0)));
    const total = clean.reduce((a,b) => a+b, 0);
    const band = total <= 3 ? "Repita os moldes principais" : total <= 7 ? "Revise os pontos difíceis" : "Avance e continue reciclando";
    return {values:clean,total,max:MAX_SCORE,band};
  }
  function simulationFeedback(option) {
    const allowed = ["adequada","parcialmente adequada","inadequada"];
    const status = option && option.status;
    if (!allowed.includes(status)) return {status:"inadequada", label:"Inadequada", explanation:"Esta opção não foi reconhecida."};
    const labels = {"adequada":"Adequada","parcialmente adequada":"Parcialmente adequada","inadequada":"Inadequada"};
    return {status, label:labels[status], explanation:option.explanation || "Tente novamente usando o molde da aula."};
  }
  function markFlashcard(progress, term, state) {
    const known = new Set(progress.flashcards.known || []);
    const review = new Set(progress.flashcards.review || []);
    known.delete(term); review.delete(term);
    if (state === "known") known.add(term);
    else review.add(term);
    progress.flashcards.known = Array.from(known);
    progress.flashcards.review = Array.from(review);
    return progress;
  }
  function completeWeek(progress, weekId) {
    progress.weeks[String(weekId)] = true;
    return progress;
  }
  function quizResult(progress, correct) {
    progress.quiz = progress.quiz || {correct:0,total:0};
    progress.quiz.total += 1;
    if (correct) progress.quiz.correct += 1;
    return progress;
  }
  const api = {loadProgress,saveProgress,scoreWeekendTest,simulationFeedback,markFlashcard,completeWeek,quizResult,MAX_SCORE};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.LearningCore = api;
})(typeof window !== "undefined" ? window : globalThis);