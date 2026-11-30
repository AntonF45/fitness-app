/* Интеграционный тест: загружает index.html в jsdom, исполняет все скрипты приложения,
   затем прогоняет ключевые пользовательские сценарии. */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = __dirname;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// Вырезаем внешние CDN-скрипты (tailwind/chart/telegram), заглушим telegram ниже.
const scriptSrcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const localScripts = scriptSrcs.filter(s => !/^https?:/.test(s));
console.log('local scripts in index.html:', localScripts.length);

// Проверка: все локальные файлы существуют
for (const s of localScripts) {
  const p = path.join(root, s.split('?')[0]);
  if (!fs.existsSync(p)) { console.error('MISSING SCRIPT FILE:', s); process.exitCode = 1; }
}

const vc = new VirtualConsole();
const errors = [];
vc.on('jsdomError', e => { errors.push('jsdomError: ' + (e.stack || e.message)); });
vc.on('error', (...a) => { errors.push('console.error: ' + a.map(String).join(' ')); });
vc.on('warn', (...a) => { /* ignore warns */ });

// Убираем внешние CDN-теги и инлайн-заглушку tailwind.config, добавляем хук ранней инициализации
const htmlTest = html
  .replace(/<script src="https:\/\/[^"]+"><\/script>/g, '')
  .replace(/tailwind\.config\s*=/, 'window.__twcfg =')
  .replace('<head>', '<head><script>window.__earlyInit && window.__earlyInit();</script>');

const dom = new JSDOM(htmlTest, {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  url: 'http://localhost/',
  virtualConsole: vc,
});
dom.window.__earlyInit = installStubs;

function installStubs() {
  const w = dom.window;
  w.tailwind = { config: null };
  w.Telegram = {
    WebApp: {
      platform: 'web',
      initDataUnsafe: {},
      ready() {}, expand() {}, disableVerticalSwipes() {},
      setHeaderColor() {}, setBackgroundColor() {},
      onEvent() {},
      HapticFeedback: { notificationOccurred() {}, impactOccurred() {} },
      BackButton: { onClick() {}, show() {}, hide() {} },
      MainButton: { hide() {} },
      showAlert(m) { console.log('[tg alert]', m); },
      showConfirm(m, cb) { cb(true); },
      isFullscreen: false,
    },
  };
  w.Chart = function (el, cfg) { this.canvas = el; this.destroy = () => {}; };
  w.Chart.getChart = () => null;
}
const { window } = dom;

// Ждём загрузки и исполнения всех локальных <script src> (app.js init выполнится сам).
setTimeout(runTests, 0);

function runTests() {
const doc = window.document;
const $ = sel => doc.querySelector(sel);
const click = el => { if (!el) throw new Error('element not found for click'); el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); };
const results = [];
function check(name, fn) {
  try { fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name + ' :: ' + (e && e.message ? e.message : e)]); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assert failed'); }

// ── Старт приложения уже выполнен (app.js init) ──
check('initial render: programs screen', () => {
  assert($('#app-content').innerHTML.includes('Программы'), 'no programs header');
});

// ── Создание программы через UI ──
check('create program flow', () => {
  click($('[data-action="create-program"]'));
  assert($('#prog-name'), 'program edit form not rendered');
  $('#prog-name').value = 'Test Program';
  $('#prog-name').dispatchEvent(new window.Event('input', { bubbles: true }));
  click($('[data-action="add-exercise"]'));
  const nameInput = $('.exercise-name-input[data-scope="editor"]');
  assert(nameInput, 'exercise name input missing');
  nameInput.value = 'Bench Press';
  nameInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  const muscleInput = $('.muscle-input[data-scope="editor"]');
  muscleInput.value = 'Грудь';
  muscleInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  // target sets/reps steppers
  click($('[data-action="adjust-param"]'));
  // save
  click($('[data-action="save-program"]'));
  const progs = window.DataAPI.getPrograms();
  assert(progs.length === 1, 'program not saved, len=' + progs.length);
  assert(progs[0].name === 'Test Program', 'wrong name');
});

// ── Старт тренировки ──
let progId;
check('start workout', () => {
  progId = window.DataAPI.getPrograms()[0].id;
  click($('[data-action="start-workout"]'));
  assert($('#workout-timer'), 'workout screen not rendered');
  assert(doc.querySelectorAll('.set-line').length === 1, 'expected 1 initial set');
});

