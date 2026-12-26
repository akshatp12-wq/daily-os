// Fitness — one muscle group per lift day, enough protein, watch the waist.
//   Your own rotation of lift days (cfg.plan) that carries weights forward, cardio, protein by tap, a 5-minute posture routine, body check-ins.
//   A deal week (set in Goals) drops the bar to two lifts and no cardio. A saved session can count toward the gym goal's hours.
// Its own storage key; syncs as fitness.json in the private repo when sync is on. No personal numbers live in this file.
import * as L from './logic.js';
import { spark } from './charts.js';
import { pick3, mergeById } from './sync.js';

export const FKEY = 'dailyos.fitness';
const DRAFT = FKEY + '.draft', DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const uid = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const num = (v) => Number.isFinite(v) && v > 0;

// ---- The program ----
// type: weight | reps | secs. top = what to reach on every set before the weight goes up by `step`.
const W = (id, group, name, start, unit = 'lb', o = {}) => ({ id, group, name, type: 'weight', unit, start, step: 5, top: 12, ...o });
const R = (id, group, name, top, type = 'reps') => ({ id, group, name, type, top });
// Everything here needs only dumbbells, kettlebells, a bench, or a pulldown/row cable station.
export const LIBRARY = [
  W('squat', 'Legs', 'Goblet squat', 25), W('rdl', 'Legs', 'Romanian deadlift', 25, 'lb each'), W('thrust', 'Legs', 'Hip thrust on bench', 35), W('split', 'Legs', 'Split squat', 10, 'lb each', { top: 10 }),
  W('stepup', 'Legs', 'Step-up on bench', 10, 'lb each', { top: 10 }), W('lunge', 'Legs', 'Reverse lunge', 10, 'lb each', { top: 10 }), W('swing', 'Legs', 'Kettlebell swing', 25, 'lb', { top: 15 }), W('calf', 'Legs', 'Calf raise', 20, 'lb each', { top: 15 }),
  W('pull', 'Back', 'Lat pulldown', 60), W('row', 'Back', 'Cable row', 50), W('drow', 'Back', 'One-arm dumbbell row', 25), W('crow', 'Back', 'Chest-supported row', 15, 'lb each'), W('narrow', 'Back', 'Close-grip pulldown', 60),
  W('bench', 'Chest', 'Dumbbell bench', 20, 'lb each'), W('incline', 'Chest', 'Incline dumbbell bench', 15, 'lb each'), W('floor', 'Chest', 'Dumbbell floor press', 20, 'lb each'), W('fly', 'Chest', 'Dumbbell fly', 10, 'lb each'), R('pushup', 'Chest', 'Push-up', 12),
  W('press', 'Shoulders', 'Overhead press', 15, 'lb each'), W('lateral', 'Shoulders', 'Lateral raise', 5, 'lb each', { top: 15 }), W('rear', 'Shoulders', 'Rear delt fly', 5, 'lb each', { top: 15 }), W('kbpress', 'Shoulders', 'One-arm kettlebell press', 15),
  W('curl', 'Arms', 'Biceps curl', 15, 'lb each'), W('hammer', 'Arms', 'Hammer curl', 15, 'lb each'), W('over', 'Arms', 'Overhead triceps extension', 15), W('tri', 'Arms', 'Triceps pushdown', 25),
  R('bug', 'Core', 'Dead bug, each side', 10), R('plank', 'Core', 'Plank', 45, 'secs'), R('side', 'Core', 'Side plank, each side', 30, 'secs'), W('carry', 'Core', 'Suitcase carry, each side', 25, 'lb', { top: 12 }),
];
export const GROUPS = ['Legs', 'Back', 'Chest', 'Shoulders', 'Arms', 'Core'];
const pickEx = (ids) => ids.map((id) => ({ ...LIBRARY.find((l) => l.id === id) }));
const STARTERS = { Legs: ['squat', 'rdl', 'thrust', 'split', 'bug'], Back: ['pull', 'row', 'drow', 'rear', 'curl'], Chest: ['bench', 'incline', 'press', 'lateral', 'over'],
  Shoulders: ['press', 'lateral', 'rear', 'kbpress'], Arms: ['curl', 'over', 'hammer', 'tri'], Core: ['bug', 'plank', 'side', 'carry'] };
export const starterDay = (group, id) => ({ id, name: group, ex: pickEx(STARTERS[group] || []) });
export const defaultPlan = () => ['Legs', 'Back', 'Chest'].map((g) => starterDay(g, g.toLowerCase()));
export const CARDIO = ['Treadmill run', 'Incline walk', 'Stairmaster', 'Bike', 'Outdoor run'];
const amount = (l) => (l.type === 'secs' ? `${l.top} sec` : `${l.top} reps`);
export const POSTURE = ['Glute bridge, 2 × 15', 'Dead bug, 2 × 10 per side', 'Half-kneeling hip flexor stretch, 45 sec per side'];
export const MEASURES = [['weight', 'Weight', 'lb'], ['waist', 'Waist', 'in'], ['neck', 'Neck', 'in'], ['chest', 'Chest', 'in'], ['hips', 'Hips', 'in'], ['thigh', 'Thigh', 'in'],
  ['armR', 'Right biceps', 'in'], ['armL', 'Left biceps', 'in'], ['foreR', 'Right forearm', 'in'], ['foreL', 'Left forearm', 'in']];


