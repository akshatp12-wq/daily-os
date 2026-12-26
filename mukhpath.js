// Mukhpath — read and practise the booklet. Practice is recall first: see the prompt, say it, then reveal.
// "Got it" spaces an item out (1, 3, 7, 16, 35 days); "Again" brings it back this session. New items come 10 a day.
// The booklet is imported once and kept with your progress in its own key; with sync on it lives in your
// private repo (mukhpath.json), never in the public app.
import * as L from './logic.js';
import { pick3 } from './sync.js';

export const MKEY = 'dailyos.mukhpath';
export const LKEY = 'dailyos.mukhpath.lang'; // per device
export const GAPS = [0, 1, 3, 7, 16, 35];
export const NEW_PER_DAY = 10, LEARNED = 3;
export const LANGS = [['en', 'English'], ['tr', 'Translit'], ['gu', 'ગુજરાતી']];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

export const freshMukh = () => ({ v: 1, book: null, prog: {} });
export function validBook(b) {
  return isObj(b) && Array.isArray(b.sections) && b.sections.every((s) => isObj(s) && typeof s.id === 'string' && typeof s.name === 'string') &&
    Array.isArray(b.items) && b.items.length > 0 && b.items.every((it) => isObj(it) && typeof it.id === 'string' && typeof it.sec === 'string' && typeof it.q === 'string' &&
      ['en', 'tr', 'gu'].every((f) => typeof it[f] === 'string')) && new Set(b.items.map((it) => it.id)).size === b.items.length;
}
export function validMukh(d) {
  return isObj(d) && d.v === 1 && (d.book === null || validBook(d.book)) && isObj(d.prog) &&
    Object.values(d.prog).every((p) => isObj(p) && Number.isInteger(p.box) && p.box >= 0 && p.box < GAPS.length && DAY_RE.test(p.due) && DAY_RE.test(p.first || p.due));
}

// ---- Spaced practice ----
export function grade(p, ok, today, now = Date.now()) {
  const first = (p && p.first) || today;
  if (!ok) return { box: 0, due: today, first, last: now };
  const box = Math.min(GAPS.length - 1, (p ? p.box : 0) + 1);
  return { box, due: L.addDays(today, GAPS[box]), first, last: now };
}
// Today's queue: items due (oldest first), then up to the day's new ones (in booklet order).
export function queue(book, prog, today, sec = 'all', extraNew = 0) {
  const items = book.items.filter((it) => sec === 'all' || it.sec === sec);
  const due = items.filter((it) => prog[it.id] && prog[it.id].due <= today).sort((a, b) => (prog[a.id].due < prog[b.id].due ? -1 : prog[a.id].due > prog[b.id].due ? 1 : 0));
  const startedToday = Object.values(prog).filter((p) => p.first === today).length;
  const fresh = items.filter((it) => !prog[it.id]).slice(0, Math.max(0, NEW_PER_DAY - startedToday) + extraNew);
  return [...due, ...fresh];
}
export function stats(book, prog, today, sec = 'all') {
  const items = book.items.filter((it) => sec === 'all' || it.sec === sec);
  const learned = items.filter((it) => prog[it.id] && prog[it.id].box >= LEARNED).length;
  const seen = items.filter((it) => prog[it.id]).length;
  const due = items.filter((it) => prog[it.id] && prog[it.id].due <= today).length;
  const next = items.map((it) => prog[it.id] && prog[it.id].due).filter((d) => d && d > today).sort()[0] || null;
  return { total: items.length, learned, seen, due, unseen: items.length - seen, next };
}
// A hint: the reference, then the first few words.
export const firstWords = (s, n = 4) => { const w = String(s).split(/\s+/).filter(Boolean); return w.slice(0, n).join(' ') + (w.length > n ? ' …' : ''); };

// ---- Sync: the booklet whole, progress per item (most recent practice wins) ----
export function mergeMukh3(base, local, remote) {
  if (!remote) return local;
  const B = base || { book: null, prog: {} };
  const book = local.book && remote.book ? (pick3(B.book, local.book, remote.book) || local.book) : (local.book || remote.book);
  const prog = {};
  for (const id of new Set([...Object.keys(B.prog), ...Object.keys(local.prog), ...Object.keys(remote.prog)])) {
    const l = local.prog[id], r = remote.prog[id], b = B.prog[id];
    if (l && r) prog[id] = (r.last || 0) > (l.last || 0) ? r : l;
    else { const v = pick3(b, l, r); if (v) prog[id] = v; }
  }
  return { v: 1, book, prog };
}

