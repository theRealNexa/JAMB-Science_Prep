// ===================== DATA =====================
// To add a subject: add questions/<subject>.js, add a <script> tag in index.html,
// then add ONE entry here. dept is 'general' (everyone) or a key from DEPARTMENTS.
//
// Question ids are STABLE: derived from subject + question text (or an explicit
// `id` field on the question). Reordering or inserting questions is safe.
// The array order below only matters for the one-time migration of old
// index-based bookmarks / missed lists (see migrateLegacyIds).
const DEPARTMENTS = {
  science: "Science",
  art: "Art",
  commercial: "Commercial"
};

const SUBJECTS = [
  { name: "Chemistry",   dept: "science", data: typeof CHEMISTRY_QUESTIONS   !== 'undefined' ? CHEMISTRY_QUESTIONS   : [] },
  { name: "Mathematics", dept: "general", data: typeof MATHEMATICS_QUESTIONS !== 'undefined' ? MATHEMATICS_QUESTIONS : [] },
  { name: "English",     dept: "general", data: typeof ENGLISH_QUESTIONS     !== 'undefined' ? ENGLISH_QUESTIONS     : [] },
  { name: "Biology",     dept: "science", data: typeof BIOLOGY_QUESTIONS     !== 'undefined' ? BIOLOGY_QUESTIONS     : [] },
  { name: "CRS",        dept: "art",     data: typeof CRS_QUESTIONS         !== 'undefined' ? CRS_QUESTIONS         : [] },
  { name: "Government", dept: "art",     data: typeof GOVERNMENT_QUESTIONS  !== 'undefined' ? GOVERNMENT_QUESTIONS  : [] },
];