export const freshFitness = () => ({ v: 2, pristine: true, cfg: { protein: 120, waistGoal: 0, lifts: 3, runs: 2, plan: defaultPlan() },
  foods: [{ id: 'f-shake', name: 'Whey in milk', g: 33 }, { id: 'f-whey', name: 'Whey in water', g: 25 }, { id: 'f-yog', name: 'Greek yogurt', g: 16 }, { id: 'f-meal', name: 'Seamless meal', g: 22 }],
  sessions: [], eaten: [], posture: [], checks: [] });

// v1 had fixed A/B days; keep the whole log and start on the muscle-group plan.
export const migrateFitness = (d) => (isObj(d) && d.v === 1 && isObj(d.cfg) ? { ...d, v: 2, cfg: { ...d.cfg, plan: defaultPlan() } } : d);

// ---- Rules ----
const byDay = (a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : (a.at || 0) - (b.at || 0));
const lifted = (F) => F.sessions.filter((s) => s.kind !== 'run').sort(byDay);
// The day after the last one you did, in the plan's order.
export function nextDay(F) {
  const p = F.cfg.plan, s = lifted(F).reverse().find((x) => p.some((d) => d.id === x.kind));
  return s ? p[(p.findIndex((d) => d.id === s.kind) + 1) % p.length] : p[0];
}
// How often each muscle group comes round at this many lifts a week.
export const everyDays = (F) => Math.round((7 * F.cfg.plan.length) / Math.max(1, F.cfg.lifts));
// Two sets per lift for the first two weeks, then three.
export function setsNow(F, day) { const f = lifted(F)[0]; return f && L.addDays(f.day, 14) <= day ? 3 : 2; }
// Last time's weight; one step up once every set reached the top of the range.
export function suggestLift(F, l) {
  const last = lifted(F).reverse().map((s) => (s.lifts || {})[l.id]).find((x) => x && x.reps.some((r) => r > 0));
  if (!last) return { w: l.start || 0, up: false, last: null };
  const up = l.type === 'weight' && last.reps.length > 1 && last.reps.every((r) => r >= l.top);
  return { w: up ? last.w + l.step : last.w, up, last };
}
// First tap logs the top of the range, each tap after takes one off, then it clears.
export function tapRep(l, r) { const d = l.type === 'secs' ? 5 : 1; return !r ? l.top : r - d < l.top / 3 ? 0 : r - d; }
export function weekOf(F, day, deal = false) {
  const ds = new Set(L.weekDays(day)), s = F.sessions.filter((x) => ds.has(x.day));
  const want = deal ? { lifts: Math.min(2, F.cfg.lifts), runs: 0 } : { lifts: F.cfg.lifts, runs: F.cfg.runs };
  const lifts = s.filter((x) => x.kind !== 'run').length, runs = s.length - lifts;
  return { lifts, runs, want, hit: lifts >= want.lifts && runs >= want.runs, posture: F.posture.filter((p) => ds.has(p.id)).length };
}
export const proteinOn = (F, day) => F.eaten.filter((e) => e.day === day).reduce((s, e) => s + e.g, 0);
// Average of a week's check-ins, so one salty dinner doesn't look like a trend.
export function weekly(F, field, day, n = 8) {
  return Array.from({ length: n }, (_, i) => {
    const ds = L.weekDays(L.addDays(day, -7 * (n - 1 - i))), v = F.checks.filter((c) => ds.includes(c.day) && num(c[field])).map((c) => c[field]);
    return { wk: ds[0], v: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null };
  });
}
// The three-week rule: compare the newest weekly average with one at least three weeks older.
export function verdict(F, day) {
  const span = (f) => {
    const p = weekly(F, f, day, 6).filter((x) => x.v != null), b = p.at(-1), a = b && [...p].reverse().find((x) => L.addDays(x.wk, 21) <= b.wk);
    return a ? { d: b.v - a.v, weeks: Math.round((L.dayStart(b.wk) - L.dayStart(a.wk)) / 6048e5), from: a.v } : null;
  };
  const w = span('weight'), t = span('waist');
  if (!w) return null;
  if (-w.d / w.weeks > w.from * 0.01) return { kind: 'fast', text: 'You’re losing more than 1% of your weight a week. Eat a bit more so you keep muscle.' };
  if (!t) return null;
  if (t.d <= -0.25) return { kind: 'good', text: `Waist down ${(-t.d).toFixed(1)} in over ${t.weeks} weeks. Keep going.` };
  if (w.d > -0.5) return { kind: 'stall', text: `Weight and waist haven’t dropped in ${w.weeks} weeks. Try about 150 fewer calories a day.` };
  return { kind: 'good', text: `Weight down ${(-w.d).toFixed(1)} lb over ${w.weeks} weeks. Keep going.` };
}
// Fill weeks between two check-ins so a line drawn from every-other-week waist numbers stays whole.
export function bridge(pts) {
  return pts.map((p, i) => {
    if (p.v != null) return p;
    const a = pts.slice(0, i).findLastIndex((x) => x.v != null), b = pts.findIndex((x, j) => j > i && x.v != null);
    return a < 0 || b < 0 ? p : { ...p, gap: true, v: pts[a].v + ((pts[b].v - pts[a].v) * (i - a)) / (b - a) };
  });
}
export const latest = (F, field) => [...F.checks].sort(byDay).reverse().find((c) => num(c[field])) || null;
// Weight weekly, waist every two weeks.
export function due(F, day) {
  const w = latest(F, 'weight'), t = latest(F, 'waist');
  if (!w && !t) return 'baseline';
  if (!t || L.addDays(t.day, 14) <= day) return 'waist';
  return !w || L.addDays(w.day, 7) <= day ? 'weight' : null;
}