// ---- UI ----
export function createMukhpath(ctx) {
  const { h, toast, showOverlay, closeOverlay, onChange = () => {}, syncOn = () => false } = ctx;
  const root = document.getElementById('mukh');
  const today = () => L.dayKeyOf(Date.now());
  let M = load(), view = 'practice', sec = 'all', open = new Set(), sess = null;
  let lang = (() => { try { return localStorage.getItem(LKEY) || 'tr'; } catch { return 'tr'; } })();
  function load() {
    try { const d = JSON.parse(localStorage.getItem(MKEY)); if (validMukh(d)) return d; if (d) localStorage.setItem(`${MKEY}.bad-${Date.now()}`, JSON.stringify(d)); } catch {}
    return freshMukh();
  }
  const persist = () => { try { localStorage.setItem(MKEY, JSON.stringify(M)); return true; } catch { toast('Couldn’t save just now.'); return false; } };
  const save = () => { if (persist()) onChange(); };
  const secName = (id) => (M.book.sections.find((s) => s.id === id) || {}).name || '';
  const btn = (label, onclick, cls = '') => h('button', { class: cls, onclick }, label);

  // The answer, in the chosen language. Shloks show the verse, then its meaning.
  function answer(it, l = lang) {
    const verse = it.sec === 'sd' ? (l === 'gu' ? it.guVerse : it.trVerse) : null;
    return h('div', { class: 'mans', lang: l === 'gu' ? 'gu' : 'en' },
      verse ? h('p', { class: 'mverse' }, verse) : null,
      h('p', { class: it.sec === 'sd' && verse ? 'mmean' : '' }, it[l]));
  }
  const prompt = (it) => [h('div', { class: 'mtag' }, secName(it.sec), it.n ? ` · ${it.n}` : ''), h('h3', { class: 'mq' }, it.q)];
  const others = (it) => h('details', { class: 'mother' }, h('summary', {}, 'Other languages'), ...LANGS.filter(([l]) => l !== lang).map(([l, name]) => h('div', {}, h('div', { class: 'mtag' }, name), answer(it, l))));

  // ---- Import ----
  function openImport() {
    const fileIn = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'Booklet file' });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files && fileIn.files[0];
      fileIn.value = '';
      if (!f) return;
      let b;
      try { b = JSON.parse(await f.text()); } catch { return toast('That file isn’t a Mukhpath booklet.'); }
      if (!validBook(b)) return toast('That file isn’t a Mukhpath booklet.');
      M.book = b; save(); closeOverlay(); sess = null; render();
      toast(`${b.items.length} items imported.${syncOn() ? ' Your other devices will get it through sync.' : ''}`, '', null, 4000);
    });
    showOverlay(h('div', { class: 'pop sheet center', role: 'dialog', 'aria-label': 'Import booklet' },
      h('h3', {}, M.book ? 'Replace the booklet' : 'Import your booklet'),
      h('p', { class: 'muted' }, 'Pick the mukhpath-booklet.json file. It stays on this device and in your private repo, not in the public app. Your progress is kept.'),
      h('label', { class: 'fl' }, 'Booklet file', fileIn),
      btn('Cancel', closeOverlay)), 'mio', null, true);
  }

  // ---- Practice ----
  function startSession(extraNew = 0) {
    sess = { q: queue(M.book, M.prog, today(), sec, extraNew), i: 0, shown: false, hint: 0, got: 0, again: 0 };
    render();
  }
  function rate(ok) {
    const it = sess.q[sess.i];
    M.prog[it.id] = grade(M.prog[it.id], ok, today());
    save();
    if (ok) sess.got++; else { sess.again++; sess.q.push(it); }
    sess.i++; sess.shown = false; sess.hint = 0;
    render();
  }
  function practice() {
    const st = stats(M.book, M.prog, today(), sec);
    if (!sess) {
      const q = queue(M.book, M.prog, today(), sec);
      const fresh = q.filter((it) => !M.prog[it.id]).length;
      return h('div', { class: 'mcard mstart' },
        h('div', { class: 'mbig' }, q.length ? `${q.length} to practise` : 'All caught up'),
        h('p', { class: 'muted' }, q.length ? `${q.length - fresh} review${q.length - fresh === 1 ? '' : 's'}, ${fresh} new. About ${Math.max(1, Math.round(q.length * 0.75))} minutes.`
          : st.next ? `Next review ${fmtDay(st.next)}.${st.unseen ? ' You can learn more now if you like.' : ''}` : 'Nothing left to learn here.'),
        q.length ? btn('Start', () => startSession(), 'primary mgo') : st.unseen ? btn(`Learn ${Math.min(NEW_PER_DAY, st.unseen)} more`, () => startSession(NEW_PER_DAY), 'primary mgo') : null);
    }
    const it = sess.q[sess.i];
    if (!it) {
      const done = h('div', { class: 'mcard mstart' }, h('div', { class: 'mbig' }, 'Done for now'),
        h('p', { class: 'muted' }, `${sess.got} recalled${sess.again ? `, ${sess.again} to see again` : ''}. ${st.next ? `Next review ${fmtDay(st.next)}.` : ''}`),
        btn('Back', () => { sess = null; render(); }, 'primary mgo'));
      return done;
    }
    const ref = it.ref ? h('p', { class: 'mref' }, it.ref) : null;
    const hintText = it.sec === 'sd' ? (lang === 'gu' ? it.guVerse : it.trVerse) : it[lang];
    const maxHint = it.ref ? 2 : 1; // the reference first, then the opening words
    return h('div', { class: 'mcard', 'data-item': it.id },
      h('div', { class: 'mprog' }, h('i', { style: `width:${(sess.i / sess.q.length) * 100}%` })),
      ...prompt(it),
      sess.shown ? [ref, answer(it), others(it)] : [
        it.ref && sess.hint >= 1 ? ref : null,
        sess.hint >= maxHint ? h('p', { class: 'mhint' }, firstWords(hintText)) : null,
        h('p', { class: 'muted mtry' }, 'Say it out loud, then check.')],
      sess.shown ? h('div', { class: 'row mrate' }, btn('Again', () => rate(false)), btn('Got it', () => rate(true), 'primary'))
        : h('div', { class: 'row mrate' }, sess.hint < maxHint ? btn('Hint', () => { sess.hint++; render(); }) : h('span'),
          btn('Show answer', () => { sess.shown = true; render(); }, 'primary')),
      h('button', { class: 'link mend', onclick: () => { sess = null; render(); } }, 'End session'));
  }
  const fmtDay = (k) => { if (k === L.addDays(today(), 1)) return 'tomorrow'; const [y, m, d] = L.parseKey(k); return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }); };

  // ---- Read ----
  function read() {
    const items = M.book.items.filter((it) => sec === 'all' || it.sec === sec);
    let lastSec = null;
    const out = [];
    for (const it of items) {
      if (sec === 'all' && it.sec !== lastSec) { out.push(h('h4', { class: 'msec' }, secName(it.sec))); lastSec = it.sec; }
      const p = M.prog[it.id], isOpen = open.has(it.id);
      out.push(h('div', { class: 'mrow' + (isOpen ? ' open' : ''), 'data-item': it.id },
        h('button', { class: 'mrowh', 'aria-expanded': isOpen ? 'true' : 'false', onclick: () => { isOpen ? open.delete(it.id) : open.add(it.id); render(); } },
          h('span', { class: 'mnum' }, String(it.n).padStart(2, '0')), h('span', { class: 'mrq' }, it.q),
          h('span', { class: 'mdots', title: p ? `Box ${p.box}` : 'Not practised yet', 'aria-label': p && p.box >= LEARNED ? 'Learned' : p ? 'Learning' : 'New' },
            ...[1, 2, 3].map((k) => h('i', { class: p && p.box >= k ? 'on' : '' })))),
        isOpen ? h('div', { class: 'mbody' }, it.ref ? h('p', { class: 'mref' }, it.ref) : null, answer(it), others(it)) : null));
    }
    return h('div', { class: 'mlist' }, ...out);
  }

  function render() {
    if (!M.book) {
      root.replaceChildren(h('div', { class: 'mwrap' }, h('h2', {}, 'Mukhpath'),
        h('div', { class: 'mcard mstart' }, h('div', { class: 'mbig' }, 'Bring in your booklet'),
          h('p', { class: 'muted' }, 'Import it once on any device. With sync on, your other devices get it automatically.'),
          btn('Import booklet', openImport, 'primary mgo'))));
      return;
    }
    const st = stats(M.book, M.prog, today(), 'all');
    const segOf = (opts, cur, set, cls) => h('div', { class: 'seg ' + cls }, opts.map(([v, label]) => h('button', { class: cur === v ? 'sel' : '', 'data-v': v, onclick: () => set(v) }, label)));
    root.replaceChildren(h('div', { class: 'mwrap' },
      h('div', { class: 'mkhead' }, h('h2', {}, 'Mukhpath'), h('span', { class: 'muted' }, `${st.learned} of ${st.total} learned${st.due ? ` · ${st.due} due` : ''}`)),
      h('div', { class: 'mbar' },
        segOf([['practice', 'Practice'], ['read', 'Read']], view, (v) => { view = v; render(); }, 'mview'),
        segOf(LANGS, lang, (v) => { lang = v; try { localStorage.setItem(LKEY, v); } catch {} render(); }, 'mlang')),
      h('div', { class: 'chips msecs' }, [['all', 'All'], ...M.book.sections.map((s) => [s.id, s.name])].map(([id, name]) =>
        h('button', { class: 'chip' + (sec === id ? ' sel' : ''), 'data-sec': id, onclick: () => { sec = id; sess = null; render(); } }, name))),
      view === 'practice' ? practice() : read(),
      h('p', { class: 'gsub gcenter' }, h('button', { class: 'link', onclick: openImport }, 'Replace booklet'), syncOn() ? ' · Syncs through your private repo.' : ' · On this device only until you turn on sync.')));
  }

  const busy = () => !!sess && !!sess.q[sess.i];
  return { render, busy, get data() { return M; }, replace(next) { M = next; persist(); if (sess) sess = null; } };
}
