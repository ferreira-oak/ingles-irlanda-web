(function () {
  "use strict";

  const curriculum = window.CURRICULUM || {};
  const weeks = Array.isArray(curriculum.weeks) ? curriculum.weeks : [];
  const extras = curriculum.extras || {};
  const STORAGE_KEY = LearningCore.STORAGE_KEY;
  const $ = s => document.querySelector(s);

  function getStorage() {
    try { return window.localStorage; } catch (_) { return null; }
  }

  const nativeStorage = getStorage();
  let currentUser = null;
  let syncReady = false;
  let supabaseClient = null;
  let syncTimer = null;
  let authBusy = false;
  let migratedGuestProgress = false;

  function scopedKey(key = STORAGE_KEY) {
    return currentUser ? `${key}:${currentUser.id}` : key;
  }

  function hasProgressData(value) {
    if (!value || typeof value !== "object") return false;
    const checks = Object.values(value.dayChecks || {}).some(items => Array.isArray(items) && items.some(Boolean));
    const variations = Object.values(value.variations || {}).some(items => Array.isArray(items) && items.some(item => String(item || "").trim()));
    const quiz = Number(value.quiz?.total || 0) > 0;
    const flashcards = (value.flashcards?.known || []).length > 0 || (value.flashcards?.review || []).length > 0;
    const tests = Object.keys(value.tests || {}).length > 0;
    const weeks = Object.values(value.weeks || {}).some(Boolean);
    const sessions = (value.studySessions || []).length > 0;
    return checks || variations || quiz || flashcards || tests || weeks || sessions;
  }

  const storage = nativeStorage ? {
    getItem: key => nativeStorage.getItem(scopedKey(key)),
    setItem: (key, value) => nativeStorage.setItem(scopedKey(key), value),
    removeItem: key => nativeStorage.removeItem(scopedKey(key))
  } : null;

  let progress = LearningCore.loadProgress(storage);
  let activeWeek = 1;
  let activeDay = 0;
  let flashIndex = 0;
  let quizAnswers = {};
  let simIndex = 0;
  let simTurn = 0;
  let toastTimer = null;
  let activeTimerInterval = null;
  let activeTimerDuration = 600;
  let activeTimerLeft = 600;
  let timerLastRecordedElapsed = 0;

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  }

  function toast(msg) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function persist() {
    const ok = LearningCore.saveProgress(progress, storage);
    const statusEl = $("#saveStatus");
    if (statusEl) {
      statusEl.textContent = ok
        ? (currentUser ? "Salvo neste dispositivo · sincronizando" : "Salvo neste dispositivo")
        : "Não foi possível salvar neste navegador";
    }
    renderProgress();
    if (currentUser && syncReady) scheduleCloudSave();
  }

  function setAuthMessage(message, error = false) {
    const el = $("#authMessage");
    if (!el) return;
    el.textContent = message;
    el.classList.toggle("sync-error", !!error);
  }

  function setAuthBusy(busy) {
    authBusy = busy;
    ["#signInBtn", "#signUpBtn", "#resetPassword"].forEach(sel => {
      const el = $(sel);
      if (el) el.disabled = busy;
    });
  }

  function openAuth() {
    const back = $("#authBackdrop");
    if (!back) return;
    back.hidden = false;
    $("#authEmail")?.focus();
  }

  function closeAuth() {
    const back = $("#authBackdrop");
    if (back) back.hidden = true;
    setAuthMessage("");
  }

  function updateAccountUI() {
    const status = $("#accountStatus");
    const open = $("#authOpen");
    const out = $("#signOutBtn");
    if (currentUser) {
      if (status) status.textContent = currentUser.email || "Conta conectada";
      if (open) open.textContent = "Minha conta";
      if (out) out.hidden = false;
      if ($("#authForm")) $("#authForm").hidden = true;
      if ($("#resetPassword")) $("#resetPassword").hidden = true;
    } else {
      if (status) status.textContent = supabaseClient ? "Não conectado" : "Configuração pendente";
      if (open) open.textContent = "Entrar / Criar conta";
      if (out) out.hidden = true;
      if ($("#authForm")) $("#authForm").hidden = false;
      if ($("#resetPassword")) $("#resetPassword").hidden = false;
    }
  }

  function scheduleCloudSave() {
    if (syncTimer) window.clearTimeout(syncTimer);
    if ($("#saveStatus")) $("#saveStatus").textContent = "Sincronização pendente…";
    syncTimer = window.setTimeout(saveCloudProgress, 650);
  }

  async function saveCloudProgress() {
    if (!supabaseClient || !currentUser || !syncReady) return false;
    const userId = currentUser.id;
    const snapshot = JSON.parse(JSON.stringify(progress));
    try {
      const { error } = await supabaseClient
        .from("learning_progress")
        .upsert(
          { user_id: userId, progress: snapshot, updated_at: new Date().toISOString() },
          { onConflict: "user_id" }
        );
      if (error) throw error;
      if (currentUser?.id === userId && $("#saveStatus")) {
        $("#saveStatus").textContent = "Sincronizado com sua conta";
      }
      return true;
    } catch (error) {
      console.error("Supabase sync:", error);
      if (currentUser?.id === userId && $("#saveStatus")) {
        $("#saveStatus").textContent = "Falha na nuvem · confira tabela e permissões RLS";
      }
      return false;
    }
  }

  async function loadCloudProgress(user) {
    syncReady = false;
    if ($("#saveStatus")) $("#saveStatus").textContent = "Carregando progresso da nuvem…";
    const { data, error } = await supabaseClient
      .from("learning_progress")
      .select("progress")
      .eq("user_id", user.id)
      .maybeSingle();

    if (error) {
      const local = nativeStorage?.getItem(`${STORAGE_KEY}:${user.id}`);
      progress = LearningCore.loadProgress(local ? { getItem: () => local } : null);
      if ($("#saveStatus")) {
        $("#saveStatus").textContent = "Erro ao carregar nuvem · cópia local preservada";
      }
      console.error("Supabase load:", error.message);
      syncReady = false;
      renderProgress();
      renderWeek();
      return;
    }

    const cloudProgress = data?.progress
      ? LearningCore.loadProgress({ getItem: () => JSON.stringify(data.progress) })
      : null;
    const localRaw = nativeStorage?.getItem(`${STORAGE_KEY}:${user.id}`) || nativeStorage?.getItem(STORAGE_KEY);
    const localProgress = localRaw
      ? LearningCore.loadProgress({ getItem: () => localRaw })
      : null;

    // Never replace a useful local backup with an empty cloud row.
    if (cloudProgress && hasProgressData(cloudProgress)) {
      progress = cloudProgress;
      migratedGuestProgress = false;
    } else if (localProgress && hasProgressData(localProgress)) {
      progress = localProgress;
      migratedGuestProgress = true;
    } else {
      progress = cloudProgress || localProgress || LearningCore.createEmptyProgress();
      migratedGuestProgress = false;
    }

    LearningCore.saveProgress(progress, storage);
    syncReady = true;
    if (!data || migratedGuestProgress) {
      const saved = await saveCloudProgress();
      if (saved && migratedGuestProgress) migratedGuestProgress = false;
    } else if ($("#saveStatus")) {
      $("#saveStatus").textContent = "Progresso sincronizado";
    }

    renderProgress();
    renderWeek();
  }

  async function applySession(session) {
    const nextUser = session?.user || null;
    if (nextUser?.id === currentUser?.id) {
      updateAccountUI();
      return;
    }
    currentUser = nextUser;
    syncReady = false;
    updateAccountUI();
    if (currentUser) {
      await loadCloudProgress(currentUser);
    } else {
      progress = LearningCore.loadProgress(storage);
      renderProgress();
      renderWeek();
      if ($("#saveStatus")) $("#saveStatus").textContent = "Salvo neste dispositivo";
    }
  }

  async function initializeCloud() {
    const cfg = window.SUPABASE_CONFIG || {};
    if (!cfg.url || !cfg.anonKey || cfg.url.includes("SEU-PROJETO") || cfg.anonKey.includes("SUA_CHAVE")) {
      updateAccountUI();
      if ($("#saveStatus")) $("#saveStatus").textContent = "Configure o Supabase para ativar login e sincronização";
      renderProgress();
      renderWeek();
      return;
    }
    if (!window.supabase?.createClient) {
      if ($("#saveStatus")) $("#saveStatus").textContent = "Não foi possível carregar o cliente Supabase";
      renderProgress();
      renderWeek();
      return;
    }

    supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });

    supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        openAuth();
        if ($("#newPasswordForm")) $("#newPasswordForm").hidden = false;
        setAuthMessage("Defina uma nova senha para sua conta.");
      }
      void applySession(session);
    });

    const { data, error } = await supabaseClient.auth.getSession();
    if (error) console.error("Supabase session:", error.message);
    if (data?.session) {
      await applySession(data.session);
    } else {
      updateAccountUI();
      renderProgress();
      renderWeek();
      if ($("#saveStatus")) $("#saveStatus").textContent = "Entre para sincronizar entre dispositivos";
    }
  }

  async function signIn() {
    if (authBusy || !supabaseClient) return setAuthMessage("Supabase ainda não está configurado.", true);
    setAuthBusy(true);
    setAuthMessage("Validando acesso…");
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email: ($("#authEmail")?.value || "").trim(),
      password: $("#authPassword")?.value || ""
    });
    setAuthBusy(false);
    if (error) return setAuthMessage(error.message, true);
    await applySession(data.session);
    setAuthMessage("Login realizado. Seu progresso está sincronizado.");
    window.setTimeout(closeAuth, 900);
  }

  async function signUp() {
    if (authBusy || !supabaseClient) return setAuthMessage("Supabase ainda não está configurado.", true);
    setAuthBusy(true);
    setAuthMessage("Criando sua conta…");
    const { data, error } = await supabaseClient.auth.signUp({
      email: ($("#authEmail")?.value || "").trim(),
      password: $("#authPassword")?.value || "",
      options: { emailRedirectTo: window.location.origin + window.location.pathname }
    });
    setAuthBusy(false);
    if (error) return setAuthMessage(error.message, true);
    if (data.session) {
      await applySession(data.session);
      setAuthMessage("Conta criada e conectada.");
      window.setTimeout(closeAuth, 900);
    } else {
      setAuthMessage("Conta criada. Confirme o e-mail enviado pelo Supabase e depois faça login.");
    }
  }

  async function sendPasswordReset() {
    if (authBusy || !supabaseClient) return setAuthMessage("Supabase ainda não está configurado.", true);
    const email = ($("#authEmail")?.value || "").trim();
    if (!email) return setAuthMessage("Informe seu e-mail primeiro.", true);
    setAuthBusy(true);
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname
    });
    setAuthBusy(false);
    setAuthMessage(
      error ? error.message : "Se o endereço estiver cadastrado, você receberá um link para redefinir a senha.",
      !!error
    );
  }

  function getWeek(id) {
    return weeks.find(w => w.id === id);
  }

  function speak(text, rateOverride) {
    if (!("speechSynthesis" in window) || !window.SpeechSynthesisUtterance) {
      toast("Áudio não disponível neste navegador. Leia a frase em voz alta.");
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-GB";
      utterance.rate = typeof rateOverride === "number"
        ? rateOverride
        : (progress.settings?.speechRate ?? 0.88);
      const voices = window.speechSynthesis.getVoices();
      const voice = voices.find(v => /^en-IE/i.test(v.lang))
        || voices.find(v => /^en-GB/i.test(v.lang))
        || voices.find(v => /^en-US/i.test(v.lang));
      if (voice) utterance.voice = voice;
      utterance.onerror = () => toast("Não foi possível reproduzir o áudio. Tente ler a frase em voz alta.");
      window.speechSynthesis.speak(utterance);
    } catch (_) {
      toast("Áudio indisponível. Continue praticando pela leitura.");
    }
  }

  function dayKey(weekId, dayIndex) {
    return `${weekId}:${dayIndex}`;
  }

  function getDayChecks(weekId, dayIndex) {
    const raw = progress.dayChecks?.[dayKey(weekId, dayIndex)];
    return Array.isArray(raw) && raw.length === 5 ? raw : [false, false, false, false, false];
  }

  function getDayVariations(weekId, dayIndex) {
    const raw = progress.variations?.[dayKey(weekId, dayIndex)];
    return Array.isArray(raw) && raw.length === 5 ? raw : ["", "", "", "", ""];
  }

  function isDayComplete(weekId, dayIndex) {
    return getDayChecks(weekId, dayIndex).filter(Boolean).length >= 3;
  }

  function isDayUnlocked(weekId, dayIndex) {
    return !progress.settings?.sequentialDays || dayIndex === 0 || isDayComplete(weekId, dayIndex - 1);
  }

  function isWeekComplete(weekId) {
    const daysDone = Array.from({ length: 7 }, (_, i) => isDayComplete(weekId, i)).filter(Boolean).length;
    const test = progress.tests?.[weekId];
    return Boolean(progress.weeks?.[String(weekId)]) || daysDone >= 5 || (test && Number(test.total) >= 4);
  }

  function isWeekUnlocked(weekId) {
    return !progress.settings?.sequentialDays || weekId === 1 || isWeekComplete(weekId - 1);
  }

  function updateDayModeButton() {
    const b = $("#dayModeToggle");
    if (!b) return;
    const on = progress.settings?.sequentialDays !== false;
    b.textContent = `Progressão sequencial: ${on ? "ligada" : "desligada"}`;
    b.setAttribute("aria-pressed", String(on));
  }

  function toggleDayMode() {
    progress.settings = progress.settings || {};
    progress.settings.sequentialDays = progress.settings.sequentialDays === false;
    persist();
    renderWeek();
    updateDayModeButton();
    toast(progress.settings.sequentialDays ? "Dias bloqueados até concluir a aula anterior." : "Todos os dias foram liberados.");
  }

  function recordTimerStudySegment() {
    const elapsed=Math.max(0,activeTimerDuration-activeTimerLeft),additional=elapsed-timerLastRecordedElapsed;
    if(additional<1)return;
    LearningCore.recordStudySession(progress,{weekId:activeWeek,dayIndex:activeDay,seconds:additional,type:"homework"});
    timerLastRecordedElapsed=elapsed;persist();
  }
  function stopHomeworkTimer(reset=false){
    if(activeTimerInterval){clearInterval(activeTimerInterval);activeTimerInterval=null;}
    recordTimerStudySegment();
    if(reset){activeTimerLeft=activeTimerDuration;timerLastRecordedElapsed=0;}
    const d=$("#homeworkTimer");if(d)d.textContent=formatTimer(activeTimerLeft);
    const b=$("#timerStart");if(b)b.textContent="Iniciar";
  }
  function formatTimer(seconds){const m=Math.floor(seconds/60),s=seconds%60;return `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;}
  function startHomeworkTimer(){
    if(activeTimerInterval)return;
    if(activeTimerLeft<=0){activeTimerLeft=activeTimerDuration;timerLastRecordedElapsed=0;}
    const b=$("#timerStart");if(b)b.textContent="Pausar";
    activeTimerInterval=setInterval(()=>{
      if(activeTimerLeft>0)activeTimerLeft--;
      const d=$("#homeworkTimer");if(d)d.textContent=formatTimer(activeTimerLeft);
      if(activeTimerLeft<=0){clearInterval(activeTimerInterval);activeTimerInterval=null;recordTimerStudySegment();if(b)b.textContent="Concluído";toast("Tempo do dever de casa concluído.");}
    },1000);
  }
  function pauseHomeworkTimer(){if(activeTimerInterval){clearInterval(activeTimerInterval);activeTimerInterval=null;recordTimerStudySegment();const b=$("#timerStart");if(b)b.textContent="Continuar";}}


  function renderNav() {
    const nav = $("#weekNav");
    if (!nav) return;
    nav.innerHTML = "";
    weeks.forEach(w => {
      const unlocked = isWeekUnlocked(w.id);
      const done = isWeekComplete(w.id);
      const b = document.createElement("button");
      b.className = "week-link";
      b.type = "button";
      b.disabled = !unlocked;
      b.setAttribute("aria-current", w.id === activeWeek ? "page" : "false");
      b.innerHTML = `<span class="week-num">${unlocked ? w.id : "🔒"}</span><span>${escapeHtml(w.title)}</span>${done ? '<span class="done" aria-label="concluída">✓</span>' : ""}`;
      b.addEventListener("click", () => {
        if (!unlocked) return;
        stopHomeworkTimer(true);
        activeWeek = w.id;
        activeDay = 0;
        flashIndex = 0;
        simIndex = 0;
        simTurn = 0;
        renderWeek();
        $("#sidebar")?.classList.remove("open");
        $("#menuToggle")?.setAttribute("aria-expanded", "false");
      });
      nav.appendChild(b);
    });
  }

  function renderProgress() {
    const done = weeks.filter(w => isWeekComplete(w.id)).length;
    const q = progress.quiz || { correct: 0, total: 0 };
    const pct = q.total ? Math.round((q.correct / q.total) * 100) : 0;
    const known = (progress.flashcards?.known || []).length;
    const review = (progress.flashcards?.review || []).length;
    const tests = Object.keys(progress.tests || {}).length;
    const studyStats = LearningCore.getStudyStats(progress);
    const hours = Math.floor(studyStats.totalMinutes / 60);
    const remainder = studyStats.totalMinutes % 60;
    const studyLabel = hours ? `${hours}h ${remainder}min` : `${studyStats.totalMinutes} min`;
    if ($("#metricStudyTime")) $("#metricStudyTime").textContent = studyLabel;
    if ($("#studySessionsCount")) $("#studySessionsCount").textContent = `${studyStats.sessions} sessões cronometradas`;

    if ($("#heroWeeks")) $("#heroWeeks").textContent = `${done}/${weeks.length || 8}`;
    if ($("#heroQuiz")) $("#heroQuiz").textContent = `${pct}%`;
    if ($("#metricWeeks")) $("#metricWeeks").textContent = `${done}/${weeks.length || 8}`;
    if ($("#metricQuiz")) $("#metricQuiz").textContent = `${q.correct}/${q.total}`;
    if ($("#metricCards")) $("#metricCards").textContent = String(known);
    if ($("#reviewCount")) $("#reviewCount").textContent = `${review} para revisar`;
    if ($("#metricTests")) $("#metricTests").textContent = `${tests}/${weeks.length || 8}`;
    if ($("#weeksMeter")) $("#weeksMeter").style.width = `${(done / (weeks.length || 8)) * 100}%`;
    if ($("#quizMeter")) $("#quizMeter").style.width = `${pct}%`;

    const hist = $("#testHistory");
    if (hist) {
      hist.innerHTML = "";
      Object.entries(progress.tests || {})
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .forEach(([id, t]) => {
          const s = document.createElement("span");
          s.className = "history-chip";
          s.textContent = `Semana ${id}: ${t.total}/10`;
          hist.appendChild(s);
        });
    }
  }

  function renderWeek() {
    if (!isWeekUnlocked(activeWeek)) activeWeek = 1;
    const w = getWeek(activeWeek);
    renderNav();
    const container = $("#weekContent");
    if (!container) return;

    if (!w) {
      container.innerHTML = '<div class="empty-state">O conteúdo desta semana está indisponível. Confira weeks.js.</div>';
      return;
    }

    const day = activeDay === "test" ? null : (w.days && w.days[activeDay]);
    if (!Array.isArray(w.days) || w.days.length !== 7 || (activeDay !== "test" && !day)) {
      container.innerHTML = '<div class="empty-state">Esta semana está com aulas incompletas. Corrija os dados em weeks.js.</div>';
      return;
    }

    const [title, situation, pattern, dialogue, exercise, answer, homework] = day || [];
    const completedDays = Array.from({ length: 7 }, (_, i) => isDayComplete(w.id, i)).filter(Boolean).length;

    container.innerHTML = `
      <div class="week-header">
        <div>
          <span class="week-tag">SEMANA ${w.id} · ${w.days.length} AULAS + TESTE</span>
          <h2>${escapeHtml(w.title)}</h2>
          <p>${escapeHtml(w.objective || "Objetivo não informado.")}</p>
        </div>
        <span class="week-completion">${completedDays}/7 dias concluídos</span>
      </div>
      <div class="section-grid">
        <section class="panel">
          <h3>Moldes de fala</h3>
          <table class="pattern-table">
            <thead><tr><th>Molde</th><th>Exemplo</th><th>Áudio</th></tr></thead>
            <tbody>
              ${(w.patterns || []).map((p, i) => `
                <tr>
                  <td>${escapeHtml(p[0])}</td>
                  <td>${escapeHtml(p[1])}</td>
                  <td><button class="audio-btn" type="button" data-speak="${i}" aria-label="Ouvir exemplo ${i + 1}">▶ Ouvir</button></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </section>
        <section class="panel">
          <h3>Vocabulário essencial</h3>
          <div class="vocab-list">
            ${(w.vocab || []).map(v => `<span class="vocab-chip"><b>${escapeHtml(v[0])}</b> — ${escapeHtml(v[1])}</span>`).join("")}
          </div>
          <div class="pronunciation-note">
            <b>Dica de pronúncia:</b> ${escapeHtml(w.pronunciationTip || "Priorize clareza, ritmo e palavras-chave.")}
          </div>
        </section>
      </div>
      <div class="day-progress-head">
        <div>
          <span class="week-tag">PROGRESSÃO DAS AULAS</span>
          <p class="mini-copy">Conclua pelo menos 3 dos 5 itens do checklist para liberar o próximo dia.</p>
        </div>
        <button class="btn btn-outline btn-small" id="dayModeToggle" type="button" aria-pressed="true">Progressão sequencial: ligada</button>
      </div>
      <div class="lesson-tabs" role="tablist" aria-label="Aulas da semana">
        ${w.days.map((_, i) => {
          const unlocked = isDayUnlocked(w.id, i);
          const done = isDayComplete(w.id, i);
          return `<button class="lesson-tab ${done ? "is-done" : ""}" type="button" role="tab" aria-selected="${i === activeDay}" data-day="${i}" ${unlocked ? "" : "disabled"} title="${unlocked ? `Dia ${i + 1}` : `Conclua o Dia ${i} para desbloquear`}">${unlocked ? "" : "🔒 "}Dia ${i + 1}${done ? " ✓" : ""}</button>`;
        }).join("")}
        <button class="lesson-tab" type="button" role="tab" aria-selected="${activeDay === "test"}" data-day="test">Teste semanal</button>
      </div>
      ${activeDay === "test" ? renderWeekend(w) : renderLesson(w, day, title, situation, pattern, dialogue, exercise, answer, homework)}
      <div class="interactive-grid">
        <section class="panel">
          <div class="section-head"><h3>Flashcards da semana</h3><span class="saved-status" id="flashCount"></span></div>
          <div id="flashArea"></div>
        </section>
        <section class="panel">
          <h3>Quiz rápido</h3>
          <div id="quizArea"></div>
        </section>
      </div>
      <section class="panel" style="margin-top:16px">
        <h3>Simulação de conversa</h3>
        <div id="simulationArea"></div>
      </section>
      <section class="panel" style="margin-top:16px">
        <h3>Recursos finais do curso</h3>
        <p class="mini-copy">Banco de frases, respostas-modelo para Speaking Test e orientação de revisão estão disponíveis nos recursos finais.</p>
        <button class="btn btn-outline btn-small" id="showExtras" type="button">Abrir recursos finais</button>
        <div id="extrasArea"></div>
      </section>
    `;

    container.querySelectorAll("[data-day]").forEach(b => {
      b.addEventListener("click", () => {
        if (b.disabled) return;
        const next = b.dataset.day === "test" ? "test" : Number(b.dataset.day);
        if (next !== "test" && !isDayUnlocked(w.id, next)) return;
        stopHomeworkTimer(true);
        activeDay = next;
        renderWeek();
      });
    });

    $("#dayModeToggle")?.addEventListener("click", toggleDayMode);
    updateDayModeButton();

    container.querySelectorAll("[data-speak]").forEach(b => {
      b.addEventListener("click", () => speak(w.patterns[Number(b.dataset.speak)][1]));
    });

    if (activeDay !== "test") bindLesson(w, day);
    renderFlashcards(w);
    renderQuiz(w);
    renderSimulation(w);
    $("#showExtras")?.addEventListener("click", renderExtras);
  }

  function renderLesson(w, day, title, situation, pattern, dialogue, exercise, answer, homework) {
    const exerciseOptions = Array.isArray(day?.[7]) ? day[7] : [];
    const savedVars = getDayVariations(w.id, activeDay);
    const checks = getDayChecks(w.id, activeDay);
    const checkedCount = checks.filter(Boolean).length;
    const savedMinutes = Number(progress.settings?.homeworkMinutes);
    const homeworkMinutes = LearningCore.HOMEWORK_MINUTES.includes(savedMinutes) ? savedMinutes : 10;
    if (!activeTimerInterval && activeTimerDuration !== homeworkMinutes * 60) {
      activeTimerDuration = homeworkMinutes * 60;
      activeTimerLeft = activeTimerDuration;
      timerLastRecordedElapsed = 0;
    }

    return `
      <div class="lesson-layout">
        <article class="lesson-main">
          <span class="week-tag">AULA ${activeDay + 1} DE 7 · 60 MINUTOS</span>
          <h3>Dia ${activeDay + 1} — ${escapeHtml(title)}</h3>
          <p class="lesson-situation"><b>Situação:</b> ${escapeHtml(situation)}</p>
          <div class="pattern-banner">Molde do dia: ${escapeHtml(pattern)}</div>

          <div class="step">
            <h4>1. Escuta e repetição · 10 min</h4>
            <div class="phrase">
              <span class="phrase-text">${escapeHtml(dialogue)}</span>
              <button class="audio-btn" id="playDialogue" type="button">▶ Ouvir</button>
            </div>
            <p class="mini-copy">Ouça em blocos curtos. Repita cada bloco três vezes: devagar, em velocidade natural e depois sem olhar.</p>
          </div>

          <div class="step">
            <h4>2. Crie variações · 15 min</h4>
            <div class="variation-box">
              <p>Fale pelo menos cinco frases novas usando o mesmo molde. Suas anotações ficam salvas nesta aula.</p>
              ${[0, 1, 2, 3, 4].map(idx => `
                <input
                  aria-label="Sua frase ${idx + 1}"
                  data-variation="${idx}"
                  value="${escapeHtml(savedVars[idx])}"
                  placeholder="Frase ${idx + 1} (fale em voz alta e anote para revisar)"
                >
              `).join("")}
            </div>
          </div>

          <div class="step">
            <h4>3. Simulação oral · 15 min</h4>
            <p>${escapeHtml(situation)} Responda em voz alta como se estivesse vivendo essa situação. Faça pelo menos quatro turnos de conversa.</p>
            <button class="btn btn-outline btn-small" id="goSimulation" type="button">Praticar simulação interativa ↓</button>
          </div>

          <div class="step">
            <h4>4. Exercício rápido · 10 min</h4>
            <div class="exercise">
              <strong>${escapeHtml(exercise)}</strong>
              ${exerciseOptions.length ? `
                <div class="day-exercise-options">
                  ${exerciseOptions.map((o, i) => `<button type="button" class="quiz-option" data-day-ex="${i}">${String.fromCharCode(65 + i)}. ${escapeHtml(o)}</button>`).join("")}
                </div>
                <p id="dayExerciseFeedback" class="quiz-feedback" aria-live="polite"></p>
              ` : ""}
              <button class="btn btn-outline btn-small answer-toggle" id="showAnswer" type="button">Ver resposta comentada</button>
              <p id="answerText" hidden>${escapeHtml(answer)}</p>
            </div>
          </div>

          <div class="step">
            <h4 id="homeworkHeading">5. Dever de casa · ${homeworkMinutes} min</h4>
            <div class="homework">${escapeHtml(homework)}</div>
            <div class="homework-timer">
              <label class="sr-only" for="timerDuration">Duração do dever de casa</label>
              <select id="timerDuration" aria-label="Duração do dever de casa">
                ${[10, 15, 30, 60].map(minutes => `<option value="${minutes}" ${minutes === homeworkMinutes ? "selected" : ""}>${minutes} min</option>`).join("")}
              </select>
              <span id="homeworkTimer">${formatTimer(activeTimerLeft)}</span>
              <div>
                <button class="btn btn-primary btn-small" id="timerStart" type="button">Iniciar</button>
                <button class="btn btn-outline btn-small" id="timerPause" type="button">Pausar</button>
                <button class="btn btn-outline btn-small" id="timerReset" type="button">Zerar</button>
              </div>
            </div>
          </div>

          <div class="checklist">
            ${[
              "Ouvi e repeti o diálogo",
              "Criei pelo menos cinco variações",
              "Fiz a simulação oral",
              "Respondi ao exercício",
              "Gravei ou pratiquei o dever"
            ].map((t, i) => `
              <label>
                <input type="checkbox" class="lesson-check" data-check="${i}" ${checks[i] ? "checked" : ""}>
                ${escapeHtml(t)}
              </label>
            `).join("")}
          </div>
          <p class="mini-copy" id="dayProgressHint">
            ${checkedCount}/5 itens marcados · ${isDayComplete(w.id, activeDay) ? "Dia concluído" : "marque 3 itens para liberar o próximo dia"}
          </p>
        </article>

        <aside class="lesson-side">
          <div>
            <h4>Meta da aula</h4>
            <p>Conseguir usar o molde do dia em uma situação real, sem precisar montar a frase palavra por palavra.</p>
          </div>
          <div>
            <h4>Regra de ouro</h4>
            <p>Se a pessoa entende o que você precisa, a comunicação funcionou. Corrija primeiro o que atrapalha a mensagem.</p>
          </div>
          <div class="side-actions">
            <button class="btn btn-outline" id="prevDay" type="button" ${activeDay === 0 ? "disabled" : ""}>← Aula anterior</button>
            <button class="btn btn-primary" id="nextDay" type="button">${activeDay === 6 ? "Ir ao teste semanal" : "Próxima aula →"}</button>
          </div>
        </aside>
      </div>
    `;
  }

  function bindLesson(w, day) {
    $("#timerDuration")?.addEventListener("change", event => {
      const minutes = Number(event.target.value);
      if (!LearningCore.HOMEWORK_MINUTES.includes(minutes)) return;
      stopHomeworkTimer(true);
      progress.settings = progress.settings || {};
      progress.settings.homeworkMinutes = minutes;
      activeTimerDuration = minutes * 60;
      activeTimerLeft = activeTimerDuration;
      timerLastRecordedElapsed = 0;
      const timer = $("#homeworkTimer");
      if (timer) timer.textContent = formatTimer(activeTimerLeft);
      const heading = $("#homeworkHeading");
      if (heading) heading.textContent = `5. Dever de casa · ${minutes} min`;
      persist();
    });

    document.querySelectorAll("[data-variation]").forEach(input => {
      input.addEventListener("input", () => {
        const idx = Number(input.dataset.variation);
        const current = getDayVariations(w.id, activeDay).slice();
        current[idx] = input.value;
        progress.variations = progress.variations || {};
        progress.variations[dayKey(w.id, activeDay)] = current;
        persist();
      });
    });

    document.querySelectorAll("[data-day-ex]").forEach(btn => {
      btn.addEventListener("click", () => {
        const chosen = Number(btn.dataset.dayEx);
        const correct = Number.isInteger(day[8]) ? day[8] : 0;
        const feedback = $("#dayExerciseFeedback");
        document.querySelectorAll("[data-day-ex]").forEach(x => {
          x.disabled = true;
          if (Number(x.dataset.dayEx) === correct) x.classList.add("correct");
        });
        if (chosen !== correct) btn.classList.add("wrong");
        if (feedback) {
          feedback.textContent = `${chosen === correct ? "Correto! " : "Vamos revisar. "}${day[5] || "Confira o molde e tente novamente."}`;
        }
      });
    });

    document.querySelectorAll(".lesson-check").forEach(input => {
      input.addEventListener("change", () => {
        const key = dayKey(w.id, activeDay);
        const wasComplete = isDayComplete(w.id, activeDay);
        progress.dayChecks = progress.dayChecks || {};
        const checks = getDayChecks(w.id, activeDay).slice();
        checks[Number(input.dataset.check)] = input.checked;
        progress.dayChecks[key] = checks;
        persist();
        const nowComplete = isDayComplete(w.id, activeDay);
        renderWeek();
        if (!wasComplete && nowComplete) toast("Dia concluído. Próxima aula desbloqueada.");
      });
    });

    $("#timerStart")?.addEventListener("click", () => (activeTimerInterval ? pauseHomeworkTimer() : startHomeworkTimer()));
    $("#timerPause")?.addEventListener("click", pauseHomeworkTimer);
    $("#timerReset")?.addEventListener("click", () => stopHomeworkTimer(true));
    $("#playDialogue")?.addEventListener("click", () => speak(day[3]));
    $("#showAnswer")?.addEventListener("click", () => {
      const ans = $("#answerText");
      const btn = $("#showAnswer");
      if (!ans || !btn) return;
      ans.hidden = !ans.hidden;
      btn.textContent = ans.hidden ? "Ver resposta comentada" : "Ocultar resposta";
    });
    $("#goSimulation")?.addEventListener("click", () => $("#simulationArea")?.scrollIntoView({ behavior: "smooth", block: "center" }));
    $("#prevDay")?.addEventListener("click", () => {
      stopHomeworkTimer(true);
      activeDay = Math.max(0, activeDay - 1);
      renderWeek();
    });
    $("#nextDay")?.addEventListener("click", () => {
      if (activeDay === 6) {
        activeDay = "test";
      } else if (progress.settings?.sequentialDays !== false && !isDayComplete(w.id, activeDay)) {
        toast("Conclua pelo menos 3 itens do checklist para avançar.");
        return;
      } else {
        activeDay++;
      }
      stopHomeworkTimer(true);
      renderWeek();
    });
  }

  function getOrderedWeekFlashcards(w) {
    const raw = [
      ...(w.patterns || []).map(p => ({ front: p[0], back: p[1] })),
      ...(w.vocab || []).map(v => ({ front: v[0], back: v[1] }))
    ].map(item => ({ ...item, key: `${w.id}:${item.front}` }));

    const reviewSet = new Set(progress.flashcards?.review || []);
    const due = raw.filter(c => reviewSet.has(c.key));
    const rest = raw.filter(c => !reviewSet.has(c.key));
    return [...due, ...rest];
  }

  function renderFlashcards(w) {
    const area = $("#flashArea");
    const countEl = $("#flashCount");
    if (!area) return;

    const cards = getOrderedWeekFlashcards(w);
    if (!cards.length) {
      area.innerHTML = '<p class="empty-state">Flashcards indisponíveis para esta semana.</p>';
      return;
    }

    if (flashIndex >= cards.length) flashIndex = 0;
    const card = cards[flashIndex];
    const knownTotal = (progress.flashcards?.known || []).length;
    if (countEl) countEl.textContent = `${flashIndex + 1}/${cards.length} · ${knownTotal} dominados`;

    area.innerHTML = `
      <div class="flashcard" id="flashcard" tabindex="0" role="button" aria-label="Virar flashcard">
        <div class="flash-inner">
          <div class="flash-face"><span class="eyebrow">FRENTE · TOQUE PARA VIRAR</span><strong>${escapeHtml(card.front)}</strong></div>
          <div class="flash-face flash-back"><span class="eyebrow">RESPOSTA</span><strong>${escapeHtml(card.back)}</strong></div>
        </div>
      </div>
      <div class="flash-actions">
        <button class="btn btn-outline btn-small" id="markReview" type="button">↻ Revisar</button>
        <button class="btn btn-primary btn-small" id="markKnown" type="button">✓ Sei</button>
        <button class="btn btn-outline btn-small" id="nextFlash" type="button">Próximo →</button>
      </div>
    `;

    const flip = () => $("#flashcard")?.classList.toggle("flipped");
    $("#flashcard")?.addEventListener("click", flip);
    $("#flashcard")?.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        flip();
      }
    });

    $("#markKnown")?.addEventListener("click", () => {
      LearningCore.markFlashcard(progress, card.key, "known");
      persist();
      flashIndex = (flashIndex + 1) % cards.length;
      renderFlashcards(w);
    });

    $("#markReview")?.addEventListener("click", () => {
      LearningCore.markFlashcard(progress, card.key, "review");
      persist();
      flashIndex = 0;
      renderFlashcards(w);
    });

    $("#nextFlash")?.addEventListener("click", () => {
      flashIndex = (flashIndex + 1) % cards.length;
      renderFlashcards(w);
    });
  }

  function renderQuiz(w) {
    const area = $("#quizArea");
    if (!area) return;
    if (!w.quiz || !w.quiz.length) {
      area.innerHTML = '<p class="empty-state">Quiz indisponível.</p>';
      return;
    }

    area.innerHTML = w.quiz.map((q, i) => `
      <div class="quiz-question">
        <h4>${i + 1}. ${escapeHtml(q.question)}</h4>
        ${q.options.map((o, j) => `<button type="button" class="quiz-option" data-q="${i}" data-o="${j}">${String.fromCharCode(65 + j)}. ${escapeHtml(o)}</button>`).join("")}
        <div class="quiz-feedback" id="quizFeedback${i}" aria-live="polite"></div>
      </div>
    `).join("");

    area.querySelectorAll("[data-q]").forEach(btn => {
      btn.addEventListener("click", () => {
        const qi = Number(btn.dataset.q);
        const oi = Number(btn.dataset.o);
        const q = w.quiz[qi];
        if (!q || quizAnswers[`${w.id}:${qi}`] !== undefined) return;
        const correct = oi === q.correct;
        quizAnswers[`${w.id}:${qi}`] = oi;
        LearningCore.quizResult(progress, correct);
        persist();
        area.querySelectorAll(`[data-q="${qi}"]`).forEach(b => {
          b.disabled = true;
          if (Number(b.dataset.o) === q.correct) b.classList.add("correct");
        });
        if (!correct) btn.classList.add("wrong");
        const fb = $(`#quizFeedback${qi}`);
        if (fb) fb.textContent = `${correct ? "Correto! " : "Não foi dessa vez. "}${q.explanation}`;
      });
    });
  }

  function renderSimulation(w) {
    const area = $("#simulationArea");
    if (!area) return;
    const raw = w.simulation || [];
    const sims = Array.isArray(raw) ? raw : (raw && raw.turns ? [raw] : []);
    if (!sims.length) {
      area.innerHTML = '<p class="empty-state">Simulação indisponível para esta semana.</p>';
      return;
    }

    if (simIndex >= sims.length) simIndex = 0;
    const sim = sims[simIndex];
    if (simTurn >= sim.turns.length) simTurn = 0;
    const turn = sim.turns[simTurn];

    area.innerHTML = `
      <div class="simulation-box">
        <div class="section-head">
          <div>
            <span class="week-tag">ROLEPLAY ${simIndex + 1}/${sims.length}</span>
            <h3>${escapeHtml(sim.title)}</h3>
          </div>
          <button class="btn btn-outline btn-small" id="nextScenario" type="button">Outra situação ↻</button>
        </div>
        <div class="chat-line">
          <small>${escapeHtml(turn.speaker)}</small>
          ${escapeHtml(turn.line)}
          <button class="audio-btn" id="playSim" type="button">▶ Ouvir</button>
        </div>
        <p class="mini-copy">Escolha a resposta que melhor mantém a comunicação. Erros pequenos não anulam uma mensagem compreensível.</p>
        <div class="choice-list">
          ${turn.options.map((o, i) => `<button type="button" class="choice" data-choice="${i}">${escapeHtml(o[0])}</button>`).join("")}
        </div>
        <div id="simFeedback" aria-live="polite"></div>
        <button class="btn btn-primary btn-small" id="continueSim" type="button" hidden>Continuar diálogo →</button>
      </div>
    `;

    $("#playSim")?.addEventListener("click", () => speak(turn.line));

    area.querySelectorAll("[data-choice]").forEach(b => {
      b.addEventListener("click", () => {
        const fbBox = $("#simFeedback");
        if (!fbBox || fbBox.dataset.done) return;
        const opt = turn.options[Number(b.dataset.choice)];
        const f = LearningCore.simulationFeedback({ status: opt?.[1], explanation: opt?.[2] });
        fbBox.dataset.done = "1";
        fbBox.innerHTML = `<div class="feedback-box ${f.status.replaceAll(" ", "-")}"><b>${escapeHtml(f.label)}.</b> ${escapeHtml(f.explanation)}</div>`;
        area.querySelectorAll("[data-choice]").forEach(x => { x.disabled = true; });
        const cont = $("#continueSim");
        if (cont) cont.hidden = false;
      });
    });

    $("#continueSim")?.addEventListener("click", () => {
      simTurn++;
      if (simTurn >= sim.turns.length) {
        simTurn = 0;
        simIndex = (simIndex + 1) % sims.length;
      }
      renderSimulation(w);
    });

    $("#nextScenario")?.addEventListener("click", () => {
      simIndex = (simIndex + 1) % sims.length;
      simTurn = 0;
      renderSimulation(w);
    });
  }

  function renderWeekend(w) {
    return `
      <div class="panel weekend-test">
        <div>
          <span class="week-tag">AVALIAÇÃO · 0 A 10 PONTOS</span>
          <h3>Teste de fim de semana — Semana ${w.id}</h3>
          <p>Faça sem consultar as aulas. O teste combina fala, escuta e uso dos moldes.</p>
        </div>
        <div class="step">
          <h4>Parte A — Speaking</h4>
          <ol>${(w.weekendTest?.speaking || []).map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ol>
          <p class="mini-copy">Grave sua fala ou pratique em voz alta. Faça três perguntas e um diálogo de seis falas.</p>
        </div>
        <div class="step">
          <h4>Parte B — Listening</h4>
          <p>Ouça o texto em inglês, identifique a situação e anote três informações antes de consultar a transcrição.</p>
          <button class="audio-btn" id="testAudio" type="button">▶ Ouvir compreensão</button>
          <details class="listening-transcript">
            <summary>Mostrar transcrição depois de ouvir</summary>
            <p>${escapeHtml(w.weekendTest?.listening || "")}</p>
          </details>
        </div>
        <div class="step">
          <h4>Parte C — Exercícios dos moldes</h4>
          ${(w.weekendTest?.partC || []).map((q, i) => `
            <div class="quiz-question">
              <h4>${escapeHtml(q.question)}</h4>
              ${q.options.map((o, j) => `<button type="button" class="quiz-option" data-test-q="${i}" data-test-o="${j}">${String.fromCharCode(65 + j)}. ${escapeHtml(o)}</button>`).join("")}
              <div class="quiz-feedback" id="testPartFeedback${i}" aria-live="polite"></div>
            </div>
          `).join("") || (w.quiz || []).map((q, i) => `<p><b>${i + 1}.</b> ${escapeHtml(q.question)}</p>`).join("")}
        </div>
        <div class="step">
          <h4>Parte D — Autoavaliação</h4>
          <p class="mini-copy">Marque 0 — ainda não; 1 — com ajuda; 2 — sozinho.</p>
          ${(w.weekendTest?.criteria || []).map((c, i) => `
            <div class="score-row">
              <label for="score${i}">${escapeHtml(c)}</label>
              <select id="score${i}" data-score="${i}">
                <option value="0">0 — ainda não</option>
                <option value="1">1 — com ajuda</option>
                <option value="2">2 — sozinho</option>
              </select>
            </div>
          `).join("")}
          <button class="btn btn-primary" id="calculateScore" type="button">Calcular e salvar resultado</button>
          <div id="scoreResult" aria-live="polite"></div>
        </div>
      </div>
    `;
  }

  function bindWeekendActions() {
    $("#weekContent")?.addEventListener("click", e => {
      const target = e.target;
      if (!(target instanceof Element)) return;

      if (target.id === "testAudio") {
        const w = getWeek(activeWeek);
        speak(w?.weekendTest?.listening || w?.days?.[6]?.[3] || "");
        return;
      }

      const testOptBtn = target.closest("[data-test-q]");
      if (testOptBtn) {
        const i = Number(testOptBtn.getAttribute("data-test-q"));
        const j = Number(testOptBtn.getAttribute("data-test-o"));
        const w = getWeek(activeWeek);
        const q = w?.weekendTest?.partC?.[i];
        if (!q) return;
        const group = document.querySelectorAll(`[data-test-q="${i}"]`);
        group.forEach(b => {
          b.disabled = true;
          if (Number(b.getAttribute("data-test-o")) === q.correct) b.classList.add("correct");
        });
        if (j !== q.correct) testOptBtn.classList.add("wrong");
        const f = $(`#testPartFeedback${i}`);
        if (f) f.textContent = j === q.correct ? "Correto!" : "Revise o molde e confira a resposta destacada.";
        return;
      }

      if (target.id === "calculateScore") {
        const vals = [...document.querySelectorAll("[data-score]")].map(x => Number(x.value));
        const result = LearningCore.scoreWeekendTest(vals);
        progress.tests = progress.tests || {};
        progress.tests[activeWeek] = result;
        if (result.total >= 4) LearningCore.completeWeek(progress, activeWeek);
        persist();
        renderNav();
        const resEl = $("#scoreResult");
        if (resEl) {
          resEl.innerHTML = `
            <div class="score-result">
              <strong>${result.total}/10 pontos</strong><br>
              ${escapeHtml(result.band)}. ${result.total >= 8 ? "Continue reciclando os conteúdos anteriores." : "Use as aulas e os moldes desta semana para reforçar os pontos necessários."}
            </div>
          `;
        }
      }
    });
  }

  function renderExtras() {
    const area = $("#extrasArea");
    if (!area) return;
    if (!extras.survival) {
      area.innerHTML = '<p class="empty-state">Recursos finais indisponíveis.</p>';
      return;
    }

    area.innerHTML = `
      <div class="resource-grid">
        <div>
          <h4>Banco de frases de sobrevivência</h4>
          <div class="resource-list">
            ${(extras.survival || []).map(p => `
              <div class="resource-item">
                <strong>${escapeHtml(p[0])} <button class="audio-btn" type="button" data-extra-audio="${escapeHtml(p[0])}">▶</button></strong>
                ${escapeHtml(p[1])}
              </div>
            `).join("")}
          </div>
        </div>
        <div>
          <h4>Modelos para Speaking Test</h4>
          <div class="resource-list">
            ${(extras.speaking || []).map(p => `
              <div class="resource-item">
                <strong>${escapeHtml(p[0])}</strong>
                ${escapeHtml(p[1])}
                <button class="audio-btn" type="button" data-extra-audio="${escapeHtml(p[1])}">▶ Ouvir</button>
              </div>
            `).join("")}
          </div>
          <h4>Quando travar</h4>
          <ul>${(extras.review || []).map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
          <p class="mini-copy">${escapeHtml(extras.officialNote || "")}</p>
        </div>
      </div>
    `;

    area.querySelectorAll("[data-extra-audio]").forEach(b => {
      b.addEventListener("click", () => speak(b.dataset.extraAudio));
    });
  }

  $("#authOpen")?.addEventListener("click", () => {
    openAuth();
    if (currentUser) {
      setAuthMessage(`Conectado como ${currentUser.email}. Seu progresso é sincronizado automaticamente.`);
    }
  });
  $("#authClose")?.addEventListener("click", closeAuth);
  $("#authBackdrop")?.addEventListener("click", e => {
    if (e.target.id === "authBackdrop") closeAuth();
  });
  $("#authForm")?.addEventListener("submit", e => {
    e.preventDefault();
    void signIn();
  });
  $("#signUpBtn")?.addEventListener("click", () => void signUp());
  $("#resetPassword")?.addEventListener("click", () => void sendPasswordReset());
  $("#signOutBtn")?.addEventListener("click", async () => {
    if (!supabaseClient) return;
    const { error } = await supabaseClient.auth.signOut();
    if (error) {
      setAuthMessage(error.message, true);
    } else {
      await applySession(null);
      setAuthMessage("Você saiu da conta.");
    }
  });
  $("#newPasswordForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    const password = $("#newPassword")?.value || "";
    if (password.length < 8) return setAuthMessage("Use pelo menos 8 caracteres.", true);
    const { error } = await supabaseClient.auth.updateUser({ password });
    if (error) {
      setAuthMessage(error.message, true);
    } else {
      if ($("#newPasswordForm")) $("#newPasswordForm").hidden = true;
      if ($("#newPassword")) $("#newPassword").value = "";
      setAuthMessage("Senha atualizada com sucesso.");
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && $("#authBackdrop") && !$("#authBackdrop").hidden) closeAuth();
  });

  $("#menuToggle")?.addEventListener("click", () => {
    const open = $("#sidebar")?.classList.toggle("open");
    $("#menuToggle")?.setAttribute("aria-expanded", String(Boolean(open)));
  });

  $("#resetProgress")?.addEventListener("click", () => {
    if (!confirm("Tem certeza de que deseja apagar todo o progresso salvo neste dispositivo?")) return;
    progress = LearningCore.createEmptyProgress();
    quizAnswers = {};
    try { storage?.removeItem(STORAGE_KEY); } catch (_) {}
    persist();
    renderWeek();
    toast("Progresso zerado.");
  });

  bindWeekendActions();

  if (!weeks.length) {
    if ($("#weekContent")) {
      $("#weekContent").innerHTML = '<div class="empty-state">Não foi possível carregar as semanas. Verifique se weeks.js está presente e válido.</div>';
    }
  } else {
    void initializeCloud();
  }
})();