check('adjust set weight/reps via +/- buttons', () => {
  const plusW = doc.querySelector('[data-action="adjust-set"][data-payload$="weight:2.5"]');
  click(plusW);
  const wInput = doc.querySelector('.set-input[data-field="weight"]');
  assert(wInput.value === '2.5', 'weight after +: ' + wInput.value);
  const plusR = doc.querySelector('[data-action="adjust-set"][data-payload$="reps:1"]');
  click(plusR);
  const rInput = doc.querySelector('.set-input[data-field="reps"]');
  assert(Number(rInput.value) === 11, 'reps after +: ' + rInput.value);
});

check('add set requires filled previous', () => {
  // сейчас один подход заполнен -> add-set должен добавить второй
  click($('[data-action="add-set"]'));
  assert(doc.querySelectorAll('.set-line').length === 2, 'second set not added');
});

check('drop set creation', () => {
  click($('[data-action="add-drop-set"]'));
  assert(doc.querySelectorAll('.set-line').length === 3, 'drop set not added');
  assert(doc.querySelector('.drop-group'), 'drop group container missing');
});

check('remove set via confirm', () => {
  const delBtn = doc.querySelector('[data-action="remove-set"]');
  click(delBtn); // showConfirm stub answers true
  assert(doc.querySelectorAll('.set-line').length === 2, 'set not removed: ' + doc.querySelectorAll('.set-line').length);
});

check('exercise menu + note modal', () => {
  click($('[data-action="exercise-menu"]'));
  assert($('#workout-context-menu'), 'context menu not opened');
  click(doc.querySelector('[data-action="note-exercise"]'));
  assert($('#note-input'), 'note modal not opened');
  $('#note-input').value = 'felt strong';
  click(doc.querySelector('[data-action="note-save"]'));
  const ex = window.state.activeWorkout.exercises[0];
  assert(ex.note === 'felt strong', 'note not saved: ' + ex.note);
});

check('finish workout saves history', () => {
  click($('[data-action="finish-workout"]'));
  assert($('#workout-exit-modal'), 'exit modal not shown');
  click(doc.querySelector('[data-action="workout-save"]'));
  const hist = window.DataAPI.getHistory();
  assert(hist.length === 1, 'history entry not created: ' + hist.length);
  assert(hist[0].exercises[0].note === 'felt strong', 'note lost in history');
});

// ── История ──
check('history tab renders', () => {
  click($('#tab-history'));
  assert(doc.body.innerHTML.includes('История'), 'history header missing');
  assert($('.hist-card'), 'history card missing');
  click($('.hist-card'));
  assert($('.hist-detail-head'), 'history detail not rendered');
});

// ── Статистика ──
check('stats tab renders', () => {
  click($('#tab-stats'));
  assert($('#stats-title'), 'stats title missing');
  assert($('.stat-chip'), 'muscle group chips missing');
  const exChip = doc.querySelector('[data-action="select-exercise"]');
  if (exChip) { click(exChip); assert(window.state.selectedExercise, 'exercise not selected'); }
  click($('[data-action="toggle-filter"]'));
  assert(window.state.filterOpen === true, 'filter did not open');
  click($('[data-action="toggle-filter"]'));
  assert(window.state.filterOpen === false, 'filter did not close');
  click(doc.querySelector('[data-action="select-period"][data-payload="week"]'));
  assert(window.state.selectedPeriod === 'week', 'period not changed');
});

// ── Суперсеты в редакторе ──
check('superset creation & dissolve', () => {
  click($('#tab-programs'));
  click($('[data-action="edit-program"]'));
  click($('[data-action="add-exercise"]'));
  const inputs = doc.querySelectorAll('.exercise-name-input[data-scope="editor"]');
  inputs[1].value = 'Row';
  inputs[1].dispatchEvent(new window.Event('input', { bubbles: true }));
  const muscles = doc.querySelectorAll('.muscle-input[data-scope="editor"]');
  muscles[1].value = 'Спина';
  muscles[1].dispatchEvent(new window.Event('input', { bubbles: true }));
  const toggles = doc.querySelectorAll('[data-action="toggle-superset"]');
  click(toggles[0]);
  click(doc.querySelectorAll('[data-action="toggle-superset"]')[1]);
  const exs = window.state.editingProgram.exercises;
  assert(exs[0].supersetId && exs[0].supersetId === exs[1].supersetId, 'superset not linked');
  click($('[data-action="save-program"]'));
  const p = window.DataAPI.getProgramById(progId);
  assert(p.exercises[0].supersetId === p.exercises[1].supersetId, 'superset not persisted');
});

