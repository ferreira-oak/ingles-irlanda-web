"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const file = path.join(__dirname, "..", "public", "weeks.js");
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
const curriculum = sandbox.window.CURRICULUM;

test("currículo preserva oito semanas, 56 aulas e ordem cronológica", () => {
  assert.equal(curriculum.weeks.length, 8);
  assert.deepEqual(Array.from(curriculum.weeks, week => week.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(curriculum.weeks.reduce((sum, week) => sum + week.days.length, 0), 56);
});

test("exercícios diários, quizzes e testes semanais têm gabaritos válidos", () => {
  for (const week of curriculum.weeks) {
    for (const day of week.days) {
      assert.equal(day.length, 9);
      assert.ok(Array.isArray(day[7]) && day[7].length >= 2);
      assert.ok(Number.isInteger(day[8]) && day[8] >= 0 && day[8] < day[7].length);
    }
    for (const question of week.quiz) {
      assert.ok(Number.isInteger(question.correct));
      assert.ok(question.correct >= 0 && question.correct < question.options.length);
    }
    assert.equal(week.weekendTest.criteria.length, 5);
    assert.ok(week.weekendTest.listening.length > 20);
    for (const question of week.weekendTest.partC) {
      assert.ok(Number.isInteger(question.correct));
      assert.ok(question.correct >= 0 && question.correct < question.options.length);
    }
  }
});

test("cada semana possui dois cenários de três turnos com opções classificadas", () => {
  const allowed = new Set(["adequada", "parcialmente adequada", "inadequada"]);
  for (const week of curriculum.weeks) {
    assert.equal(week.simulation.length, 2);
    for (const scenario of week.simulation) {
      assert.equal(scenario.turns.length, 3);
      for (const turn of scenario.turns) {
        assert.ok(turn.line);
        assert.equal(turn.options.length, 3);
        for (const option of turn.options) {
          assert.ok(option[0] && option[2]);
          assert.ok(allowed.has(option[1]));
        }
      }
    }
  }
});

test("conteúdo de imigração informa que as falas são prática de idioma", () => {
  assert.match(curriculum.extras.officialNote, /não orientação migratória/i);
  assert.match(curriculum.extras.officialNote, /informações verdadeiras/i);
});
