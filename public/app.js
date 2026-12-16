
(function(){
"use strict";
const curriculum = window.CURRICULUM || {};
const weeks = Array.isArray(curriculum.weeks) ? curriculum.weeks : [];
const extras = curriculum.extras || {};
const $ = s => document.querySelector(s);
function getStorage(){try{return window.localStorage;}catch(_){return null;}}
const nativeStorage = getStorage();
let currentUser = null, syncReady = false, supabaseClient = null, syncTimer = null, authBusy = false, migratedGuestProgress = false;
const storage = nativeStorage ? {
  getItem: key => nativeStorage.getItem(currentUser ? `${key}:${currentUser.id}` : key),
  setItem: (key, value) => nativeStorage.setItem(currentUser ? `${key}:${currentUser.id}` : key, value),
  removeItem: key => nativeStorage.removeItem(currentUser ? `${key}:${currentUser.id}` : key)
} : null;
let progress = LearningCore.loadProgress(storage);
let activeWeek = 1, activeDay = 0, flashIndex = 0, quizAnswers = {}, simIndex = 0, simTurn = 0, weekendValues = [0,0,0,0,0];
let toastTimer, activeTimerInterval=null, activeTimerLeft=600;
function toast(msg){const el=$("#toast");el.textContent=msg;el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),2600);}
function persist(){
 const ok=LearningCore.saveProgress(progress,storage);
 $("#saveStatus").textContent=ok?(currentUser?"Salvo neste dispositivo · sincronizando":"Salvo neste dispositivo"):"Não foi possível salvar neste navegador";
 renderProgress();
 if(currentUser && syncReady) scheduleCloudSave();
}
function setAuthMessage(message,error=false){const el=$("#authMessage");if(!el)return;el.textContent=message;el.classList.toggle("sync-error",!!error);}
function setAuthBusy(busy){authBusy=busy;["#signInBtn","#signUpBtn","#resetPassword"].forEach(sel=>{const el=$(sel);if(el)el.disabled=busy;});}
function openAuth(){const back=$("#authBackdrop");back.hidden=false;$("#authEmail").focus();}
function closeAuth(){$("#authBackdrop").hidden=true;setAuthMessage("");}
function updateAccountUI(){
 const status=$("#accountStatus"),open=$("#authOpen"),out=$("#signOutBtn");
 if(currentUser){status.textContent=currentUser.email||"Conta conectada";open.textContent="Minha conta";out.hidden=false;$("#authForm").hidden=true;$("#resetPassword").hidden=true;}
 else{status.textContent=supabaseClient?"Não conectado":"Configuração pendente";open.textContent="Entrar / Criar conta";out.hidden=true;$("#authForm").hidden=false;$("#resetPassword").hidden=false;}
}
function scheduleCloudSave(){
 if(syncTimer)window.clearTimeout(syncTimer);
 $("#saveStatus").textContent="Sincronização pendente…";
 syncTimer=window.setTimeout(saveCloudProgress,650);
}
async function saveCloudProgress(){
 if(!supabaseClient||!currentUser||!syncReady)return;
 const snapshot=JSON.parse(JSON.stringify(progress));
 const {error}=await supabaseClient.from("learning_progress").upsert({user_id:currentUser.id,progress:snapshot,updated_at:new Date().toISOString()},{onConflict:"user_id"});
 if(error){$("#saveStatus").textContent="Salvo localmente · falha na nuvem";console.error("Supabase sync:",error.message);}
 else $("#saveStatus").textContent="Sincronizado com sua conta";
}
async function loadCloudProgress(user){
 syncReady=false;
 $("#saveStatus").textContent="Carregando progresso da nuvem…";
 const {data,error}=await supabaseClient.from("learning_progress").select("progress").eq("user_id",user.id).maybeSingle();
 if(error){const local=nativeStorage?.getItem(`irishEnglishProgress:${user.id}`);progress=LearningCore.loadProgress(local?{getItem:()=>local}:null);$("#saveStatus").textContent="Erro ao carregar nuvem · cópia local preservada; recarregue quando estiver online";console.error("Supabase load:",error.message);syncReady=false;renderProgress();renderWeek();return;}
 if(data&&data.progress){progress=LearningCore.loadProgress({getItem:()=>JSON.stringify(data.progress)});}
 else {
   const local=nativeStorage?.getItem(`irishEnglishProgress:${user.id}`);
   const guest=nativeStorage?.getItem("irishEnglishProgress");
   if(local)progress=LearningCore.loadProgress({getItem:()=>local});
   else if(guest){progress=LearningCore.loadProgress({getItem:()=>guest});migratedGuestProgress=true;}
 }
 LearningCore.saveProgress(progress,storage);
 if(migratedGuestProgress){try{nativeStorage?.removeItem("irishEnglishProgress");}catch(_){}migratedGuestProgress=false;}
 syncReady=true;
 if(!data) await saveCloudProgress();
 else $("#saveStatus").textContent="Progresso sincronizado";
 renderProgress();renderWeek();
}
async function applySession(session){
 const nextUser=session?.user||null;
 if(nextUser?.id===currentUser?.id){updateAccountUI();return;}
 currentUser=nextUser;syncReady=false;updateAccountUI();
 if(currentUser) await loadCloudProgress(currentUser);
 else {progress=LearningCore.loadProgress(storage);renderProgress();renderWeek();$("#saveStatus").textContent="Salvo neste dispositivo";}
}
async function initializeCloud(){
 const cfg=window.SUPABASE_CONFIG||{};
 if(!cfg.url||!cfg.anonKey||cfg.url.includes("SEU-PROJETO")||cfg.anonKey.includes("SUA_CHAVE")){
   updateAccountUI();$("#saveStatus").textContent="Configure o Supabase para ativar login e sincronização";renderProgress();renderWeek();return;
 }
 if(!window.supabase?.createClient){$("#saveStatus").textContent="Não foi possível carregar o cliente Supabase";renderProgress();renderWeek();return;}
 supabaseClient=window.supabase.createClient(cfg.url,cfg.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 supabaseClient.auth.onAuthStateChange((event,session)=>{if(event==="PASSWORD_RECOVERY"){openAuth();$("#newPasswordForm").hidden=false;setAuthMessage("Defina uma nova senha para sua conta.");}void applySession(session);});
 const {data,error}=await supabaseClient.auth.getSession();
 if(error)console.error("Supabase session:",error.message);
 if(data?.session)await applySession(data.session);
 else{updateAccountUI();renderProgress();renderWeek();$("#saveStatus").textContent="Entre para sincronizar entre dispositivos";}
}
async function signIn(){
 if(authBusy||!supabaseClient)return setAuthMessage("Supabase ainda não está configurado.",true);
 setAuthBusy(true);setAuthMessage("Validando acesso…");
 const {data,error}=await supabaseClient.auth.signInWithPassword({email:$("#authEmail").value.trim(),password:$("#authPassword").value});
 setAuthBusy(false);
 if(error){setAuthMessage(error.message,true);return;}
 await applySession(data.session);setAuthMessage("Login realizado. Seu progresso está sincronizado.");window.setTimeout(closeAuth,900);
}
async function signUp(){
 if(authBusy||!supabaseClient)return setAuthMessage("Supabase ainda não está configurado.",true);
 setAuthBusy(true);setAuthMessage("Criando sua conta…");
 const {data,error}=await supabaseClient.auth.signUp({email:$("#authEmail").value.trim(),password:$("#authPassword").value,options:{emailRedirectTo:window.location.origin+window.location.pathname}});
 setAuthBusy(false);
 if(error){setAuthMessage(error.message,true);return;}
 if(data.session){await applySession(data.session);setAuthMessage("Conta criada e conectada.");window.setTimeout(closeAuth,900);}
 else setAuthMessage("Conta criada. Confirme o e-mail enviado pelo Supabase e depois faça login.");
}
async function sendPasswordReset(){
 if(authBusy||!supabaseClient)return setAuthMessage("Supabase ainda não está configurado.",true);
 const email=$("#authEmail").value.trim();if(!email)return setAuthMessage("Informe seu e-mail primeiro.",true);
 setAuthBusy(true);const {error}=await supabaseClient.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+window.location.pathname});setAuthBusy(false);
 setAuthMessage(error?error.message:"Se o endereço estiver cadastrado, você receberá um link para redefinir a senha.",!!error);
}
function getWeek(id){return weeks.find(w=>w.id===id);}
function speak(text){
  if(!("speechSynthesis" in window) || !window.SpeechSynthesisUtterance){toast("Áudio não disponível neste navegador. Leia a frase em voz alta.");return;}
  try{window.speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.lang="en-GB";u.rate=.88;
    const voices=window.speechSynthesis.getVoices();const voice=voices.find(v=>/^en-GB/i.test(v.lang))||voices.find(v=>/^en-US/i.test(v.lang));if(voice)u.voice=voice;
    u.onerror=()=>toast("Não foi possível reproduzir o áudio. Tente ler a frase em voz alta.");window.speechSynthesis.speak(u);
  }catch(e){toast("Áudio indisponível. Continue praticando pela leitura.");}
}
function dayKey(weekId,dayIndex){return `${weekId}:${dayIndex}`;}
function getDayChecks(weekId,dayIndex){return progress.dayChecks?.[dayKey(weekId,dayIndex)]||[false,false,false,false,false];}
function isDayComplete(weekId,dayIndex){return getDayChecks(weekId,dayIndex).filter(Boolean).length>=3;}
function isDayUnlocked(weekId,dayIndex){return !progress.settings?.sequentialDays||dayIndex===0||isDayComplete(weekId,dayIndex-1);}function isWeekComplete(weekId){const days=Array.from({length:7},(_,i)=>isDayComplete(weekId,i)).filter(Boolean).length;const test=progress.tests?.[weekId];return days>=5||(test&&Number(test.total)>=4);}
function isWeekUnlocked(weekId){return !progress.settings?.sequentialDays||weekId===1||isWeekComplete(weekId-1);}
function updateDayModeButton(){const b=$("#dayModeToggle");if(b){const on=progress.settings?.sequentialDays!==false;b.textContent=`Progressão sequencial: ${on?"ligada":"desligada"}`;b.setAttribute("aria-pressed",String(on));}}
function toggleDayMode(){progress.settings=progress.settings||{};progress.settings.sequentialDays=progress.settings.sequentialDays===false;persist();renderWeek();updateDayModeButton();toast(progress.settings.sequentialDays?"Dias bloqueados até concluir a aula anterior.":"Todos os dias foram liberados.");}
function stopHomeworkTimer(reset=false){if(activeTimerInterval){clearInterval(activeTimerInterval);activeTimerInterval=null;}if(reset)activeTimerLeft=600;const d=$("#homeworkTimer");if(d)d.textContent=formatTimer(activeTimerLeft);const b=$("#timerStart");if(b)b.textContent="Iniciar";}
function formatTimer(seconds){const m=Math.floor(seconds/60),s=seconds%60;return `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;}
function startHomeworkTimer(){if(activeTimerInterval)return;const b=$("#timerStart");if(b)b.textContent="Pausar";activeTimerInterval=setInterval(()=>{if(activeTimerLeft>0)activeTimerLeft--;const d=$("#homeworkTimer");if(d)d.textContent=formatTimer(activeTimerLeft);if(activeTimerLeft<=0){clearInterval(activeTimerInterval);activeTimerInterval=null;if(b)b.textContent="Concluído";toast("Tempo do dever de casa concluído.");}},1000);}
function pauseHomeworkTimer(){if(activeTimerInterval){clearInterval(activeTimerInterval);activeTimerInterval=null;const b=$("#timerStart");if(b)b.textContent="Continuar";}}
function renderNav(){const nav=$("#weekNav");nav.innerHTML="";weeks.forEach(w=>{const unlocked=isWeekUnlocked(w.id),done=isWeekComplete(w.id);const b=document.createElement("button");b.className="week-link";b.disabled=!unlocked;b.setAttribute("aria-current",w.id===activeWeek?"page":"false");b.innerHTML=`<span class="week-num">${unlocked?w.id:"🔒"}</span><span>${escapeHtml(w.title)}</span>${done?'<span class="done" aria-label="concluída">✓</span>':""}`;b.addEventListener("click",()=>{if(!unlocked)return;stopHomeworkTimer(true);activeWeek=w.id;activeDay=0;renderWeek();$("#sidebar").classList.remove("open");$("#menuToggle").setAttribute("aria-expanded","false");});nav.appendChild(b);});}
function renderProgress(){
 const done=Math.max(Object.values(progress.weeks).filter(Boolean).length,weeks.filter(w=>isWeekComplete(w.id)).length);const q=progress.quiz||{correct:0,total:0};const pct=q.total?Math.round(q.correct/q.total*100):0;const known=(progress.flashcards.known||[]).length;const review=(progress.flashcards.review||[]).length;const tests=Object.keys(progress.tests||{}).length;
 $("#heroWeeks").textContent=`${done}/8`;$("#heroQuiz").textContent=`${pct}%`;$("#metricWeeks").textContent=`${done}/8`;$("#metricQuiz").textContent=`${q.correct}/${q.total}`;$("#metricCards").textContent=known;$("#reviewCount").textContent=`${review} para revisar` ;$("#metricTests").textContent=`${tests}/8`;$("#weeksMeter").style.width=`${done/8*100}%`;$("#quizMeter").style.width=`${pct}%`;
 const hist=$("#testHistory");hist.innerHTML="";Object.entries(progress.tests||{}).sort((a,b)=>+a[0]-+b[0]).forEach(([id,t])=>{const s=document.createElement("span");s.className="history-chip";s.textContent=`Semana ${id}: ${t.total}/10`;hist.appendChild(s);});
}
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function renderWeek(){
 if(!isWeekUnlocked(activeWeek))activeWeek=1;const w=getWeek(activeWeek);renderNav();if(!w){$("#weekContent").innerHTML='<div class="empty-state">O conteúdo desta semana está indisponível. Confira weeks.js.</div>';return;}
 const day=activeDay==="test"?null:(w.days&&w.days[activeDay]);if(!Array.isArray(w.days)||w.days.length!==7||(activeDay!=="test"&&!day)){$("#weekContent").innerHTML='<div class="empty-state">Esta semana está com aulas incompletas. Corrija os dados em weeks.js.</div>';return;}
 const [title,situation,pattern,dialogue,exercise,answer,homework]=day||[];
 $("#weekContent").innerHTML=`
 <div class="week-header"><div><span class="week-tag">SEMANA ${w.id} · ${w.days.length} AULAS + TESTE</span><h2>${escapeHtml(w.title)}</h2><p>${escapeHtml(w.objective||"Objetivo não informado.")}</p></div><span class="week-completion">${Array.from({length:7},(_,i)=>isDayComplete(w.id,i)).filter(Boolean).length}/7 dias concluídos</span></div>
 <div class="section-grid">
  <section class="panel"><h3>Moldes de fala</h3><table class="pattern-table"><thead><tr><th>Molde</th><th>Exemplo</th><th>Áudio</th></tr></thead><tbody>${(w.patterns||[]).map((p,i)=>`<tr><td>${escapeHtml(p[0])}</td><td>${escapeHtml(p[1])}</td><td><button class="audio-btn" data-speak="${i}" aria-label="Ouvir exemplo ${i+1}">▶ Ouvir</button></td></tr>`).join("")}</tbody></table></section>
  <section class="panel"><h3>Vocabulário essencial</h3><div class="vocab-list">${(w.vocab||[]).map(v=>`<span class="vocab-chip"><b>${escapeHtml(v[0])}</b> — ${escapeHtml(v[1])}</span>`).join("")}</div><div class="pronunciation-note"><b>Dica de pronúncia:</b> ${escapeHtml(w.pronunciationTip||"Priorize clareza, ritmo e palavras-chave.")}</div></section>
 </div>
 <div class="day-progress-head"><div><span class="week-tag">PROGRESSÃO DAS AULAS</span><p class="mini-copy">Conclua pelo menos 3 dos 5 itens do checklist para liberar o próximo dia.</p></div><button class="btn btn-outline btn-small" id="dayModeToggle" type="button" aria-pressed="true">Progressão sequencial: ligada</button></div>
 <div class="lesson-tabs" role="tablist" aria-label="Aulas da semana">${w.days.map((d,i)=>{const unlocked=isDayUnlocked(w.id,i),done=isDayComplete(w.id,i);return `<button class="lesson-tab ${done?"is-done":""}" role="tab" aria-selected="${i===activeDay}" data-day="${i}" ${unlocked?"":"disabled"} title="${unlocked?`Dia ${i+1}`:`Conclua o Dia ${i} para desbloquear`}">${unlocked?"":"🔒 "}Dia ${i+1}${done?" ✓":""}</button>`;}).join("")}<button class="lesson-tab" role="tab" aria-selected="false" data-day="test">Teste semanal</button></div>
 ${activeDay==="test"?renderWeekend(w):renderLesson(w,day,title,situation,pattern,dialogue,exercise,answer,homework)}
 <div class="interactive-grid"><section class="panel"><div class="section-head"><h3>Flashcards da semana</h3><span class="saved-status" id="flashCount"></span></div><div id="flashArea"></div></section><section class="panel"><h3>Quiz rápido</h3><div id="quizArea"></div></section></div>
 <section class="panel" style="margin-top:16px"><h3>Simulação de conversa</h3><div id="simulationArea"></div></section>
 <section class="panel" style="margin-top:16px"><h3>Recursos finais do curso</h3><p class="mini-copy">Banco de frases, respostas-modelo para Speaking Test e orientação de revisão estão disponíveis no final da Semana 8.</p><button class="btn btn-outline btn-small" id="showExtras">Abrir recursos finais</button><div id="extrasArea"></div></section>`;
 document.querySelectorAll("[data-day]").forEach(b=>b.addEventListener("click",()=>{if(b.disabled)return;const next=b.dataset.day==="test"?"test":Number(b.dataset.day);if(next!=="test"&&!isDayUnlocked(w.id,next))return;stopHomeworkTimer(true);activeDay=next;renderWeek();}));
 $("#dayModeToggle").addEventListener("click",toggleDayMode);updateDayModeButton();
 document.querySelectorAll("[data-speak]").forEach(b=>b.addEventListener("click",()=>speak(w.patterns[Number(b.dataset.speak)][1])));
 if(activeDay!=="test") bindLesson(w,day);
 renderFlashcards(w);renderQuiz(w);renderSimulation(w);
 $("#showExtras").addEventListener("click",renderExtras);
}
function renderLesson(w,day,title,situation,pattern,dialogue,exercise,answer,homework){
 const exerciseOptions=day?.[7]||[];const exerciseCorrect=Number.isInteger(day?.[8])?day[8]:0;
 return `<div class="lesson-layout"><article class="lesson-main"><span class="week-tag">AULA ${activeDay+1} DE 7 · 60 MINUTOS</span><h3>Dia ${activeDay+1} — ${escapeHtml(title)}</h3><p class="lesson-situation"><b>Situação:</b> ${escapeHtml(situation)}</p><div class="pattern-banner">Molde do dia: ${escapeHtml(pattern)}</div>
 <div class="step"><h4>1. Escuta e repetição · 10 min</h4><div class="phrase"><span class="phrase-text">${escapeHtml(dialogue)}</span><button class="audio-btn" id="playDialogue">▶ Ouvir</button></div><p class="mini-copy">Ouça em blocos curtos. Repita cada bloco três vezes: devagar, em velocidade natural e depois sem olhar.</p></div>
 <div class="step"><h4>2. Crie variações · 15 min</h4><div class="variation-box"><p>Fale pelo menos cinco frases novas usando o mesmo molde. Use informações reais ou uma situação imaginária na Irlanda.</p>${[1,2,3,4,5].map(n=>`<input aria-label="Sua frase ${n}" placeholder="Frase ${n} (opcional, escreva depois de falar)">`).join("")}</div></div>
 <div class="step"><h4>3. Simulação oral · 15 min</h4><p>${escapeHtml(situation)} Responda em voz alta como se estivesse vivendo essa situação. Faça pelo menos quatro turnos de conversa.</p><button class="btn btn-outline btn-small" id="goSimulation">Praticar simulação interativa ↓</button></div>
 <div class="step"><h4>4. Exercício rápido · 10 min</h4><div class="exercise"><strong>${escapeHtml(exercise)}</strong>${exerciseOptions.length?`<div class="day-exercise-options">${exerciseOptions.map((o,i)=>`<button type="button" class="quiz-option" data-day-ex="${i}">${String.fromCharCode(65+i)}. ${escapeHtml(o)}</button>`).join("")}</div><p id="dayExerciseFeedback" class="quiz-feedback" aria-live="polite"></p>`:""}<button class="btn btn-outline btn-small answer-toggle" id="showAnswer">Ver resposta comentada</button><p id="answerText" hidden>${escapeHtml(answer)}</p></div></div>
 <div class="step"><h4>5. Dever de casa · 10 min</h4><div class="homework">${escapeHtml(homework)}</div><div class="homework-timer"><span id="homeworkTimer">${formatTimer(activeTimerLeft)}</span><div><button class="btn btn-primary btn-small" id="timerStart" type="button">Iniciar</button><button class="btn btn-outline btn-small" id="timerPause" type="button">Pausar</button><button class="btn btn-outline btn-small" id="timerReset" type="button">Zerar</button></div></div></div>
 <div class="checklist">${["Ouvi e repeti o diálogo","Criei pelo menos cinco variações","Fiz a simulação oral","Respondi ao exercício","Gravei ou pratiquei o dever"].map((t,i)=>`<label><input type="checkbox" class="lesson-check" data-check="${i}" ${getDayChecks(w.id,activeDay)[i]?"checked":""}> ${t}</label>`).join("")}</div><p class="mini-copy" id="dayProgressHint">${getDayChecks(w.id,activeDay).filter(Boolean).length}/5 itens marcados · ${isDayComplete(w.id,activeDay)?"Dia concluído":"marque 3 itens para liberar o próximo dia"}</p>
 </article><aside class="lesson-side"><div><h4>Meta da aula</h4><p>Conseguir usar o molde do dia em uma situação real, sem precisar montar a frase palavra por palavra.</p></div><div><h4>Regra de ouro</h4><p>Se a pessoa entende o que você precisa, a comunicação funcionou. Corrija primeiro o que atrapalha a mensagem.</p></div><div class="side-actions"><button class="btn btn-outline" id="prevDay" ${activeDay===0?"disabled":""}>← Aula anterior</button><button class="btn btn-primary" id="nextDay">${activeDay===6?"Ir ao teste semanal":"Próxima aula →"}</button></div></aside></div>`;
}
function bindLesson(w,day){
 document.querySelectorAll("[data-day-ex]").forEach(btn=>btn.addEventListener("click",()=>{const chosen=Number(btn.dataset.dayEx),correct=Number.isInteger(day[8])?day[8]:0,feedback=$("#dayExerciseFeedback");document.querySelectorAll("[data-day-ex]").forEach(x=>{x.disabled=true;if(Number(x.dataset.dayEx)===correct)x.classList.add("correct");});if(chosen!==correct)btn.classList.add("wrong");feedback.textContent=`${chosen===correct?"Correto! ":"Vamos revisar. "}${day[5]||"Confira o molde e tente novamente."}`;}));
 document.querySelectorAll(".lesson-check").forEach(input=>input.addEventListener("change",()=>{const key=dayKey(w.id,activeDay);progress.dayChecks=progress.dayChecks||{};const checks=getDayChecks(w.id,activeDay).slice();checks[Number(input.dataset.check)]=input.checked;progress.dayChecks[key]=checks;persist();const wasComplete=isDayComplete(w.id,activeDay);renderWeek();if(wasComplete)toast("Dia concluído. Próxima aula desbloqueada.");}));
 $("#timerStart").addEventListener("click",()=>activeTimerInterval?pauseHomeworkTimer():startHomeworkTimer());
 $("#timerPause").addEventListener("click",pauseHomeworkTimer);
 $("#timerReset").addEventListener("click",()=>{stopHomeworkTimer(true);});
 $("#playDialogue").addEventListener("click",()=>speak(day[3]));
 $("#showAnswer").addEventListener("click",()=>{$("#answerText").hidden=!$("#answerText").hidden;$("#showAnswer").textContent=$("#answerText").hidden?"Ver resposta comentada":"Ocultar resposta";});
 $("#goSimulation").addEventListener("click",()=>$("#simulationArea").scrollIntoView({behavior:"smooth",block:"center"}));
 $("#prevDay").addEventListener("click",()=>{stopHomeworkTimer(true);activeDay=Math.max(0,activeDay-1);renderWeek();});
 $("#nextDay").addEventListener("click",()=>{if(activeDay===6){activeDay="test";}else if(progress.settings?.sequentialDays!==false&&!isDayComplete(w.id,activeDay)){toast("Conclua pelo menos 3 itens do checklist para avançar.");return;}else activeDay++;stopHomeworkTimer(true);renderWeek();});
}
function renderFlashcards(w){
 const cards=[...(w.patterns||[]).map(p=>({front:p[0],back:p[1]})),...(w.vocab||[]).map(v=>({front:v[0],back:v[1]}))];
 if(!cards.length){$("#flashArea").innerHTML='<p class="empty-state">Flashcards indisponíveis para esta semana.</p>';return;}
 if(flashIndex>=cards.length)flashIndex=0;const card=cards[flashIndex];const key=`${w.id}:${card.front}`;
 $("#flashCount").textContent=`${flashIndex+1}/${cards.length} · ${progress.flashcards.known.length} dominados`;
 $("#flashArea").innerHTML=`<div class="flashcard" id="flashcard" tabindex="0" role="button" aria-label="Virar flashcard"><div class="flash-inner"><div class="flash-face"><span class="eyebrow">FRENTE · TOQUE PARA VIRAR</span><strong>${escapeHtml(card.front)}</strong></div><div class="flash-face flash-back"><span class="eyebrow">RESPOSTA</span><strong>${escapeHtml(card.back)}</strong></div></div></div><div class="flash-actions"><button class="btn btn-outline btn-small" id="markReview">↻ Revisar</button><button class="btn btn-primary btn-small" id="markKnown">✓ Sei</button><button class="btn btn-outline btn-small" id="nextFlash">Próximo →</button></div>`;
 const flip=()=>$("#flashcard").classList.toggle("flipped");$("#flashcard").addEventListener("click",flip);$("#flashcard").addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();flip();}});
 $("#markKnown").addEventListener("click",()=>{LearningCore.markFlashcard(progress,key,"known");persist();flashIndex=(flashIndex+1)%cards.length;renderFlashcards(w);});
 $("#markReview").addEventListener("click",()=>{LearningCore.markFlashcard(progress,key,"review");persist();flashIndex=(flashIndex+1)%cards.length;renderFlashcards(w);});
 $("#nextFlash").addEventListener("click",()=>{flashIndex=(flashIndex+1)%cards.length;renderFlashcards(w);});
}
function renderQuiz(w){
 const area=$("#quizArea");if(!w.quiz||!w.quiz.length){area.innerHTML='<p class="empty-state">Quiz indisponível.</p>';return;}
 area.innerHTML=w.quiz.map((q,i)=>`<div class="quiz-question"><h4>${i+1}. ${escapeHtml(q.question)}</h4>${q.options.map((o,j)=>`<button class="quiz-option" data-q="${i}" data-o="${j}">${String.fromCharCode(65+j)}. ${escapeHtml(o)}</button>`).join("")}<div class="quiz-feedback" id="quizFeedback${i}" aria-live="polite"></div></div>`).join("");
 area.querySelectorAll("[data-q]").forEach(btn=>btn.addEventListener("click",()=>{const qi=+btn.dataset.q,oi=+btn.dataset.o,q=w.quiz[qi];if(quizAnswers[`${w.id}:${qi}`]!==undefined)return;const correct=oi===q.correct;quizAnswers[`${w.id}:${qi}`]=oi;LearningCore.quizResult(progress,correct);persist();area.querySelectorAll(`[data-q="${qi}"]`).forEach(b=>{b.disabled=true;if(+b.dataset.o===q.correct)b.classList.add("correct");});if(!correct)btn.classList.add("wrong");$(`#quizFeedback${qi}`).textContent=`${correct?"Correto! ":"Não foi dessa vez. "}${q.explanation}`;}));
}
function renderSimulation(w){
 const area=$("#simulationArea");const raw=w.simulation||[];const sims=Array.isArray(raw)?raw:(raw&&raw.turns?[raw]:[]);if(!sims.length){area.innerHTML='<p class="empty-state">Simulação indisponível para esta semana.</p>';return;}
 if(simIndex>=sims.length)simIndex=0;const sim=sims[simIndex];if(simTurn>=sim.turns.length)simTurn=0;const turn=sim.turns[simTurn];
 area.innerHTML=`<div class="simulation-box"><div class="section-head"><div><span class="week-tag">ROLEPLAY ${simIndex+1}/${sims.length}</span><h3>${escapeHtml(sim.title)}</h3></div><button class="btn btn-outline btn-small" id="nextScenario">Outra situação ↻</button></div><div class="chat-line"><small>${escapeHtml(turn.speaker)}</small>${escapeHtml(turn.line)} <button class="audio-btn" id="playSim">▶ Ouvir</button></div><p class="mini-copy">Escolha a resposta que melhor mantém a comunicação. Erros pequenos não anulam uma mensagem compreensível.</p><div class="choice-list">${turn.options.map((o,i)=>`<button class="choice" data-choice="${i}">${escapeHtml(o[0])}</button>`).join("")}</div><div id="simFeedback" aria-live="polite"></div><button class="btn btn-primary btn-small" id="continueSim" hidden>Continuar diálogo →</button></div>`;
 $("#playSim").addEventListener("click",()=>speak(turn.line));
 area.querySelectorAll("[data-choice]").forEach(b=>b.addEventListener("click",()=>{if($("#simFeedback").dataset.done)return;const opt=turn.options[+b.dataset.choice];const f=LearningCore.simulationFeedback({status:opt[1],explanation:opt[2]});$("#simFeedback").dataset.done="1";$("#simFeedback").innerHTML=`<div class="feedback-box ${f.status.replaceAll(" ","-")}"><b>${f.label}.</b> ${escapeHtml(f.explanation)}</div>`;area.querySelectorAll("[data-choice]").forEach(x=>x.disabled=true);$("#continueSim").hidden=false;}));
 $("#continueSim").addEventListener("click",()=>{simTurn++;if(simTurn>=sim.turns.length){simTurn=0;simIndex=(simIndex+1)%sims.length;}renderSimulation(w);});
 $("#nextScenario").addEventListener("click",()=>{simIndex=(simIndex+1)%sims.length;simTurn=0;renderSimulation(w);});
}
function renderWeekend(w){
 return `<div class="panel weekend-test"><div><span class="week-tag">AVALIAÇÃO · 0 A 10 PONTOS</span><h3>Teste de fim de semana — Semana ${w.id}</h3><p>Faça sem consultar as aulas. O teste combina fala, escuta e uso dos moldes.</p></div><div class="step"><h4>Parte A — Speaking</h4><ol>${w.weekendTest.speaking.map(x=>`<li>${escapeHtml(x)}</li>`).join("")}</ol><p class="mini-copy">Grave sua fala ou pratique com o modo de voz. Faça três perguntas e um diálogo de seis falas.</p></div><div class="step"><h4>Parte B — Listening</h4><p>Ouça o texto em inglês, identifique a situação e anote três informações antes de consultar a transcrição.</p><button class="audio-btn" id="testAudio">▶ Ouvir compreensão</button><details class="listening-transcript"><summary>Mostrar transcrição depois de ouvir</summary><p>${escapeHtml(w.weekendTest.listening)}</p></details></div><div class="step"><h4>Parte C — Exercícios dos moldes</h4>${(w.weekendTest.partC||[]).map((q,i)=>`<div class="quiz-question"><h4>${i+1}. ${escapeHtml(q.question)}</h4>${q.options.map((o,j)=>`<button class="quiz-option" data-test-q="${i}" data-test-o="${j}">${String.fromCharCode(65+j)}. ${escapeHtml(o)}</button>`).join("")}<div class="quiz-feedback" id="testPartFeedback${i}" aria-live="polite"></div></div>`).join("")||w.quiz.map((q,i)=>`<p><b>${i+1}.</b> ${escapeHtml(q.question)}</p>`).join("")}</div><div class="step"><h4>Parte D — Autoavaliação</h4><p class="mini-copy">Marque 0 — ainda não; 1 — com ajuda; 2 — sozinho.</p>${w.weekendTest.criteria.map((c,i)=>`<div class="score-row"><label for="score${i}">${escapeHtml(c)}</label><select id="score${i}" data-score="${i}"><option value="0">0 — ainda não</option><option value="1">1 — com ajuda</option><option value="2">2 — sozinho</option></select></div>`).join("")}<button class="btn btn-primary" id="calculateScore">Calcular e salvar resultado</button><div id="scoreResult" aria-live="polite"></div></div></div>`;
}
function bindWeekend(w){ }
document.addEventListener("click",e=>{
 if(e.target.id==="testAudio"){const w=getWeek(activeWeek);speak(w.weekendTest?.listening||w.days[6][3]);}
 if(e.target.matches("[data-test-q]")){const i=Number(e.target.dataset.testQ),j=Number(e.target.dataset.testO),w=getWeek(activeWeek),q=w.weekendTest?.partC?.[i];if(!q)return;const area=document.querySelectorAll(`[data-test-q="${i}"]`);area.forEach(b=>{b.disabled=true;if(Number(b.dataset.testO)===q.correct)b.classList.add("correct");});if(j!==q.correct)e.target.classList.add("wrong");const f=$(`#testPartFeedback${i}`);if(f)f.textContent=j===q.correct?"Correto!":"Revise o molde e confira a resposta destacada."; }
 if(e.target.id==="calculateScore"){const vals=[...document.querySelectorAll("[data-score]")].map(x=>+x.value);const result=LearningCore.scoreWeekendTest(vals);progress.tests[activeWeek]=result;persist();renderNav();$("#scoreResult").innerHTML=`<div class="score-result"><strong>${result.total}/10 pontos</strong><br>${result.band}. ${result.total>=8?"Continue reciclando os conteúdos anteriores.":"Use as aulas e os moldes desta semana para reforçar os pontos necessários."}</div>`;}
});
function renderExtras(){
 const area=$("#extrasArea");if(!extras.survival){area.innerHTML='<p class="empty-state">Recursos finais indisponíveis.</p>';return;}
 area.innerHTML=`<div class="resource-grid"><div><h4>Banco de frases de sobrevivência</h4><div class="resource-list">${extras.survival.map(p=>`<div class="resource-item"><strong>${escapeHtml(p[0])} <button class="audio-btn" data-extra-audio="${escapeHtml(p[0])}">▶</button></strong>${escapeHtml(p[1])}</div>`).join("")}</div></div><div><h4>Modelos para Speaking Test</h4><div class="resource-list">${extras.speaking.map(p=>`<div class="resource-item"><strong>${escapeHtml(p[0])}</strong>${escapeHtml(p[1])}<button class="audio-btn" data-extra-audio="${escapeHtml(p[1])}">▶ Ouvir</button></div>`).join("")}</div><h4>Quando travar</h4><ul>${extras.review.map(x=>`<li>${escapeHtml(x)}</li>`).join("")}</ul><p class="mini-copy">${escapeHtml(extras.officialNote)}</p></div></div>`;
 area.querySelectorAll("[data-extra-audio]").forEach(b=>b.addEventListener("click",()=>speak(b.dataset.extraAudio)));
}
$("#authOpen").addEventListener("click",()=>{openAuth();if(currentUser)setAuthMessage(`Conectado como ${currentUser.email}. Seu progresso é sincronizado automaticamente.`);});
$("#authClose").addEventListener("click",closeAuth);
$("#authBackdrop").addEventListener("click",e=>{if(e.target.id==="authBackdrop")closeAuth();});
$("#authForm").addEventListener("submit",e=>{e.preventDefault();void signIn();});
$("#signUpBtn").addEventListener("click",()=>void signUp());
$("#resetPassword").addEventListener("click",()=>void sendPasswordReset());
$("#signOutBtn").addEventListener("click",async()=>{if(!supabaseClient)return;const {error}=await supabaseClient.auth.signOut();if(error)setAuthMessage(error.message,true);else{await applySession(null);setAuthMessage("Você saiu da conta.");}});
$("#newPasswordForm").addEventListener("submit",async e=>{e.preventDefault();const password=$("#newPassword").value;if(password.length<8)return setAuthMessage("Use pelo menos 8 caracteres.",true);const {error}=await supabaseClient.auth.updateUser({password});if(error)setAuthMessage(error.message,true);else{$("#newPasswordForm").hidden=true;$("#newPassword").value="";setAuthMessage("Senha atualizada com sucesso.");}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("#authBackdrop").hidden)closeAuth();});
$("#menuToggle").addEventListener("click",()=>{const open=$("#sidebar").classList.toggle("open");$("#menuToggle").setAttribute("aria-expanded",String(open));});
$("#resetProgress").addEventListener("click",()=>{if(!confirm("Tem certeza de que deseja apagar todo o progresso salvo neste dispositivo?"))return;progress={weeks:{},dayChecks:{},settings:{sequentialDays:true},quiz:{correct:0,total:0},flashcards:{known:[],review:[]},tests:{}};quizAnswers={};try{if(storage)storage.removeItem("irishEnglishProgress");}catch(_){}persist();renderWeek();toast("Progresso zerado.");});
if(!weeks.length){$("#weekContent").innerHTML='<div class="empty-state">Não foi possível carregar as semanas. Verifique se weeks.js está presente e válido.</div>';}
else{void initializeCloud();}
})();