// ── Навигация назад / выход ──
check('back button from workout prompts exit', () => {
  click($('[data-action="start-workout"]'));
  window.navigateBack(); // tg BackButton handler
  assert($('#workout-exit-modal'), 'exit modal not shown on back');
  click(doc.querySelector('[data-action="workout-cancel"]'));
  window.discardWorkoutAndOpenPrograms ? null : null;
});

check('discard workout', () => {
  click($('[data-action="finish-workout"]'));
  click(doc.querySelector('[data-action="workout-discard"]'));
  assert(window.state.activeWorkout === null, 'workout not discarded');
});

// ── Управление группами мышц ──
check('muscle groups modal CRUD', () => {
  click($('[data-action="create-program"]'));
  click($('[data-action="open-mg-modal"]'));
  assert($('#mg-modal'), 'mg modal not opened');
  $('#mg-new-input').value = 'Cardio';
  click(doc.querySelector('[data-action="mg-add"]'));
  assert(window.getMuscleGroups().includes('Cardio'), 'group not added');
  // rename
  const editBtn = [...doc.querySelectorAll('[data-action="mg-edit-start"]')].find(b => b.dataset.payload === 'Cardio');
  click(editBtn);
  $('#mg-edit-input').value = 'HIIT';
  click(doc.querySelector('[data-action="mg-edit-save"]'));
  assert(window.getMuscleGroups().includes('HIIT'), 'group not renamed');
  const delBtn = [...doc.querySelectorAll('[data-action="mg-delete"]')].find(b => b.dataset.payload === 'HIIT');
  click(delBtn); // confirm -> true
  assert(!window.getMuscleGroups().includes('HIIT'), 'group not deleted');
});

// ── Данные: экспорт/импорт/reset ──
check('reset all data', () => {
  window.resetAllData();
  assert(window.DataAPI.getPrograms().length === 0, 'programs not reset');
  assert(window.DataAPI.getHistory().length === 0, 'history not reset');
});

// ── Автовосстановление тренировки ──
check('active workout persistence', () => {
  click($('[data-action="create-program"]'));
  $('#prog-name').value = 'P2';
  $('#prog-name').dispatchEvent(new window.Event('input', { bubbles: true }));
  click($('[data-action="add-exercise"]'));
  const n = $('.exercise-name-input[data-scope="editor"]'); n.value = 'Squat'; n.dispatchEvent(new window.Event('input', { bubbles: true }));
  const m = $('.muscle-input[data-scope="editor"]'); m.value = 'Ноги'; m.dispatchEvent(new window.Event('input', { bubbles: true }));
  click($('[data-action="save-program"]'));
  click($('[data-action="start-workout"]'));
  click(doc.querySelector('[data-action="adjust-set"][data-payload$="weight:2.5"]'));
  assert($('#workout-timer'), 'workout screen expected');
  // restore logic
  window.state.activeWorkout = null;
  assert(window.restoreActiveWorkout() === true, 'restore failed');
  assert(window.state.activeWorkout.exercises[0].sets[0].weight === 2.5, 'restored weight wrong: ' + window.state.activeWorkout.exercises[0].sets[0].weight);
});

// ── Валидация полей ──
check('weight/reps validation', () => {
  assert(window.parseWeight('1001') === null, 'over max accepted');
  assert(window.parseWeight('-1') === null, 'negative accepted');
  assert(window.parseWeight('7.5') === 7.5, 'decimal rejected');
  assert(window.parseReps('abc') === null, 'NaN accepted');
  assert(window.parseReps('101') === null, 'reps over max accepted');
});

// ── Итог ──
console.log('\n===== RESULTS =====');
for (const [st, name] of results) console.log(st.padEnd(4), name);
if (errors.length) { console.log('\n===== PAGE ERRORS/WARNINGS ====='); errors.forEach(e => console.log(e)); }
const fails = results.filter(r => r[0] === 'FAIL').length;
console.log('\n' + (results.length - fails) + '/' + results.length + ' checks passed; page errors: ' + errors.length);
if (fails || errors.length) process.exitCode = 1;

}
