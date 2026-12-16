#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const publicDir = path.join(root, "public");
const jsFiles = ["app.js", "core.js", "weeks.js", "supabase-config.js"];

for (const file of jsFiles) {
  const fullPath = path.join(publicDir, file);
  assert.ok(fs.existsSync(fullPath), `Arquivo obrigatório ausente: public/${file}`);
  new vm.Script(fs.readFileSync(fullPath, "utf8"), { filename: `public/${file}` });
}

const sandbox = { window: {} };
const weeksSource = fs.readFileSync(path.join(publicDir, "weeks.js"), "utf8");
vm.runInNewContext(weeksSource, sandbox, { filename: "public/weeks.js" });

const curriculum = sandbox.window.CURRICULUM;
assert.ok(curriculum && Array.isArray(curriculum.weeks), "CURRICULUM.weeks não foi carregado.");
assert.equal(curriculum.weeks.length, 8, "O currículo deve conter exatamente 8 semanas.");

const allowedStatuses = new Set([
  "adequada",
  "parcialmente adequada",
  "inadequada"
]);

for (let index = 0; index < curriculum.weeks.length; index += 1) {
  const week = curriculum.weeks[index];
  const expectedId = index + 1;

  assert.equal(Number(week.id), expectedId, `Ordem incorreta na semana ${expectedId}.`);
  assert.ok(typeof week.title === "string" && week.title.trim(), `Título ausente na semana ${expectedId}.`);
  assert.ok(Array.isArray(week.days) && week.days.length === 7, `A semana ${expectedId} deve ter 7 aulas.`);
  assert.ok(Array.isArray(week.patterns) && week.patterns.length > 0, `Moldes ausentes na semana ${expectedId}.`);
  assert.ok(Array.isArray(week.vocab) && week.vocab.length > 0, `Vocabulário ausente na semana ${expectedId}.`);
  assert.ok(Array.isArray(week.quiz) && week.quiz.length > 0, `Quiz ausente na semana ${expectedId}.`);

  week.days.forEach((day, dayIndex) => {
    assert.ok(Array.isArray(day) && day.length >= 9, `Dados incompletos na semana ${expectedId}, aula ${dayIndex + 1}.`);
    assert.ok(typeof day[0] === "string" && day[0].trim(), `Título da aula ausente: semana ${expectedId}, dia ${dayIndex + 1}.`);
    assert.ok(Array.isArray(day[7]) && day[7].length >= 2, `Alternativas de exercício ausentes: semana ${expectedId}, dia ${dayIndex + 1}.`);
    assert.ok(Number.isInteger(day[8]) && day[8] >= 0 && day[8] < day[7].length, `Índice de resposta inválido: semana ${expectedId}, dia ${dayIndex + 1}.`);
  });

  week.quiz.forEach((question, questionIndex) => {
    assert.ok(Array.isArray(question.options) && question.options.length >= 2, `Alternativas insuficientes no quiz da semana ${expectedId}, questão ${questionIndex + 1}.`);
    assert.ok(Number.isInteger(question.correct) && question.correct >= 0 && question.correct < question.options.length, `Gabarito inválido no quiz da semana ${expectedId}, questão ${questionIndex + 1}.`);
  });

  const scenarios = Array.isArray(week.simulation)
    ? week.simulation
    : (week.simulation && Array.isArray(week.simulation.turns) ? [week.simulation] : []);

  assert.equal(scenarios.length, 2, `A semana ${expectedId} deve ter 2 cenários de conversação.`);
  scenarios.forEach((scenario, scenarioIndex) => {
    assert.ok(typeof scenario.title === "string" && scenario.title.trim(), `Título ausente no cenário ${scenarioIndex + 1} da semana ${expectedId}.`);
    assert.ok(Array.isArray(scenario.turns) && scenario.turns.length === 3, `O cenário ${scenarioIndex + 1} da semana ${expectedId} deve ter 3 turnos.`);
    scenario.turns.forEach((turn, turnIndex) => {
      assert.ok(typeof turn.line === "string" && turn.line.trim(), `Fala ausente: semana ${expectedId}, cenário ${scenarioIndex + 1}, turno ${turnIndex + 1}.`);
      assert.ok(Array.isArray(turn.options) && turn.options.length === 3, `O turno deve ter 3 opções: semana ${expectedId}, cenário ${scenarioIndex + 1}, turno ${turnIndex + 1}.`);
      turn.options.forEach((option, optionIndex) => {
        assert.ok(Array.isArray(option) && option.length >= 3, `Opção incompleta: semana ${expectedId}, cenário ${scenarioIndex + 1}, turno ${turnIndex + 1}, opção ${optionIndex + 1}.`);
        assert.ok(allowedStatuses.has(option[1]), `Classificação inválida em opção de simulação: semana ${expectedId}.`);
      });
    });
  });

  assert.ok(week.weekendTest && Array.isArray(week.weekendTest.criteria) && week.weekendTest.criteria.length === 5, `Teste semanal deve ter 5 critérios: semana ${expectedId}.`);
  assert.ok(Array.isArray(week.weekendTest.partC) && week.weekendTest.partC.length > 0, `Exercícios do teste semanal ausentes: semana ${expectedId}.`);
}

const totalLessons = curriculum.weeks.reduce((sum, week) => sum + week.days.length, 0);
assert.equal(totalLessons, 56, "O currículo deve conter exatamente 56 aulas.");

const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
const localRefs = [
  ...[...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)].map(match => match[1])
].filter(value => !/^(?:https?:|data:|#|mailto:|javascript:)/i.test(value));

for (const ref of localRefs) {
  const cleanRef = ref.split(/[?#]/, 1)[0];
  const target = path.resolve(publicDir, cleanRef);
  assert.ok(target.startsWith(publicDir + path.sep), `Referência local fora de public/: ${ref}`);
  assert.ok(fs.existsSync(target), `Referência local não encontrada em index.html: ${ref}`);
}

console.log("Validação concluída:");
console.log("- 8 semanas em ordem cronológica");
console.log("- 56 aulas diárias completas");
console.log("- 2 cenários e 3 turnos por semana");
console.log("- Quizzes, gabaritos e testes semanais válidos");
console.log("- Referências locais do index.html resolvidas");