// ---- Validation and sync ----
const list = (a, ok) => Array.isArray(a) && a.every((x) => isObj(x) && typeof x.id === 'string' && ok(x)) && new Set(a.map((x) => x.id)).size === a.length;
const validSession = (s) => DAY_RE.test(s.day) && typeof s.kind === 'string' && !!s.kind && Number.isFinite(s.min) &&
  (s.lifts == null || (isObj(s.lifts) && Object.values(s.lifts).every((x) => isObj(x) && Number.isFinite(x.w) && Array.isArray(x.reps) && x.reps.every(Number.isFinite))));
const validEx = (e) => typeof e.name === 'string' && Number.isFinite(e.top) && e.top > 0 && (e.type === 'weight' ? Number.isFinite(e.start) && Number.isFinite(e.step) && typeof e.unit === 'string' : ['reps', 'secs'].includes(e.type));
export function validFitness(d) {
  return isObj(d) && d.v === 2 && isObj(d.cfg) && list(d.cfg.plan, (p) => typeof p.name === 'string' && list(p.ex, validEx)) && d.cfg.plan.length > 0 && ['protein', 'waistGoal', 'lifts', 'runs'].every((k) => Number.isFinite(d.cfg[k])) &&
    list(d.foods, (f) => typeof f.name === 'string' && Number.isFinite(f.g)) && list(d.sessions, validSession) &&
    list(d.eaten, (e) => DAY_RE.test(e.day) && Number.isFinite(e.g)) && list(d.posture, (p) => DAY_RE.test(p.id)) && list(d.checks, (c) => DAY_RE.test(c.day));
}
export function mergeFitness3(base, local, remote) {
  base = base && migrateFitness(base); local = migrateFitness(local); remote = remote && migrateFitness(remote);
  if (!remote) return local;
  if (!base && local.pristine) return remote;
  const B = base || { cfg: {} }, out = { v: 2, cfg: {} };
  for (const k of new Set([...Object.keys(local.cfg), ...Object.keys(remote.cfg)])) { const v = pick3(B.cfg[k], local.cfg[k], remote.cfg[k]); if (v !== undefined) out.cfg[k] = v; }
  for (const k of ['foods', 'sessions', 'eaten', 'posture', 'checks']) out[k] = mergeById(B[k], local[k], remote[k]);
  return out;
}

