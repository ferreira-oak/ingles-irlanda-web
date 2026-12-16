"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const publicDir = path.join(__dirname, "..", "public");
const read = name => fs.readFileSync(path.join(publicDir, name), "utf8");

test("scripts e configuração possuem sintaxe válida", () => {
  for (const file of ["app.js", "core.js", "weeks.js", "supabase-config.js"]) {
    assert.doesNotThrow(() => new vm.Script(read(file), { filename: file }), file);
  }
});

test("index referencia assets existentes dentro de public", () => {
  const html = read("index.html");
  for (const file of ["styles.css", "supabase-config.js", "weeks.js", "core.js", "app.js"]) {
    assert.ok(html.includes(file));
    assert.ok(fs.existsSync(path.join(publicDir, file)));
  }
  assert.doesNotMatch(html, /(?:src|href)="public\//);
});

test("app mantém contrato de simulações, variações e métricas", () => {
  const app = read("app.js");
  assert.match(app, /const sims = Array\.isArray\(raw\)/);
  assert.match(app, /data-variation/);
  assert.match(app, /recordStudySession/);
  assert.match(app, /getStudyStats/);
  assert.match(app, /timerDuration/);
});