function hashId(str){ // FNV-1a, 32-bit
  let h = 0x811c9dc5;
  for(let i = 0; i < str.length; i++){
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const ALL_QUESTIONS = [];
const QUESTION_BY_ID = new Map();
SUBJECTS.forEach(s => s.data.forEach(q => { q.subject = s.name; ALL_QUESTIONS.push(q); }));
ALL_QUESTIONS.forEach((q, i) => {
  q._legacyId = i; // old index-based id, used only for migration
  const base = q.id ? String(q.id) : 'q' + hashId(q.subject + '|' + q.q);
  let id = base, n = 2;
  while(QUESTION_BY_ID.has(id)) id = base + '-' + (n++);
  q._id = id;
  QUESTION_BY_ID.set(id, q);
});
function questionById(id){ return QUESTION_BY_ID.get(id); }

// topics per subject (derived from the questions)
SUBJECTS.forEach(s => {
  s.topics = Array.from(new Set(s.data.map(q => q.topic)));
});

const GLOSSARY_SUBJECTS = {
  "Biology": {
    terms: typeof BIOLOGY_GLOSSARY !== 'undefined' ? BIOLOGY_GLOSSARY : [],
    facts: typeof BIOLOGY_FACTS !== 'undefined' ? BIOLOGY_FACTS : []
  }
};

// ===================== SMALL HELPERS =====================
// Escape anything that goes into innerHTML so "x<y" or "a & b" can never break the page.
function esc(s){
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}
const LETTERS = ['A','B','C','D'];
const $ = id => document.getElementById(id);

// ===================== STORAGE KEYS =====================
const K_HISTORY = "jamb-quiz-history-v2";
const K_STREAK = "jamb-streak-v1";
const K_BOOKMARKS = "jamb-bookmarks-v2";   // v2: stable string ids
const K_MISSED = "jamb-missed-v2";         // v2: stable string ids
const K_BOOKMARKS_OLD = "jamb-bookmarks-v1"; // v1: index-based ids
const K_MISSED_OLD = "jamb-missed-v1";
const K_USERNAME = "jamb-username-v1";
const K_DEPT = "jamb-dept-v1";

// ===================== STORAGE HELPERS =====================
function load(key, fallback){
  try{ const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; }
  catch(e){ return fallback; }
}
function save(key, val){
  try{ localStorage.setItem(key, JSON.stringify(val)); return true; }
  catch(e){ return false; }
}

// One-time: convert index-based ids saved by the old version into stable ids.
// Best effort — it assumes the question banks haven't changed since they were saved.
function migrateLegacyIds(){
  try{
    const oldB = localStorage.getItem(K_BOOKMARKS_OLD);
    if(oldB !== null){
      if(localStorage.getItem(K_BOOKMARKS) === null){
        const ids = (JSON.parse(oldB) || [])
          .map(i => Number.isInteger(i) ? ALL_QUESTIONS[i] : null)
          .filter(Boolean).map(q => q._id);
        save(K_BOOKMARKS, Array.from(new Set(ids)));
      }
      localStorage.removeItem(K_BOOKMARKS_OLD);
    }
    const oldM = localStorage.getItem(K_MISSED_OLD);
    if(oldM !== null){
      if(localStorage.getItem(K_MISSED) === null){
        const entries = (JSON.parse(oldM) || [])
          .map(m => {
            const q = Number.isInteger(m.qId) ? ALL_QUESTIONS[m.qId] : null;
            return q ? { ...m, qId: q._id } : null;
          })
          .filter(Boolean);
        save(K_MISSED, entries);
      }
      localStorage.removeItem(K_MISSED_OLD);
    }
  }catch(e){ /* corrupt old data: start clean */ }
}
migrateLegacyIds();

// ===================== USER IDENTITY =====================
function getUsername(){ return localStorage.getItem(K_USERNAME); }
function getDept(){
  const d = localStorage.getItem(K_DEPT);
  return d && DEPARTMENTS[d] ? d : null;
}

// Subjects this user's department can see: general ones always, plus their department's.
// General subjects are listed first. (Includes subjects that have no questions yet.)
function visibleSubjects(){
  const dept = getDept();
  const list = SUBJECTS.filter(s => s.dept === 'general' || s.dept === dept);
  return [
    ...list.filter(s => s.dept === 'general'),
    ...list.filter(s => s.dept !== 'general')
  ];
}
function isVisibleSubject(name){ return visibleSubjects().some(s => s.name === name); }
// Subjects that can actually be practised right now.
function practiceSubjects(){ return visibleSubjects().filter(s => s.data.length > 0); }

// ===================== FIRESTORE SYNC =====================
// Fire-and-forget: never blocks the quiz UI, and failures are silent
// (e.g. offline) since localStorage remains the source of truth locally.
let firestoreReady = false;
let db = null;

function initFirestore(){
  try{
    if(typeof firebase === 'undefined' || !window.FIREBASE_CONFIG) return;
    firebase.initializeApp(window.FIREBASE_CONFIG);
    db = firebase.firestore();
    firestoreReady = true;
  }catch(e){
    firestoreReady = false;
  }
}

function syncToCloud(collection, data){
  if(!firestoreReady || !db) return;
  try{
    db.collection(collection).add({
      ...data,
      userName: getUsername() || "Unknown",
      department: getDept() || "Unknown",
      syncedAt: new Date().toISOString()
    }).catch(() => { /* silent fail — offline or blocked, localStorage still has it */ });
  }catch(e){ /* silent fail */ }
}

// ===================== STATE =====================
let mode = "study"; // "study" | "timed"
let timedQCount = 20;
let timedMinutes = 15;

// Subject/topic selection.
// selection[subjectName] = { all: boolean, topics: Set<string> }
// Rule: a subject is either "All" or a specific set of topics — never both.
let selection = {};

let sessionQuestions = [];   // the actual question objects for this run
let sessionLabel = "";       // human label of what was selected (for history)
let current = 0;
let answers = {};            // sessionIndex -> selected option index
let bookmarks = load(K_BOOKMARKS, []); // array of stable question ids
let timerInterval = null;
let secondsRemaining = 0;
let quizActive = false;

// ===================== STREAK =====================
// Local calendar dates (not UTC), so the day rolls over at the student's midnight.
function localDateStr(d = new Date()){
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function todayStr(){ return localDateStr(); }
function yesterdayStr(){ const d = new Date(); d.setDate(d.getDate() - 1); return localDateStr(d); }

function updateStreakOnActivity(){
  const s = load(K_STREAK, { count: 0, lastDate: null });
  const today = todayStr();
  if (s.lastDate === today) return s; // already counted today
  if (s.lastDate === yesterdayStr()) s.count += 1;
  else s.count = 1;
  s.lastDate = today;
  save(K_STREAK, s);
  syncToCloud('streaks', { count: s.count, lastDate: s.lastDate });
  return s;
}
function renderStreak(){
  const s = load(K_STREAK, { count: 0, lastDate: null });
  // A streak that wasn't continued yesterday or today is over.
  const alive = s.lastDate === todayStr() || s.lastDate === yesterdayStr();
  const n = alive ? s.count : 0;
  $('streakBadge').textContent = `${n}-day streak`;
  $('streakBadge').classList.toggle('on', n > 0);
}

// ===================== MASTHEAD + PROFILE =====================
function greeting(){
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function renderProfileHeader(){
  const name = getUsername();
  const dept = getDept();
  $('dateline').textContent = new Date().toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });
  $('welcome').textContent = name ? `${greeting()}, ${name}.` : '';
  $('deptBadge').textContent = dept ? `${DEPARTMENTS[dept]} · change` : 'Set department';
  const names = practiceSubjects().map(s => s.name).join(' · ');
  $('eyebrow').textContent = names || 'JAMB Prep';
}

let pickedDept = null;
function renderDeptOptions(){
  const box = $('deptOptions');
  box.innerHTML = '';
  Object.entries(DEPARTMENTS).forEach(([key, label]) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip' + (key === pickedDept ? ' active' : '');
    chip.textContent = label;
    chip.onclick = () => { pickedDept = key; renderDeptOptions(); };
    box.appendChild(chip);
  });
}

function showProfileModal(isEdit){
  const input = $('nameInput');
  input.value = getUsername() || '';
  pickedDept = getDept();
  renderDeptOptions();
  $('profileErr').textContent = '';
  $('profileCancel').classList.toggle('hidden', !isEdit);
  $('profileModal').classList.remove('hidden');
  setTimeout(() => input.focus(), 50);
}
function hideProfileModal(){
  $('profileModal').classList.add('hidden');
}
function profileModalOpen(){ return !$('profileModal').classList.contains('hidden'); }

$('profileCancel').onclick = hideProfileModal;
$('deptBadge').onclick = () => showProfileModal(true);
$('nameInput').addEventListener('keydown', e => { if(e.key === 'Enter') $('profileSave').click(); });
$('profileSave').onclick = () => {
  const name = $('nameInput').value.trim().slice(0, 40);
  const err = $('profileErr');
  if(!name){ err.textContent = 'Enter your name.'; return; }
  if(!pickedDept){ err.textContent = 'Pick your department.'; return; }

  const deptChanged = getDept() !== pickedDept;
  localStorage.setItem(K_USERNAME, name);
  localStorage.setItem(K_DEPT, pickedDept);
  if(deptChanged) syncToCloud('profiles', { event: 'department-set', department: pickedDept });

  // drop any selected subjects the new department can't see
  Object.keys(selection).forEach(n => { if(!isVisibleSubject(n)) delete selection[n]; });

  hideProfileModal();
  renderAll();
};

// ===================== SUBJECT / TOPIC SELECTION =====================
function toggleSubject(name){
  const subj = SUBJECTS.find(s => s.name === name);
  if(!subj || subj.data.length === 0) return; // nothing to practise yet
  if(selection[name]) delete selection[name];
  else selection[name] = { all: true, topics: new Set() };
  renderSelector();
}

function pickAll(name){
  const sel = selection[name];
  if(!sel) return;
  sel.all = true;
  sel.topics.clear();
  renderSelector();
}

function toggleTopic(name, topic){
  const sel = selection[name];
  if(!sel) return;
  const subj = SUBJECTS.find(s => s.name === name);

  if(sel.all){
    // leaving "All" — start a specific list with just this topic
    sel.all = false;
    sel.topics = new Set([topic]);
  } else if(sel.topics.has(topic)){
    sel.topics.delete(topic);
    if(sel.topics.size === 0){ sel.all = true; } // nothing left -> back to All
  } else {
    sel.topics.add(topic);
    if(sel.topics.size === subj.topics.length){ // every topic picked == All
      sel.all = true;
      sel.topics.clear();
    }
  }
  renderSelector();
}

function makeChip(label, { active = false, small = false, disabled = false, onclick = null } = {}){
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'chip' + (small ? ' small' : '') + (active ? ' active' : '') + (disabled ? ' disabled' : '');
  chip.textContent = label;
  if(disabled) chip.disabled = true;
  else if(onclick) chip.onclick = onclick;
  return chip;
}

function renderSelector(){
  const bar = $('subjectBar');
  const panels = $('topicPanels');
  bar.innerHTML = '';
  panels.innerHTML = '';

  const subjects = visibleSubjects();
  subjects.forEach(s => {
    if(s.data.length === 0){
      bar.appendChild(makeChip(`${s.name} · soon`, { disabled: true }));
    } else {
      bar.appendChild(makeChip(s.name, { active: !!selection[s.name], onclick: () => toggleSubject(s.name) }));
    }
  });

  subjects.forEach(s => {
    const sel = selection[s.name];
    if(!sel) return;
    const panel = document.createElement('div');
    panel.className = 'topic-panel';
    const label = document.createElement('div');
    label.className = 'panel-label';
    label.textContent = `${s.name} — topics`;
    panel.appendChild(label);

    const row = document.createElement('div');
    row.className = 'topic-bar';

    row.appendChild(makeChip('All', { small: true, active: sel.all, onclick: () => pickAll(s.name) }));
    s.topics.forEach(t => {
      row.appendChild(makeChip(t, {
        small: true,
        active: !sel.all && sel.topics.has(t),
        onclick: () => toggleTopic(s.name, t)
      }));
    });

    panel.appendChild(row);
    panels.appendChild(panel);
  });

  updateStartButton();
}

// Returns [{ subject, questions }] for the current selection
function getSelectedGroups(){
  const groups = [];
  visibleSubjects().forEach(s => {
    const sel = selection[s.name];
    if(!sel) return;
    const qs = s.data.filter(q => sel.all || sel.topics.has(q.topic));
    if(qs.length) groups.push({ subject: s.name, questions: qs });
  });
  return groups;
}

function getSelectionLabel(){
  const parts = [];
  visibleSubjects().forEach(s => {
    const sel = selection[s.name];
    if(!sel) return;
    parts.push(sel.all ? s.name : `${s.name}: ${Array.from(sel.topics).join(', ')}`);
  });
  return parts.join(' · ');
}

function shuffle(arr){
  const a = [...arr];
  for(let i = a.length - 1; i > 0; i--){
    const j = Math.floor(Math.random() * (i+1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Equal share per subject; leftovers (small banks) are filled randomly from what remains
function pickBalanced(groups, n){
  const k = groups.length;
  const pools = groups.map(g => shuffle(g.questions));
  const base = Math.floor(n / k);
  const extra = n % k;
  const quotas = pools.map(() => base);
  shuffle(pools.map((_, i) => i)).slice(0, extra).forEach(i => quotas[i]++);

  const picked = [];
  const rest = [];
  pools.forEach((arr, i) => {
    picked.push(...arr.slice(0, quotas[i]));
    rest.push(...arr.slice(quotas[i]));
  });
  if(picked.length < n) picked.push(...shuffle(rest).slice(0, n - picked.length));
  return shuffle(picked);
}

// ===================== SETUP HELPERS =====================
$('modeStudy').onclick = () => setMode('study');
$('modeTimed').onclick = () => setMode('timed');
function setMode(m){
  mode = m;
  $('modeStudy').classList.toggle('active', m === 'study');
  $('modeTimed').classList.toggle('active', m === 'timed');
  $('timedConfig').classList.toggle('hidden', m !== 'timed');
  updateStartButton();
}
function updateStartButton(){
  const btn = $('startBtn');
  const hasSelection = Object.keys(selection).length > 0;
  btn.textContent = !hasSelection
    ? 'Pick a subject to begin'
    : (mode === 'timed' ? 'Start timed set →' : 'Start study session →');
  btn.classList.toggle('dim', !hasSelection);
}

$('qCountDown').onclick = () => { timedQCount = Math.max(5, timedQCount - 5); $('qCountVal').textContent = timedQCount; };
$('qCountUp').onclick = () => { timedQCount = Math.min(80, timedQCount + 5); $('qCountVal').textContent = timedQCount; };
$('timeLimitDown').onclick = () => { timedMinutes = Math.max(5, timedMinutes - 5); $('timeLimitVal').textContent = timedMinutes; };
$('timeLimitUp').onclick = () => { timedMinutes = Math.min(90, timedMinutes + 5); $('timeLimitVal').textContent = timedMinutes; };

$('startBtn').onclick = () => {
  const groups = getSelectedGroups();
  if(groups.length === 0){ alert('Pick at least one subject first.'); return; }
  const total = groups.reduce((n, g) => n + g.questions.length, 0);

  if(mode === 'timed'){
    const n = Math.min(timedQCount, total);
    sessionQuestions = pickBalanced(groups, n);
    secondsRemaining = timedMinutes * 60;
  } else {
    sessionQuestions = groups.flatMap(g => g.questions);
  }
  sessionLabel = getSelectionLabel();

  current = 0;
  answers = {};
  quizActive = true;
  updateStreakOnActivity();
  renderStreak();

  $('setupArea').classList.add('hidden');
  $('resultsArea').classList.add('hidden');
  $('quizArea').classList.remove('hidden');
  window.scrollTo(0, 0);

  const timerEl = $('timerDisplay');
  if(mode === 'timed'){
    timerEl.classList.remove('hidden');
    startTimer();
  } else {
    timerEl.classList.add('hidden');
    clearInterval(timerInterval);
  }

  renderQuestion();
};

// Leave a session without recording it
$('quitBtn').onclick = () => {
  if(!confirm('Leave this session? Your answers will not be saved.')) return;
  clearInterval(timerInterval);
  quizActive = false;
  $('quizArea').classList.add('hidden');
  $('setupArea').classList.remove('hidden');
  renderBookmarkList();
  renderMissedList();
};

// ===================== TIMER =====================
function startTimer(){
  clearInterval(timerInterval);
  updateTimerDisplay();
  timerInterval = setInterval(() => {
    secondsRemaining--;
    updateTimerDisplay();
    if(secondsRemaining <= 0){
      clearInterval(timerInterval);
      finishQuiz();
    }
  }, 1000);
}
function updateTimerDisplay(){
  const m = Math.floor(secondsRemaining / 60);
  const s = Math.max(0, secondsRemaining % 60);
  const el = $('timerDisplay');
  el.textContent = `${m}:${s.toString().padStart(2,'0')}`;
  el.classList.toggle('low', secondsRemaining <= 60);
}

// ===================== BOOKMARK =====================
function isBookmarked(qId){ return bookmarks.includes(qId); }
function toggleBookmark(qId){
  const wasBookmarked = isBookmarked(qId);
  if(wasBookmarked) bookmarks = bookmarks.filter(id => id !== qId);
  else bookmarks.push(qId);
  save(K_BOOKMARKS, bookmarks);

  // sync current bookmark state for this question to cloud
  const q = questionById(qId);
  if(q){
    syncToCloud('bookmarks', {
      questionId: qId,
      questionText: q.q,
      subject: q.subject || '',
      topic: q.topic,
      action: wasBookmarked ? 'removed' : 'added'
    });
  }
}
$('bmkBtn').onclick = () => {
  const q = sessionQuestions[current];
  toggleBookmark(q._id);
  renderQuestion();
};

function renderBookmarkList(){
  const label = $('bmkSectionLabel');
  const list = $('bmkList');
  const bmkQuestions = bookmarks.map(questionById).filter(q => q && isVisibleSubject(q.subject));
  list.innerHTML = '';
  if(bmkQuestions.length === 0){
    label.classList.add('hidden');
    return;
  }
  label.classList.remove('hidden');
  bmkQuestions.forEach(q => {
    const card = document.createElement('div');
    card.className = 'review-card neutral';
    card.innerHTML = `<div class="review-meta">${esc(q.subject)} · ${esc(q.topic)}</div><div class="review-q">${esc(q.q)}</div>`;
    list.appendChild(card);
  });
}

// ===================== MISSED QUESTIONS (timed mode only) =====================
function removeMissed(qId){
  const missed = load(K_MISSED, []);
  save(K_MISSED, missed.filter(m => m.qId !== qId));
  renderMissedList();
}
function clearAllMissed(){
  if(!confirm('Clear all saved missed questions?')) return;
  localStorage.removeItem(K_MISSED);
  renderMissedList();
}
$('clearMissedBtn').onclick = clearAllMissed;

function renderMissedList(){
  const label = $('missedSectionLabel');
  const list = $('missedList');
  const clearBtn = $('clearMissedBtn');
  const missed = load(K_MISSED, []);
  list.innerHTML = '';

  const visibleMissed = missed.filter(m => {
    const q = questionById(m.qId);
    return q && isVisibleSubject(q.subject);
  });

  if(visibleMissed.length === 0){
    label.classList.add('hidden');
    clearBtn.classList.add('hidden');
    return;
  }
  label.classList.remove('hidden');
  clearBtn.classList.remove('hidden');

  visibleMissed.forEach(m => {
    const q = questionById(m.qId);
    const card = document.createElement('div');
    card.className = 'review-card';
    card.innerHTML = `
      <div class="review-meta">${esc(q.subject)} · ${esc(q.topic)}</div>
      <div class="review-q">${esc(q.q)}</div>
      <div class="review-line your">Your answer: ${esc(m.yourAnswer)}</div>
      <div class="review-line correct">Correct answer: ${LETTERS[q.correct]}. ${esc(q.options[q.correct])}</div>
      <button type="button" class="link-btn danger missed-delete-btn" data-qid="${esc(m.qId)}">Remove</button>
    `;
    list.appendChild(card);
  });

  list.querySelectorAll('.missed-delete-btn').forEach(btn => {
    btn.onclick = () => removeMissed(btn.dataset.qid);
  });
}

// ===================== QUESTION GRID =====================
function renderQGrid(){
  const grid = $('qGrid');
  grid.innerHTML = '';
  sessionQuestions.forEach((q, i) => {
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'qbox';
    box.setAttribute('aria-label', `Go to question ${i + 1}`);
    if(i === current) box.classList.add('current');
    else if(answers[i] !== undefined) box.classList.add('answered');
    box.textContent = i + 1;
    if(isBookmarked(q._id)){
      const dot = document.createElement('span');
      dot.className = 'bmk-dot';
      box.appendChild(dot);
    }
    box.onclick = () => { current = i; renderQuestion(); };
    grid.appendChild(box);
  });
}

// ===================== QUESTION RENDER =====================
function renderQuestion(){
  const q = sessionQuestions[current];
  $('qnum').textContent = String(current + 1).padStart(2, '0');
  $('qtag').textContent = `${q.subject} · ${q.topic}`;
  $('qtext').textContent = q.q;
  $('progressLabel').textContent = `Question ${current + 1} of ${sessionQuestions.length}`;
  $('progressFill').style.width = `${((current + 1) / sessionQuestions.length) * 100}%`;

  const bmkBtn = $('bmkBtn');
  const marked = isBookmarked(q._id);
  bmkBtn.textContent = marked ? 'Saved ★' : 'Save ☆';
  bmkBtn.classList.toggle('on', marked);
  bmkBtn.setAttribute('aria-pressed', marked ? 'true' : 'false');

  const optsDiv = $('options');
  optsDiv.innerHTML = '';
  const selected = answers[current];
  const revealAnswers = (mode === 'study' && selected !== undefined);

  q.options.forEach((opt, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'opt';
    if(mode === 'study' && selected !== undefined){
      btn.classList.add('locked');
      if(i === q.correct) btn.classList.add('correct');
      else if(i === selected) btn.classList.add('wrong');
    } else if(mode === 'timed' && selected === i){
      btn.classList.add('selected');
    }
    btn.innerHTML = `<span class="letter">${LETTERS[i]}</span><span class="opt-text">${esc(opt)}</span>`;
    btn.onclick = () => {
      if(mode === 'study' && answers[current] !== undefined) return; // lock after reveal in study mode
      answers[current] = i;
      renderQuestion();
    };
    optsDiv.appendChild(btn);
  });

  const explainDiv = $('explain');
  if(revealAnswers){
    explainDiv.innerHTML = `<div class="explain-label">Explanation</div><div>${esc(q.explain)}</div>`;
    explainDiv.classList.add('show');
  } else {
    explainDiv.classList.remove('show');
    explainDiv.innerHTML = '';
  }

  $('prevBtn').disabled = current === 0;
  $('nextBtn').textContent = current === sessionQuestions.length - 1 ? 'Finish →' : 'Next →';

  renderQGrid();
}

$('prevBtn').onclick = () => { if(current > 0){ current--; renderQuestion(); } };
$('nextBtn').onclick = () => {
  if(current < sessionQuestions.length - 1){ current++; renderQuestion(); }
  else finishQuiz();
};

// Keyboard: A–D or 1–4 to answer, ← → to move
document.addEventListener('keydown', e => {
  if(!quizActive || profileModalOpen()) return;
  if(e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target && e.target.tagName) || '';
  if(tag === 'INPUT' || tag === 'TEXTAREA') return;
  const k = e.key.toLowerCase();
  const idx = 'abcd'.indexOf(k) >= 0 && k.length === 1 ? 'abcd'.indexOf(k) : ('1234'.indexOf(k) >= 0 && k.length === 1 ? '1234'.indexOf(k) : -1);
  if(idx >= 0){
    const opts = $('options').querySelectorAll('.opt');
    if(opts[idx]) opts[idx].click();
  } else if(e.key === 'ArrowRight'){ $('nextBtn').click(); }
  else if(e.key === 'ArrowLeft'){ $('prevBtn').click(); }
});

// ===================== FINISH / RESULTS =====================
function finishQuiz(){
  clearInterval(timerInterval);
  quizActive = false;

  let correctCount = 0;
  const byTopic = {};
  const wrongList = [];

  sessionQuestions.forEach((q, i) => {
    const key = `${q.subject} · ${q.topic}`;
    byTopic[key] = byTopic[key] || { correct: 0, total: 0 };
    byTopic[key].total++;
    const userAns = answers[i];
    if(userAns === q.correct){
      correctCount++;
      byTopic[key].correct++;
    } else {
      wrongList.push({ q, userAns });
    }
  });

  const total = sessionQuestions.length;
  $('finalScore').innerHTML = `${correctCount}<span class="of">/${total}</span>`;
  const pct = total ? Math.round((correctCount / total) * 100) : 0;
  $('finalLabel').textContent = `${pct}% correct${mode === 'timed' ? ' · timed set' : ''}`;

  const breakdown = $('breakdown');
  breakdown.innerHTML = '';
  Object.entries(byTopic).forEach(([topic, stats]) => {
    const row = document.createElement('div');
    row.className = 'brow';
    row.innerHTML = `<span>${esc(topic)}</span><span class="val">${stats.correct}/${stats.total}</span>`;
    breakdown.appendChild(row);
  });

  // Review section — only meaningful for timed mode (study mode already showed answers inline)
  const reviewSection = $('reviewSection');
  const reviewList = $('reviewList');
  reviewList.innerHTML = '';
  if(mode === 'timed' && wrongList.length > 0){
    reviewSection.classList.remove('hidden');
    wrongList.forEach(({q, userAns}) => {
      const card = document.createElement('div');
      card.className = 'review-card';
      const yourAnsText = userAns !== undefined ? `${LETTERS[userAns]}. ${q.options[userAns]}` : 'No answer';
      card.innerHTML = `
        <div class="review-q">${esc(q.q)}</div>
        <div class="review-line your">Your answer: ${esc(yourAnsText)}</div>
        <div class="review-line correct">Correct answer: ${LETTERS[q.correct]}. ${esc(q.options[q.correct])}</div>
      `;
      reviewList.appendChild(card);
    });
  } else {
    reviewSection.classList.add('hidden');
  }

  // Save missed questions from timed sets for later review
  if(mode === 'timed' && wrongList.length > 0){
    const missed = load(K_MISSED, []);
    wrongList.forEach(({q, userAns}) => {
      // avoid duplicate entries for the same question — replace if it already exists
      const existingIdx = missed.findIndex(m => m.qId === q._id);
      const yourAnswer = userAns !== undefined ? `${LETTERS[userAns]}. ${q.options[userAns]}` : 'No answer';
      const entry = {
        qId: q._id,
        date: new Date().toISOString(),
        yourAnswer: yourAnswer
      };
      if(existingIdx >= 0) missed[existingIdx] = entry;
      else missed.unshift(entry);

      syncToCloud('missed', {
        questionId: q._id,
        questionText: q.q,
        subject: q.subject || '',
        topic: q.topic,
        yourAnswer: yourAnswer,
        correctAnswer: `${LETTERS[q.correct]}. ${q.options[q.correct]}`
      });
    });
    save(K_MISSED, missed.slice(0, 200));
  }

  // persist attempt
  const history = load(K_HISTORY, []);
  const attemptRecord = {
    date: new Date().toISOString(),
    topic: sessionLabel,
    mode: mode,
    score: correctCount,
    total: total
  };
  history.unshift(attemptRecord);
  syncToCloud('attempts', attemptRecord);
  save(K_HISTORY, history.slice(0, 20));
  renderHistory();

  $('quizArea').classList.add('hidden');
  $('resultsArea').classList.remove('hidden');
  window.scrollTo(0, 0);
}

function renderHistory(){
  const history = load(K_HISTORY, []);
  const section = $('historySection');
  const list = $('historyList');
  if(history.length === 0){ section.classList.add('hidden'); return; }
  section.classList.remove('hidden');
  list.innerHTML = '';
  history.forEach(h => {
    const row = document.createElement('div');
    row.className = 'history-row';
    const d = new Date(h.date);
    const modeTag = h.mode === 'timed' ? ' · timed' : '';
    row.innerHTML = `<span>${esc(d.toLocaleDateString())} · ${esc(h.topic)}${modeTag}</span><span class="val">${h.score}/${h.total}</span>`;
    list.appendChild(row);
  });
}

$('retryBtn').onclick = () => {
  $('resultsArea').classList.add('hidden');
  $('setupArea').classList.remove('hidden');
  renderBookmarkList();
  renderMissedList();
};

$('clearHistoryBtn').onclick = () => {
  localStorage.removeItem(K_HISTORY);
  renderHistory();
};

$('resetBtn').onclick = () => {
  if(!confirm('Clear all saved progress — history, streak, bookmarks and missed questions? Your name and department are kept. This cannot be undone.')) return;
  [K_HISTORY, K_STREAK, K_BOOKMARKS, K_MISSED, K_BOOKMARKS_OLD, K_MISSED_OLD].forEach(k => localStorage.removeItem(k));
  bookmarks = [];
  clearInterval(timerInterval);
  quizActive = false;
  selection = {};
  renderSelector();
  renderStreak();
  renderBookmarkList();
  renderMissedList();
  renderHistory();
  $('quizArea').classList.add('hidden');
  $('resultsArea').classList.add('hidden');
  $('setupArea').classList.remove('hidden');
};

// ===================== MAIN TABS =====================
$('tabPractice').onclick = () => switchMainTab('practice');
$('tabGlossary').onclick = () => switchMainTab('glossary');
function switchMainTab(tab){
  $('tabPractice').classList.toggle('active', tab === 'practice');
  $('tabGlossary').classList.toggle('active', tab === 'glossary');
  $('tabPractice').setAttribute('aria-selected', tab === 'practice');
  $('tabGlossary').setAttribute('aria-selected', tab === 'glossary');
  $('practiceTab').classList.toggle('hidden', tab !== 'practice');
  $('glossaryTab').classList.toggle('hidden', tab !== 'glossary');
}

// ===================== GLOSSARY TAB =====================
let activeGlossarySubject = null;

function visibleGlossarySubjects(){
  return Object.keys(GLOSSARY_SUBJECTS).filter(isVisibleSubject);
}

function renderGlossarySubjectBar(){
  const bar = $('glossarySubjectBar');
  bar.innerHTML = '';
  const subjects = visibleGlossarySubjects();
  if(!subjects.includes(activeGlossarySubject)) activeGlossarySubject = subjects[0] || null;
  subjects.forEach(subj => {
    bar.appendChild(makeChip(subj, {
      active: subj === activeGlossarySubject,
      onclick: () => { activeGlossarySubject = subj; renderGlossaryContent(); renderGlossarySubjectBar(); }
    }));
  });
}

function renderGlossaryContent(){
  const container = $('glossaryContent');
  container.innerHTML = '';

  if(!activeGlossarySubject){
    container.innerHTML = '<div class="glossary-empty">No reference material yet for your subjects. More coming soon.</div>';
    return;
  }

  const data = GLOSSARY_SUBJECTS[activeGlossarySubject];

  if(data.terms && data.terms.length){
    const label = document.createElement('div');
    label.className = 'section-label';
    label.textContent = 'Root words & prefixes';
    container.appendChild(label);

    data.terms.forEach(t => {
      const card = document.createElement('div');
      card.className = 'g-card';
      card.innerHTML = `
        <div class="g-term">${esc(t.term)}</div>
        <div class="g-meaning">${esc(t.meaning)}</div>
        <div class="g-example">e.g. ${esc(t.example)}</div>
        ${t.fact ? `<div class="g-fact">${esc(t.fact)}</div>` : ''}
      `;
      container.appendChild(card);
    });
  }

  if(data.facts && data.facts.length){
    const label = document.createElement('div');
    label.className = 'section-label';
    label.textContent = 'Quick facts';
    container.appendChild(label);

    data.facts.forEach(f => {
      const card = document.createElement('div');
      card.className = 'fact-card';
      card.innerHTML = `<div class="fact-text">${esc(f.fact)}</div><div class="fact-tag">${esc(f.tag)}</div>`;
      container.appendChild(card);
    });
  }
}

// ===================== INIT =====================
function renderAll(){
  renderProfileHeader();
  renderSelector();
  renderStreak();
  renderBookmarkList();
  renderMissedList();
  renderGlossarySubjectBar();
  renderGlossaryContent();
  setMode(mode);
}

initFirestore();
renderAll();
// First visit (or an older user with a name but no department yet): ask before anything else
if(!getUsername() || !getDept()) showProfileModal(false);