// ---- UI ----
export function createFitness(ctx) {
  const { h, toast, showOverlay, closeOverlay, onClose, fmtH, goals, addToLot, openLot, viewDay, onChange = () => {}, syncOn = () => false } = ctx;
  const root = document.getElementById('fitness');
  let F = load(), pick = null; // pick: a day chosen on the card instead of the next one
  function load() {
    try {
      const raw = localStorage.getItem(FKEY);
      if (raw) { let d = null; try { d = migrateFitness(JSON.parse(raw)); } catch {} if (validFitness(d)) return d; localStorage.setItem(`${FKEY}.bad-${Date.now()}`, raw); }
    } catch {}
    return freshFitness();
  }
  const persist = () => { try { localStorage.setItem(FKEY, JSON.stringify(F)); return true; } catch { toast('Couldn’t save just now.'); return false; } };
  const save = () => { delete F.pristine; if (persist()) onChange(); };
  const commit = () => { save(); render(); };
  const today = () => L.dayKeyOf(Date.now());
  const day = () => { const v = viewDay(), t = today(); return v > t ? t : v; }; // the rail's day, never the future
  const dateOf = (k) => { const [y, m, d] = L.parseKey(k); return new Date(y, m - 1, d); };
  const fmtD = (k) => dateOf(k).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const dayName = (k) => (k === today() ? 'today' : dateOf(k).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }));
  const n1 = (v) => String(Math.round(v * 10) / 10);
  const btn = (label, onclick, cls = '', extra = {}) => h('button', { class: cls, onclick, ...extra }, label);
  const isDeal = (k) => !!(goals() && goals().week(k).deal);
  const gymGoal = () => (goals() ? goals().active().find((g) => g.words.some((w) => ['gym', 'lift', 'strength', 'workout'].includes(w))) : null) || null;
  const draft = { get: () => { try { const d = JSON.parse(localStorage.getItem(DRAFT)); return isObj(d) && Array.isArray(d.ex) && isObj(d.lifts) && DAY_RE.test(d.day) ? d : null; } catch { return null; } },
    set: (d) => { try { d ? localStorage.setItem(DRAFT, JSON.stringify(d)) : localStorage.removeItem(DRAFT); } catch {} } };
  const sheet = (label, ...kids) => showOverlay(h('div', { class: 'pop sheet center gwide fsheet', role: 'dialog', 'aria-label': label }, ...kids), 'fsheet', null, true);
  const stepper = (label, get, set, step, show, min = 0) => {
    const v = h('span', { class: 'val' }, show(get())), go = (d) => { set(Math.max(min, get() + d)); v.textContent = show(get()); };
    return h('div', { class: 'step' }, h('button', { 'aria-label': `${label} less`, onclick: () => go(-step) }, '−'), v, h('button', { 'aria-label': `${label} more`, onclick: () => go(step) }, '+'));
  };
  const remove = (key, x, msg) => { F[key] = F[key].filter((y) => y !== x); commit(); toast(msg, 'Undo', () => { F[key].push(x); commit(); }, 5000); };

  // Counting toward the gym goal: on by default unless the timer or planner already logged that day.
  function countBox(d, min) {
    const g = gymGoal();
    if (!g) return { el: h('p', { class: 'muted' }, 'Add a gym habit in Goals to count this toward your weekly hours.'), apply: () => null };
    const already = goals().doneOn(g.id, d), box = h('input', { type: 'checkbox', checked: already < min() / 2 });
    return { el: h('div', {}, h('label', { class: 'chk' }, box, `Count toward ${g.name} in Goals`), already ? h('p', { class: 'muted' }, `${fmtH(already)} already logged ${dayName(d)}.`) : null),
      apply: () => (box.checked ? goals().addTime(g.id, min(), d) : null) };
  }
  function addSession(s, msg) {
    F.sessions.push(s); commit();
    const w = weekOf(F, s.day, isDeal(s.day));
    toast(w.hit ? 'That’s your fitness week done.' : msg, 'Undo', () => dropSession(s), 6000);
  }
  function dropSession(s) { F.sessions = F.sessions.filter((x) => x !== s); if (s.add && goals()) goals().removeAdd(s.add); commit(); }

  // ---- Workout: tap a set for reps; it survives closing the sheet or the app ----
  const blank = (l, n) => ({ w: suggestLift(F, l).w, reps: Array(n).fill(0) });
  const chosen = () => F.cfg.plan.find((p) => p.id === pick) || nextDay(F);
  function openWorkout() {
    let d = draft.get();
    if (!d) {
      const p = chosen(), dy = day(), n = setsNow(F, dy);
      if (!p.ex.length) return openDay(p);
      d = { kind: p.id, name: p.name, day: dy, min: 45, sets: n, ex: structuredClone(p.ex), lifts: Object.fromEntries(p.ex.map((l) => [l.id, blank(l, n)])) };
    }
    const rows = h('div', {});
    const drawRows = () => rows.replaceChildren(...d.ex.map((l, at) => {
      const x = d.lifts[l.id], s = suggestLift(F, l), wt = l.type === 'weight';
      const note = s.up ? `Up from ${n1(s.last.w)}. All sets hit ${l.top} last time.` : s.last ? `Last time ${wt ? `${n1(s.last.w)} × ` : ''}${s.last.reps.join(', ')}` : `Aim for ${amount(l)}`;
      const swapRow = h('div', { class: 'chips fswap', hidden: true });
      const swap = btn('Swap', () => {
        swapRow.hidden = !swapRow.hidden;
        const opts = LIBRARY.filter((o) => o.group === l.group && !d.ex.some((e) => e.id === o.id));
        swapRow.replaceChildren(...(opts.length ? opts.map((o) => btn(o.name, () => { delete d.lifts[l.id]; d.ex[at] = { ...o }; d.lifts[o.id] = blank(o, d.sets); draft.set(d); drawRows(); }, 'chip')) : [h('p', { class: 'muted' }, 'No swaps listed. Edit your plan to change this one.')]));
      }, 'link fswapb', { 'aria-label': `Swap ${l.name} for today` });
      const sets = x.reps.map((_, i) => {
        const b = h('button', { class: 'fset', onclick: () => { x.reps[i] = tapRep(l, x.reps[i]); if (x.reps[i]) swap.hidden = true; draw(); draft.set(d); } });
        const draw = () => { b.textContent = x.reps[i] || '·'; b.classList.toggle('on', x.reps[i] > 0); b.setAttribute('aria-label', `${l.name} set ${i + 1}: ${x.reps[i] || 'not done'}`); };
        draw(); return b;
      });
      swap.hidden = x.reps.some((v) => v > 0);
      return h('div', { class: 'flift', 'data-lift': l.id },
        h('div', { class: 'fln' }, h('b', {}, l.name), h('span', { class: 'gsub' + (s.up ? ' fup' : '') }, note), swap),
        wt ? stepper(l.name, () => x.w, (v) => { x.w = v; draft.set(d); }, l.step, (v) => `${n1(v)} ${l.unit}`) : h('div', {}),
        swapRow, h('div', { class: 'fsets' }, sets));
    }));
    drawRows();
    const count = countBox(d.day, () => d.min), started = () => Object.values(d.lifts).some((x) => x.reps.some((v) => v > 0));
    sheet(`${d.name} workout`,
      h('div', { class: 'gsheethead' }, h('h3', {}, d.name), h('span', { class: 'gsub' }, dayName(d.day))),
      h('p', { class: 'muted' }, 'Tap a set when it’s done. Tap again for fewer reps. Stop each set with 2 or 3 good reps left.'),
      rows,
      h('div', { class: 'gsec' }, h('h4', {}, 'How long'), stepper('Minutes', () => d.min, (v) => { d.min = v; draft.set(d); }, 5, fmtH, 5)),
      count.el,
      h('div', { class: 'row' }, btn('Discard', () => { draft.set(null); closeOverlay(); render(); }, 'danger'),
        btn('Save workout', () => {
          if (!started()) return toast('Tap at least one set first.');
          const lifts = Object.fromEntries(Object.entries(d.lifts).filter(([, x]) => x.reps.some((v) => v > 0)));
          const add = count.apply(), s = { id: uid(), day: d.day, kind: d.kind, name: d.name, min: d.min, lifts, at: Date.now(), ...(add ? { add } : {}) };
          draft.set(null); pick = null; closeOverlay(); addSession(s, `${d.name} saved.`);
        }, 'primary')));
    onClose(render);
  }
  function openCardio() {
    const last = [...F.sessions].sort(byDay).reverse().find((s) => s.kind === 'run' && s.mode);
    let min = 20, mode = last ? last.mode : CARDIO[0]; const d = day(), count = countBox(d, () => min), chips = h('div', { class: 'chips' });
    const draw = () => chips.replaceChildren(...CARDIO.map((c) => btn(c, () => { mode = c; draw(); }, 'chip' + (c === mode ? ' sel' : ''), { 'aria-pressed': c === mode ? 'true' : 'false', style: '--c:var(--accent)' })));
    draw();
    sheet('Log cardio', h('h3', {}, `Cardio, ${dayName(d)}`), chips, stepper('Minutes', () => min, (v) => { min = v; }, 5, fmtH, 5), count.el,
      h('div', { class: 'row' }, btn('Cancel', closeOverlay), btn('Save cardio', () => { const add = count.apply(); closeOverlay(); addSession({ id: uid(), day: d, kind: 'run', mode, min, at: Date.now(), ...(add ? { add } : {}) }, `${mode} saved.`); }, 'primary')));
  }

  // ---- Your plan: days, their exercises, and each exercise's numbers ----
  const text = (v, label, set, ph = '') => { const i = h('input', { type: 'text', value: v, maxlength: '60', autocomplete: 'off', 'aria-label': label, placeholder: ph }); i.addEventListener('input', () => { if (i.value.trim()) { set(i.value.trim()); save(); } }); return i; };
  const detail = (e) => (e.type === 'weight' ? `${n1(suggestLift(F, e).w)} ${e.unit}, ${amount(e)}` : amount(e));
  const up = (arr, x, redraw) => btn('↑', () => { const i = arr.indexOf(x); if (i > 0) { arr.splice(i, 1); arr.splice(i - 1, 0, x); save(); redraw(); } }, 'sm gx', { 'aria-label': `Move ${x.name} up`, disabled: arr[0] === x });
  const line = (x, sub, open, ...side) => h('div', { class: 'grow fline' }, h('button', { class: 'fopen', onclick: open }, h('b', {}, x.name), h('span', { class: 'gsub' }, sub)), ...side);
  function openPlan() {
    const p = F.cfg.plan, days = h('div', { class: 'glist' }), rate = h('p', { class: 'muted' });
    const draw = () => {
      days.replaceChildren(...p.map((d) => line(d, d.ex.map((e) => e.name).join(', ') || 'No exercises yet', () => openDay(d), up(p, d, draw))));
      rate.textContent = `${p.length} day${p.length === 1 ? '' : 's'} in rotation at ${F.cfg.lifts} lifts a week: each one comes up about every ${everyDays(F)} days.${everyDays(F) > 8 ? ' Once a week or more works better, so lift more often or combine days.' : ''}`;
    };
    draw();
    const add = (g) => { const d = g ? starterDay(g, uid()) : { id: uid(), name: 'New day', ex: [] }; p.push(d); save(); openDay(d); };
    sheet('Your plan', h('h3', {}, 'Your plan'), rate, days,
      h('div', { class: 'gsec' }, h('h4', {}, 'Add a day'), h('div', { class: 'chips' }, GROUPS.filter((g) => !p.some((d) => d.name === g)).map((g) => btn(g, () => add(g), 'chip')), btn('Blank', () => add(), 'chip'))),
      h('div', { class: 'row' }, btn('Reset plan', () => { const old = p; F.cfg.plan = defaultPlan(); save(); closeOverlay(); toast('Back to the starting plan. Your log is untouched.', 'Undo', () => { F.cfg.plan = old; commit(); }, 6000); }), btn('Done', closeOverlay, 'primary')));
    onClose(render);
  }
  function openDay(d) {
    const rows = h('div', { class: 'glist' }), lib = h('div', { class: 'chips' }), tabs = h('div', { class: 'chips' });
    let g = GROUPS.includes(d.name) ? d.name : (d.ex[0] && d.ex[0].group) || 'Legs';
    const draw = () => {
      rows.replaceChildren(...(d.ex.length ? d.ex.map((e) => line(e, detail(e), () => openEx(d, e), up(d.ex, e, draw), btn('✕', () => { d.ex.splice(d.ex.indexOf(e), 1); save(); draw(); }, 'sm gx', { 'aria-label': `Remove ${e.name}` }))) : [h('p', { class: 'muted' }, 'Add your first exercise below.')]));
      tabs.replaceChildren(...GROUPS.map((x) => btn(x, () => { g = x; draw(); }, 'chip' + (x === g ? ' sel' : ''), { style: '--c:var(--accent)', 'aria-pressed': x === g ? 'true' : 'false' })));
      lib.replaceChildren(...LIBRARY.filter((l) => l.group === g && !d.ex.some((e) => e.id === l.id)).map((l) => btn(`+ ${l.name}`, () => { d.ex.push({ ...l }); save(); draw(); }, 'chip flib')),
        btn('+ Your own', () => { const e = { ...W(uid(), g, 'New exercise', 10) }; d.ex.push(e); save(); openEx(d, e); }, 'chip flib'));
    };
    draw();
    sheet('Edit day', h('div', { class: 'gsheethead' }, text(d.name, 'Day name', (v) => { d.name = v; })), rows,
      h('div', { class: 'gsec' }, h('h4', {}, 'Add an exercise'), tabs, lib),
      h('div', { class: 'row' }, F.cfg.plan.length > 1 ? btn('Delete day', () => { const p = F.cfg.plan, i = p.indexOf(d); p.splice(i, 1); save(); openPlan(); toast(`Deleted ${d.name}`, 'Undo', () => { p.splice(i, 0, d); closeOverlay(); commit(); }, 5000); }, 'danger') : null, btn('Back to plan', openPlan, 'primary')));
    onClose(render);
  }
  function openEx(d, e) {
    const body = h('div', { class: 'glist' }), sec = (t, ...k) => h('div', { class: 'gsec' }, h('h4', {}, t), ...k);
    const seg = (opts, cur, set) => h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: v === cur ? 'sel' : '', 'aria-pressed': v === cur ? 'true' : 'false', onclick: () => { set(v); save(); draw(); } }, l)));
    const step = (label, key, by, show, min) => sec(label, stepper(label, () => e[key], (v) => { e[key] = v; save(); }, by, show, min));
    const setType = (t) => { if (t === e.type) return; e.type = t; e.top = t === 'secs' ? 30 : 12; if (t === 'weight') { e.unit ||= 'lb'; e.start ??= 10; e.step ||= 5; } };
    const draw = () => { const wt = e.type === 'weight', last = suggestLift(F, e).last; body.replaceChildren(...[
      sec('Measured by', seg([['weight', 'Weight'], ['reps', 'Reps only'], ['secs', 'Seconds']], e.type, setType)),
      wt ? sec('Weight is', seg([['lb', 'Total'], ['lb each', 'Each hand']], e.unit, (v) => { e.unit = v; })) : null,
      wt ? (last ? h('p', { class: 'muted' }, `Next workout starts from your log: ${n1(suggestLift(F, e).w)} ${e.unit}. Change it during the workout.`) : step('Starting weight', 'start', 2.5, (v) => `${n1(v)} ${e.unit}`, 0)) : null,
      wt ? step('Goes up by', 'step', 2.5, (v) => `${n1(v)} lb`, 2.5) : null,
      step(wt ? 'Add weight when every set hits' : 'Aim for', 'top', e.type === 'secs' ? 5 : 1, () => amount(e), e.type === 'secs' ? 10 : 3)].filter(Boolean)); };
    draw();
    const name = text(e.name, 'Exercise name', (v) => { e.name = v; });
    sheet('Edit exercise', h('div', { class: 'gsheethead' }, name), body, btn(`Back to ${d.name}`, () => openDay(d), 'primary'));
    onClose(render);
    if (e.name === 'New exercise') setTimeout(() => { name.focus(); name.select(); }, 50);
  }

  // ---- Protein ----
  function eat(name, g) {
    const e = { id: uid(), day: day(), name, g, at: Date.now() };
    F.eaten.push(e); commit();
    toast(`${name}, ${g}g`, 'Undo', () => { F.eaten = F.eaten.filter((x) => x !== e); commit(); }, 4000);
  }
  const field = (label, props) => { const i = h('input', { type: 'text', autocomplete: 'off', ...props }); return [h('label', { class: 'fl' }, label, i), i]; };
  const value = (i) => { const v = parseFloat(String(i.value).replace(',', '.')); return Number.isFinite(v) && v > 0 ? v : null; };
  function openFood() {
    const [nl, name] = field('What', { maxlength: '60', placeholder: 'Tofu bowl, no onion or garlic' }), [gl, g] = field('Protein, grams', { inputmode: 'numeric', placeholder: '25' });
    const keep = h('input', { type: 'checkbox', checked: true });
    sheet('Add food', h('h3', {}, 'Something else'), nl, gl, h('label', { class: 'chk' }, keep, 'Save as a one-tap button'),
      h('div', { class: 'row' }, btn('Cancel', closeOverlay), btn('Add', () => {
        const v = value(g); if (!v) return g.focus();
        const nm = name.value.trim() || 'Food';
        if (keep.checked && !F.foods.some((f) => f.name === nm)) F.foods.push({ id: uid(), name: nm, g: Math.round(v) });
        closeOverlay(); eat(nm, Math.round(v));
      }, 'primary')));
    setTimeout(() => name.focus(), 50);
  }

  // ---- Body check-in ----
  function openCheck(first = false) {
    const d = day(), cur = F.checks.find((c) => c.day === d) || {}, inputs = {};
    const make = ([k, label, unit]) => { const last = latest(F, k), [el, i] = field(`${label}, ${unit}`, { inputmode: 'decimal', 'data-m': k, value: cur[k] || '', placeholder: last ? n1(last[k]) : '' }); inputs[k] = i; return el; };
    const [hl, height] = field('Height, in', { inputmode: 'decimal', placeholder: '68', value: F.cfg.height || '' });
    sheet('Check in', h('h3', {}, first ? 'Your starting point' : `Check in, ${dayName(d)}`),
      h('p', { class: 'muted' }, 'Weigh yourself in the morning before eating. Measure your waist at the navel, relaxed.'),
      first ? hl : null, h('div', { class: 'fgrid2' }, MEASURES.slice(0, 2).map(make)),
      h('details', { class: 'gmorebox', open: first }, h('summary', {}, 'Other measurements'), h('div', { class: 'fgrid2' }, MEASURES.slice(2).map(make))),
      first ? h('p', { class: 'muted' }, 'This sets your protein target (0.8 g per lb) and waist goal (half your height). Change either in Targets.') : null,
      h('div', { class: 'row' }, btn('Cancel', closeOverlay), btn('Save', () => {
        const c = { id: cur.id || uid(), day: d, at: Date.now() };
        for (const [k] of MEASURES) { const v = value(inputs[k]); if (v) c[k] = v; }
        if (!MEASURES.some(([k]) => c[k])) return inputs.weight.focus();
        if (first) { const H = value(height); if (H) { F.cfg.height = H; F.cfg.waistGoal = H / 2; } if (c.weight) F.cfg.protein = Math.round((c.weight * 0.8) / 5) * 5; }
        F.checks = [...F.checks.filter((x) => x !== cur), c]; closeOverlay(); commit(); toast('Checked in.');
      }, 'primary')));
    setTimeout(() => (first ? height : inputs.weight).focus(), 50);
  }

  // ---- Targets ----
  function openTargets() {
    const c = F.cfg, foods = h('div', { class: 'glist' });
    const row = (label, key, step, show, min) => h('div', { class: 'gsec' }, h('h4', {}, label), stepper(label, () => c[key], (v) => { c[key] = v; save(); }, step, show, min));
    const draw = () => foods.replaceChildren(...F.foods.map((f) => h('div', { class: 'grow' }, h('span', { class: 'fgrow' }, `${f.name}, ${f.g}g`),
      btn('✕', () => { F.foods = F.foods.filter((x) => x !== f); save(); draw(); }, 'sm gx', { 'aria-label': `Remove ${f.name}` }))));
    draw();
    sheet('Targets', h('h3', {}, 'Targets'), row('Lifts a week', 'lifts', 1, String, 1), row('Cardio a week', 'runs', 1, String, 0), row('Protein a day', 'protein', 5, (v) => `${v}g`, 40),
      row('Waist goal', 'waistGoal', 0.5, (v) => (v ? `${n1(v)} in` : 'Not set'), 0), h('p', { class: 'muted' }, 'A deal week, set in Goals, lowers this to two lifts and no cardio.'),
      h('div', { class: 'gsec' }, h('h4', {}, 'One-tap foods'), foods), btn('Done', closeOverlay, 'primary'));
    onClose(render);
  }

  // ---- The tab ----
  const dots = (label, done, want) => h('div', { class: 'fdots', role: 'img', 'aria-label': `${label}: ${done} of ${want}` }, h('span', {}, label),
    h('span', { class: 'fd' }, Array.from({ length: Math.max(done, want) }, (_, i) => h('i', { class: i < done ? 'on' : '' }))), h('b', {}, `${done}/${want}`));
  const card = (title, side, ...kids) => h('section', { class: 'fcard' }, h('header', {}, h('h3', {}, title), side), ...kids);

  function workoutCard(d) {
    const dr = draft.get(), nx = nextDay(F), p = dr ? { id: dr.kind, name: dr.name, ex: dr.ex } : chosen(), g = gymGoal();
    return card(dr ? `${p.name}, in progress` : p === nx ? `Next lift: ${p.name}` : `Lift: ${p.name}`, btn('Edit plan', openPlan, 'link fedit'),
      dr || F.cfg.plan.length < 2 ? null : h('div', { class: 'chips' }, F.cfg.plan.map((x) => btn(x.name, () => { pick = x.id; render(); }, 'chip' + (x === p ? ' sel' : ''), { style: '--c:var(--accent)', 'aria-pressed': x === p ? 'true' : 'false' }))),
      h('ul', { class: 'flist' }, p.ex.map((l) => { const s = suggestLift(F, l), w = dr && dr.lifts[l.id] ? dr.lifts[l.id].w : s.w;
        return h('li', {}, h('span', {}, l.name), h('b', { class: s.up ? 'fup' : '' }, l.type === 'weight' ? `${s.up ? '↑ ' : ''}${n1(w)} ${l.unit}` : amount(l))); })),
      h('p', { class: 'gsub' }, `${dr ? dr.sets : setsNow(F, d)} sets each`),
      h('div', { class: 'row' }, btn(dr ? 'Resume workout' : p.ex.length ? 'Start workout' : 'Add exercises', openWorkout, 'primary'), btn('Log cardio', openCardio)),
      btn('Plan it: add to Parking lot', () => { addToLot(`Lift: ${p.name} 45m`, { goal: g ? g.id : undefined, cat: g ? g.cats[0] : 'self' }); toast('In your Parking lot. Drag it onto a day.', 'Plan now', openLot, 5000); }, 'link gmore'));
  }
  function proteinCard(d) {
    const p = proteinOn(F, d), t = F.cfg.protein, list = F.eaten.filter((e) => e.day === d).sort(byDay);
    return card(`Protein ${dayName(d)}`, h('span', { class: 'gsub' }, p >= t ? 'Target hit' : `${t - p}g to go`),
      h('div', { class: 'fbig' }, h('b', {}, `${p}g`), h('span', {}, `of ${t}g`)),
      h('div', { class: 'gbar' }, h('i', { style: `width:${Math.min(100, (p / t) * 100)}%;background:var(--good)` })),
      h('div', { class: 'chips' }, F.foods.map((f) => btn(`${f.name} +${f.g}`, () => eat(f.name, f.g), 'chip')), btn('Other…', openFood, 'chip')),
      list.length ? h('details', { class: 'featen' }, h('summary', {}, `${list.length} logged`), list.map((e) => h('div', { class: 'grow' }, h('span', { class: 'fgrow' }, `${e.name}, ${e.g}g`),
        btn('✕', () => remove('eaten', e, `Removed ${e.name}`), 'sm gx', { 'aria-label': `Remove ${e.name}` })))) : null);
  }
  function postureCard(d) {
    const done = F.posture.some((p) => p.id === d);
    return card('Posture, 5 minutes', h('span', { class: 'gsub' }, `${weekOf(F, d).posture} of 7 days`),
      h('div', { class: 'fweek' }, L.weekDays(d).map((k) => h('span', { class: (F.posture.some((p) => p.id === k) ? 'on' : '') + (k === d ? ' now' : '') }, dateOf(k).toLocaleDateString([], { weekday: 'narrow' })))),
      h('ul', { class: 'flist' }, POSTURE.map((x) => h('li', {}, x))),
      btn(done ? '✓ Done ' + dayName(d) : 'Mark done', () => { F.posture = done ? F.posture.filter((p) => p.id !== d) : [...F.posture, { id: d }]; commit(); }, done ? 'fdone' : '', { 'aria-pressed': done ? 'true' : 'false' }));
  }
  function trend(field, label, unit, d, goal) {
    const pts = weekly(F, field, d), vals = pts.map((p) => p.v).filter((v) => v != null), cur = latest(F, field), first = [...F.checks].sort(byDay).find((c) => num(c[field]));
    const box = h('div', { class: 'spark' }, h('div', { class: 'k' }, label), h('div', { class: 'v' }, cur ? `${n1(cur[field])} ${unit}` : 'No data'),
      h('div', { class: 'gsub' }, cur && first !== cur ? `${cur[field] <= first[field] ? '−' : '+'}${n1(Math.abs(cur[field] - first[field]))} ${unit} since ${fmtD(first.day)}` : '', goal ? `${cur && first !== cur ? ' · ' : ''}goal ${n1(goal)} ${unit}` : ''));
    if (vals.length > 1) {
      const lo = Math.min(...vals), hi = Math.max(...vals), pad = Math.max((hi - lo) * 0.25, 0.5), c = h('div', {});
      box.append(c);
      requestAnimationFrame(() => { c.innerHTML = spark(bridge(pts).map((p) => ({ v: p.v, label: fmtD(p.wk), ...(p.gap ? { tip: `${fmtD(p.wk)}: no check-in` } : {}) })), c.clientWidth || 260, { fmt: (v) => `${n1(v)} ${unit}`, lo: lo - pad, hi: hi + pad }); });
    }
    return box;
  }
  function bodyCard(d) {
    const need = due(F, d), v = verdict(F, d);
    if (need === 'baseline') return card('Body', null, h('p', { class: 'gcue' }, 'Add your height, weight and waist once. Your protein target and waist goal come from them.'), btn('Add your starting point', () => openCheck(true), 'primary'));
    return card('Body', h('span', { class: 'gsub' }, need ? `${need === 'waist' ? 'Weight and waist' : 'Weight'} due` : 'Weekly averages'),
      v ? h('p', { class: `fnote ${v.kind}` }, v.text) : null,
      h('div', { class: 'sparks' }, trend('weight', 'Weight', 'lb', d), trend('waist', 'Waist', 'in', d, F.cfg.waistGoal)),
      btn('Check in', () => openCheck(), need ? 'primary' : ''));
  }
  function recent() {
    const s = [...F.sessions].sort(byDay).reverse().slice(0, 6);
    if (!s.length) return null;
    return card('Recent sessions', null, h('div', {}, s.map((x) => h('div', { class: 'grow' }, h('span', { class: 'fgrow' }, h('b', {}, x.kind === 'run' ? x.mode || 'Run' : x.name || `Day ${x.kind}`), ` ${fmtH(x.min)}, ${fmtD(x.day)}`),
      btn('✕', () => { const add = x.add; dropSession(x); toast('Session removed', 'Undo', () => { if (add && gymGoal()) x.add = goals().addTime(gymGoal().id, x.min, x.day); F.sessions.push(x); commit(); }, 5000); }, 'sm gx', { 'aria-label': `Remove session ${fmtD(x.day)}` })))));
  }
  function render() {
    const d = day(), deal = isDeal(d), w = weekOf(F, d, deal), rec = recent(), top = root.scrollTop;
    root.replaceChildren(
      h('div', { class: 'ghead' }, h('h2', {}, 'Fitness'), btn('Targets', openTargets, 'link')),
      h('div', { class: 'gsum' }, h('span', { class: 'k' }, deal ? 'Deal week' : d === today() ? 'This week' : `Week of ${fmtD(L.weekDays(d)[0])}`), dots('Lifts', w.lifts, w.want.lifts), w.want.runs || w.runs ? dots('Cardio', w.runs, w.want.runs) : null,
        h('span', { class: 'gsub' + (w.hit ? ' fup' : '') }, w.hit ? '✓ Week done' : deal ? 'Two lifts still win the week' : '')),
      h('div', { class: 'fcols' }, h('div', {}, workoutCard(d), h('div', { class: 'fpost' }, postureCard(d))), h('div', {}, proteinCard(d), bodyCard(d), ...(rec ? [rec] : []))),
      h('p', { class: 'gsub gcenter' }, syncOn() ? 'Syncs with your other devices through your private repo.' : 'Stays on this device until you turn on sync (Export / Backup).'));
    root.scrollTop = top;
  }
  return { render, get data() { return F; }, replace(next) { F = next; persist(); } };
}
