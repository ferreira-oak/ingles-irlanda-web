"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Core = require("../public/core.js");

function memoryStorage(initial = null) {
  let value = initial;
  return {
    getItem() { return value; },
    setItem(_key, next) { value = next; },
    removeItem() { value = null; }
  };
}

test("estado inicial usa schema V2 e configurações padrão", () => {
  const progress = Core.createEmptyProgress();
  assert.equal(progress.schemaVersion, 2);
  assert.deepEqual(progress.settings, {
    sequentialDays: true,
    speechRate: 0.88,
    homeworkMinutes: 10
  });
  assert.deepEqual(progress.studySessions, []);
});

test("migração preserva progresso V1 e acrescenta campos novos", () => {
  const legacy = {
    weeks: { "1": true },
    dayChecks: { "1:0": [true, true, true, false, false] },
    variations: { "1:0": ["one", "two", "", "", ""] },
    settings: { sequentialDays: false, speechRate: 0.9 },
    quiz: { correct: 3, total: 4 },
    flashcards: { known: ["hello"], review: ["goodbye"] },
    tests: { "1": { total: 8 } }
  };
  const migrated = Core.loadProgress(memoryStorage(JSON.stringify(legacy)));
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.weeks["1"], true);
  assert.deepEqual(migrated.dayChecks["1:0"], legacy.dayChecks["1:0"]);
  assert.deepEqual(migrated.variations["1:0"], legacy.variations["1:0"]);
  assert.equal(migrated.settings.sequentialDays, false);
  assert.equal(migrated.quiz.correct, 3);
  assert.deepEqual(migrated.flashcards.known, ["hello"]);
  assert.equal(migrated.tests["1"].total, 8);
  assert.deepEqual(migrated.studySessions, []);
});

test("dados inválidos e armazenamento indisponível resultam em estado seguro", () => {
  assert.equal(Core.loadProgress(null).schemaVersion, 2);
  assert.equal(Core.loadProgress({ getItem: () => "{invalid" }).schemaVersion, 2);
  assert.deepEqual(Core.safeParse("[]"), {});
  assert.equal(Core.saveProgress(Core.createEmptyProgress(), null), false);
});

test("variações e sessões são salvas e recuperadas", () => {
  const storage = memoryStorage();
  const progress = Core.createEmptyProgress();
  Core.setVariation(progress, 2, 3, 1, "I would like a coffee, please.");
  Core.recordStudySession(progress, { weekId: 2, dayIndex: 3, seconds: 120, type: "homework" });
  assert.equal(Core.saveProgress(progress, storage), true);
  const restored = Core.loadProgress(storage);
  assert.equal(restored.variations["2:3"][1], "I would like a coffee, please.");
  assert.equal(restored.studySessions[0].seconds, 120);
  assert.equal(Core.getStudyStats(restored).totalMinutes, 2);
  assert.equal(Core.getStudyStats(restored).sessions, 1);
});

test("registro limita duração e descarta segmentos vazios", () => {
  const progress = Core.createEmptyProgress();
  Core.recordStudySession(progress, { seconds: 0, type: "homework" });
  Core.recordStudySession(progress, { seconds: 20000, type: "homework" });
  assert.equal(progress.studySessions.length, 1);
  assert.equal(progress.studySessions[0].seconds, 14400);
});

test("pontuação, flashcards, simulações e quizzes permanecem compatíveis", () => {
  const progress = Core.createEmptyProgress();
  assert.equal(Core.scoreWeekendTest([2, 2, 2, 1, 1]).total, 8);
  Core.markFlashcard(progress, "week1:hello", "known");
  assert.deepEqual(progress.flashcards.known, ["week1:hello"]);
  Core.quizResult(progress, true);
  Core.quizResult(progress, false);
  assert.deepEqual(progress.quiz, { correct: 1, total: 2 });
  Core.completeWeek(progress, 1);
  assert.equal(progress.weeks["1"], true);
  assert.equal(Core.simulationFeedback({ status: "adequada", explanation: "Good." }).label, "Adequada");
});
