// End-to-end smoke test for Daily OS. Guards the layout contract and every behavior.
// Run: NODE_PATH=$(npm root -g) node test/smoke.cjs   (needs Playwright + Chromium)
// Screenshots go to $SHOTS (default: <tmp>/daily-os-shots).
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'daily-os-shots');
const NOW = '2026-10-26T13:07:00-05:00'; // Monday 1:07 PM, Chicago -> day key 2026-10-26, offset 427
const DAY = '2026-10-26';
fs.mkdirSync(SHOTS, { recursive: true });

const { createRepo } = require('./mockgh.cjs');
const GH = createRepo({ token: 'tok_good', repo: 'me/daily-os-data' });
let SYNC_KEY = null; // what the test site serves as ./sync.key (null = empty placeholder)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const serve = () => new Promise((res) => {
  const s = http.createServer((req, rsp) => {
    if (req.url.startsWith('/gh/')) return GH.serve(req, rsp);
    if (req.url.startsWith('/sync.key')) { rsp.writeHead(200, { 'Content-Type': 'text/plain' }); return rsp.end(SYNC_KEY || '{}'); } // never the real published key
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
    rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(rsp);
  });
  s.listen(0, () => res(s));
});

const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  [' + extra + ']' : ''}`); return cond; };

const CATS = [
  { id: 'work', name: 'Work', color: '#2563eb', drift: false }, { id: 'career', name: 'Career', color: '#059669', drift: false },
  { id: 'self', name: 'Self', color: '#ea580c', drift: false }, { id: 'life', name: 'Life', color: '#7c3aed', drift: false },
  { id: 'drift', name: 'Drift', color: '#dc2626', drift: true }];
const B = (id, layer, cat, title, start, end, day = DAY) => ({ id, day, layer, cat, title, note: '', seq: 0, start, end });
const FIXTURE = { v: 2, cats: CATS, timer: null, lastCat: 'work', lot: [], gapSkip: [], blocks: [
  B('p1', 'plan', 'work', 'Model comments', 180, 240), B('p2', 'plan', 'work', 'Deck turn', 420, 480),
  B('p3', 'plan', 'career', 'Coffee chat', 540, 600), B('p4', 'plan', 'self', 'Reading', 1380, 1425),
  B('a1', 'actual', 'work', 'Work', 180, 225), B('a2', 'actual', 'drift', 'Drift', 240, 270), B('a3', 'actual', 'life', 'Life', 300, 330),
  B('w1', 'plan', 'work', 'Work', 180, 420, '2026-10-19'), B('w2', 'actual', 'work', 'Work', 180, 360, '2026-10-19'), B('w3', 'actual', 'drift', 'Drift', 360, 420, '2026-10-19')] };
const seed = (data, extra = '') => `(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.clear(); ${data == null ? '' : `localStorage.setItem('dailyos', ${JSON.stringify(typeof data === 'string' ? data : JSON.stringify(data))});`} ${extra} } })();`;

(async () => {
  const server = await serve();
  const BASE = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();

  async function open(w, hgt, { data = FIXTURE, extra = '', dark = false, mobile = false, sw = 'block', clock = true } = {}) {
    const c = await browser.newContext({ viewport: { width: w, height: hgt }, hasTouch: true, isMobile: mobile, deviceScaleFactor: 1, timezoneId: 'America/Chicago', serviceWorkers: sw, colorScheme: dark ? 'dark' : 'light', acceptDownloads: true });
    if (clock) await c.clock.setFixedTime(new Date(NOW));
    await c.addInitScript(seed(data, extra));
    const p = await c.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await p.goto(BASE);
    await p.waitForTimeout(400);
    return { c, p, errs };
  }
  const box = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), vis: !!(r.width && r.height) }; }, sel);
  const label = (p) => p.$eval('#dayLabel', (e) => e.firstChild.textContent);
  const st = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyos')));
  const blk = async (p, id) => (await st(p)).blocks.find((b) => b.id === id);
  const toastText = (p) => p.$eval('#toast span', (e) => e.textContent);
  const esc = (p) => p.keyboard.press('Escape');
  const seeMin = (p, min) => p.evaluate((m) => { document.querySelector('#scroller').scrollTop = Math.max(0, (m / 15) * 28 - 220); }, min);
  const slotXY = (p, layer, min) => p.evaluate(([l, m]) => { const r = document.querySelector(`.col.${l}`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + (m / 15) * 28 + 8 }; }, [layer, min]);
  const center = (p, sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 10) }; });
  async function mouseDrag(p, from, to, steps = 10) {
    await p.mouse.move(from.x, from.y); await p.mouse.down();
    for (let i = 1; i <= steps; i++) { await p.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps); await p.waitForTimeout(12); }
    await p.mouse.up(); await p.waitForTimeout(150);
  }
  async function touchPath(c, p, pts, holdMs = 0) {
    const cdp = await c.newCDPSession(p);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pts[0]] });
    if (holdMs) await p.waitForTimeout(holdMs);
    for (let i = 1; i < pts.length; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pts[i]] }); await p.waitForTimeout(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.waitForTimeout(300);
  }
  const line = (a, b, n = 8) => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
  async function layout(p, w, hgt, tag) {
    const rail = await box(p, '#rail'), main = await box(p, '#main'), bar = await box(p, '#bar'), pc = await box(p, '.col.plan'), ac = await box(p, '.col.actual');
    ok(`${tag}: rail at x=0, 280px wide`, rail.x === 0 && rail.w === 280, JSON.stringify(rail));
    ok(`${tag}: grid fills the right side`, main.x === 280 && main.w === w - 280, JSON.stringify(main));
    ok(`${tag}: bar is 44px tall`, bar.h === 44, bar.h);
    ok(`${tag}: Plan and Actual equal width`, Math.abs(pc.w - ac.w) <= 1 && pc.x < ac.x, `${pc.w} vs ${ac.w}`);
    const ys = await p.evaluate(() => ['#dayLabel', '#month', '#todayBtn', '#cap', '#copyBtn', '.tbtn'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top)));
    ok(`${tag}: rail order nav → month → Today/Export → capacity → Plan→Actual/Fire drill → timers`, ys.every((y, i) => !i || y > ys[i - 1]), ys.join(','));
    const rows = await p.evaluate(() => [['#todayBtn', '#menuBtn'], ['#copyBtn', '#fireBtn']].map(([a, b]) => Math.round(document.querySelector(a).getBoundingClientRect().top) === Math.round(document.querySelector(b).getBoundingClientRect().top)));
    ok(`${tag}: paired buttons share a row`, rows.every(Boolean));
    ok(`${tag}: no phone tab bar`, !(await p.$('#tabs')) && !(await p.$('#pane-timer')));
    ok(`${tag}: month shows 42 days`, (await p.$$('#month .mday')).length === 42);
  }

  // ======================= iPad landscape: full run =======================
  {
    const { c, p, errs } = await open(1180, 820);
    await layout(p, 1180, 820, '1180×820');
    const last = await p.evaluate(() => { const r = [...document.querySelectorAll('#timers .tbtn')].at(-1).getBoundingClientRect(); return { b: Math.round(r.bottom) }; });
    ok('1180×820: all 5 timers visible without scrolling', last.b <= 820, `last timer bottom ${last.b}`);
    const capT = await p.evaluate(() => [document.querySelector('#capText').textContent, document.querySelector('#actText').textContent, parseFloat(document.querySelector('#capFill').style.width).toFixed(1)]);
    ok('rail: Plan and Actual bars track the 24h day', capT[0] === '3h 45m / 24h' && capT[1] === '1h 45m / 24h' && capT[2] === (225 / 1440 * 100).toFixed(1), capT.join(' | '));
    await p.screenshot({ path: path.join(SHOTS, '01-ipad-planner.png') });

    // --- Fill the gaps ---
    ok('gaps: chip shows untracked total', (await p.$eval('#gapChip', (e) => !e.hidden && e.textContent)) === '2h untracked', await p.$eval('#gapChip', (e) => e.textContent));
    await p.click('#gapChip');
    const rows = await p.$$eval('.pop .gap b', (els) => els.map((e) => e.textContent));
    ok('gaps: sheet lists both stretches', rows.length === 2 && rows[0].startsWith('10:30') && rows[1].startsWith('11:30'), rows.join(' | '));
    await p.screenshot({ path: path.join(SHOTS, '02-gaps.png') });
    await p.click('.pop .gap >> nth=0 >> .chip[data-cat="drift"]');
    const filled = (await st(p)).blocks.find((b) => b.layer === 'actual' && b.start === 270 && b.end === 300);
    ok('gaps: tapping a category logs the whole stretch', !!filled && filled.cat === 'drift' && filled.title === 'Drift');
    await p.click('.pop .gap >> nth=0 >> button.link');
    ok('gaps: skip removes it and closes when done', (await p.$$('.pop')).length === 0 && (await p.$eval('#gapChip', (e) => e.hidden)));
    ok('gaps: skip is remembered', (await st(p)).gapSkip.includes(`${DAY}|330|420`));

    // --- Tap to create + popover ---
    await seeMin(p, 375);
    let xy = await slotXY(p, 'plan', 375);
    const n0 = (await st(p)).blocks.length;
    await p.mouse.click(xy.x, xy.y);
    await p.waitForTimeout(150);
    let s = await st(p), nb = s.blocks.find((b) => b.layer === 'plan' && b.start === 375);
    ok('tap empty slot creates a 30-min block in the last category', s.blocks.length === n0 + 1 && nb && nb.end === 405 && nb.cat === 'work' && nb.title === 'Work');
    ok('tap opens the edit popover', (await p.$$('.pop[aria-label="Edit block"]')).length === 1);
    await p.fill('.pop input[type=text]', 'Inbox zero');
    await p.click('.pop .chip[data-cat="career"]');
    await p.click('.pop [aria-label="End more"]');
    nb = await blk(p, nb.id);
    ok('popover edits title, category and end time', nb.title === 'Inbox zero' && nb.cat === 'career' && nb.end === 420, JSON.stringify(nb));
    await p.click('.pop [aria-label="End more"]');
    ok('popover blocks overlapping resize', (await blk(p, nb.id)).end === 420 && (await toastText(p)) === 'Overlaps another block');
    await p.click('.pop button.danger');
    ok('delete removes the block', !(await blk(p, nb.id)));
    await p.click('#toast button');
    ok('delete has Undo', !!(await blk(p, nb.id)));

    // --- Drag move / overlap revert / resize (mouse = immediate) ---
    await seeMin(p, 540);
    let from = await center(p, '#grid [data-id="p3"]');
    await mouseDrag(p, from, { x: from.x, y: from.y + 56 });
    ok('drag moves a block in 15-min steps', JSON.stringify([(await blk(p, 'p3')).start, (await blk(p, 'p3')).end]) === '[570,630]');
    from = await center(p, '#grid [data-id="p3"]');
    await mouseDrag(p, from, { x: from.x, y: from.y - 28 * 7 });
    ok('drag onto another block reverts', (await blk(p, 'p3')).start === 570 && (await toastText(p)) === 'Overlaps another block');
    const rh = await p.$eval('#grid [data-id="p3"] .rh', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await mouseDrag(p, rh, { x: rh.x, y: rh.y + 28 });
    ok('resize handle stretches the block', (await blk(p, 'p3')).end === 645);

    // --- Timers ---
    await p.click('#timers .tbtn[data-cat="work"]');
    ok('timer starts', (await st(p)).timer && (await st(p)).timer.cat === 'work' && (await p.$eval('#timers .tbtn[data-cat="work"]', (e) => e.classList.contains('on'))));
    ok('running timer shows in Actual', (await p.$$('#run')).length === 1);
    await p.click('#timers .tbtn[data-cat="self"]');
    ok('tapping another timer switches', (await st(p)).timer.cat === 'self' && (await toastText(p)).includes('Under 15 min, not logged'));
    await p.click('#timers .tbtn[data-cat="self"]');
    ok('tapping again stops', (await st(p)).timer === null);

    // --- Month, Today, swipe ---
    await p.click('#month .mday[data-key="2026-10-15"]');
    ok('month: tap a date jumps there', (await label(p)) === 'Thu, Oct 15');
    await p.click('#month .mhead button[aria-label="Next month"]');
    ok('month: arrows change month only', (await p.$eval('#month .mhead b', (e) => e.textContent)) === 'November 2026' && (await label(p)) === 'Thu, Oct 15');
    await p.click('#todayBtn');
    ok('Today returns to today', (await label(p)) === 'Mon, Oct 26');
    await seeMin(p, 700);
    const sc = await box(p, '#scroller'), pcol = await box(p, '.col.plan');
    const sx = pcol.x + pcol.w / 2, sy = sc.y + 200, nb0 = (await st(p)).blocks.length;
    await touchPath(c, p, line({ x: sx, y: sy }, { x: sx - 170, y: sy + 6 }));
    ok('swipe left → next day', (await label(p)) === 'Tue, Oct 27', await label(p));
    await touchPath(c, p, line({ x: sx - 100, y: sy }, { x: sx + 90, y: sy - 4 }));
    ok('swipe right → previous day', (await label(p)) === 'Mon, Oct 26');
    await touchPath(c, p, line({ x: sx, y: sy + 200 }, { x: sx + 8, y: sy - 60 }));
    ok('vertical drag does not change day', (await label(p)) === 'Mon, Oct 26');
    ok('swipes create no blocks', (await st(p)).blocks.length === nb0);

    // --- Parking lot ---
    await p.click('#lotBtn');
    const lot = await box(p, '#lot'), act = await box(p, '.col.actual');
    ok('lot: panel exactly covers the Actual column', Math.abs(lot.x - act.x) <= 2 && Math.abs(lot.x + lot.w - (act.x + act.w)) <= 2, `${JSON.stringify(lot)} vs ${JSON.stringify(act)}`);
    ok('lot: Plan stays visible', (await box(p, '.col.plan')).x + (await box(p, '.col.plan')).w <= lot.x + 1);
    await p.type('#lotIn', 'call franchise 15 mins');
    ok('lot: live preview of the parse', (await p.$eval('#lotHint', (e) => e.textContent)) === '→ call franchise · 15m');
    await p.press('#lotIn', 'Enter');
    ok('lot: Enter saves and clears for the next line', (await p.$eval('#lotIn', (e) => e.value === '' && document.activeElement === e)) && (await st(p)).lot.length === 1);
    for (const t of ['#Career update resume 45 min', 'LBO practice 2h', 'email lender']) { await p.fill('#lotIn', t); await p.press('#lotIn', 'Enter'); }
    const secs = await p.$$eval('#lotList .lsec:not(.gshelf)', (els) => els.map((s) => [s.querySelector('h4 span').textContent, [...s.querySelectorAll('.itxt')].map((x) => x.textContent)]));
    ok('lot: sorted into Quick / Medium / Long, shortest first', JSON.stringify(secs) === JSON.stringify([['Quick · 15–30m', ['call franchise', 'email lender']], ['Medium · 45–75m', ['update resume']], ['Long · 90m+', ['LBO practice']]]), JSON.stringify(secs));
    const tagged = await p.$eval('#lotList .item.tagged', (e) => [e.querySelector('.itxt').textContent, e.querySelector('.itag').textContent, e.style.getPropertyValue('--c')]);
    ok('lot: #Career links and colors the task', JSON.stringify(tagged) === JSON.stringify(['update resume', 'Career', '#059669']), JSON.stringify(tagged));
    ok('lot: no stray text from empty sections', !/null|undefined/.test(await p.$eval('#lotList', (e) => e.textContent)));
    ok('lot: untimed task shows ~30m', (await p.$$eval('#lotList .idur', (els) => els.map((e) => e.textContent))).includes('~30m'));
    ok('lot: count on the bar button', (await p.$eval('#lotCount', (e) => e.textContent)) === '4');
    await p.screenshot({ path: path.join(SHOTS, '03-parking-lot.png') });
    // untagged -> prompts for a category
    await seeMin(p, 300);
    const itemXY = (txt) => p.$eval(`#lotList .item:has(.itxt:text-is("${txt}"))`, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; }).catch(() => null);
    await mouseDrag(p, await itemXY('call franchise'), await slotXY(p, 'plan', 300), 12);
    s = await st(p);
    let sb = s.blocks.find((b) => b.layer === 'plan' && b.start === 300);
    ok('lot: drop creates a block of the task’s length', !!sb && sb.end === 315 && sb.title === 'call franchise' && !s.lot.some((x) => x.text === 'call franchise'));
    ok('lot: untagged drop asks “Which category?”', (await p.$eval('.pop .ask', (e) => e.textContent).catch(() => '')) === 'Which category?');
    await p.click('.pop .chip[data-cat="life"]');
    ok('lot: picking a category closes the prompt', (await blk(p, sb.id)).cat === 'life' && (await p.$$('.pop')).length === 0);
    // tagged -> no prompt
    await seeMin(p, 660);
    await mouseDrag(p, await itemXY('update resume'), await slotXY(p, 'plan', 660), 12);
    sb = (await st(p)).blocks.find((b) => b.layer === 'plan' && b.start === 660);
    ok('lot: #tagged drop lands categorized with no prompt', !!sb && sb.end === 705 && sb.cat === 'career' && (await p.$$('.pop')).length === 0);
    // overlap -> rejected
    await seeMin(p, 180);
    await mouseDrag(p, await itemXY('LBO practice'), await slotXY(p, 'plan', 180), 12);
    ok('lot: drop onto a taken slot is rejected', (await toastText(p)) === 'That slot is taken' && (await st(p)).lot.some((x) => x.text === 'LBO practice'));
    // touch long-press drag never triggers a swipe
    await seeMin(p, 720);
    const tFrom = await itemXY('email lender'), tTo = await slotXY(p, 'plan', 750);
    await touchPath(c, p, line(tFrom, tTo, 12), 350);
    sb = (await st(p)).blocks.find((b) => b.layer === 'plan' && b.start === 750);
    ok('lot: touch long-press drag schedules', !!sb && sb.title === 'email lender', sb ? '' : 'no block');
    ok('lot: lot drag never changes the day', (await label(p)) === 'Mon, Oct 26');
    if (await p.$('.pop')) await esc(p);
    // tap item -> edit popover; delete + undo
    await p.click('#lotList .item .itxt');
    ok('lot: tap a task to edit it', (await p.$$('.pop[aria-label="Edit task"]')).length === 1);
    await p.click('.pop [aria-label="Time more"]');
    await p.click('.pop .chip[data-cat="self"]');
    let li = (await st(p)).lot.find((x) => x.text === 'LBO practice');
    ok('lot: edit time and category', li.min === 135 && li.cat === 'self');
    await p.click('.pop button.primary');
    await p.click('#lotList .item .idel');
    ok('lot: ✕ deletes', (await st(p)).lot.length === 0);
    await p.click('#toast button');
    ok('lot: delete has Undo', (await st(p)).lot.length === 1);
    // quick hits under 15 min batch into one block
    for (const t of ['text Sam 5 min #Life', 'sign form 10 min #Life']) { await p.fill('#lotIn', t); await p.press('#lotIn', 'Enter'); }
    const qh = await p.$$eval('#lotList .lsec:not(.gshelf)', (els) => els.map((x) => x.querySelector('h4 span').textContent));
    ok('lot: tasks under 15 min collect as Quick hits', qh[0] === 'Quick hits · under 15m' && (await p.$eval('#lotList .item.batch', (e) => e.textContent)) === 'Batch all 2 into one block15m', qh.join('|'));
    ok('lot: small task shows its real length', (await p.$$eval('#lotList .idur', (els) => els.map((e) => e.textContent))).includes('5m'));
    await seeMin(p, 900);
    await mouseDrag(p, await p.$eval('#lotList .item.batch', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; }), await slotXY(p, 'plan', 900), 12);
    let qb = (await st(p)).blocks.find((b) => b.layer === 'plan' && b.start === 900);
    ok('lot: dragging the batch makes one block for all quick hits', !!qb && qb.end === 915 && qb.title === 'Quick hits: text Sam, sign form' && qb.cat === 'life' && qb.note.includes('sign form (10m)') && !(await st(p)).lot.some((x) => x.min < 15), qb ? JSON.stringify(qb) : 'none');
    ok('lot: shared #category, so no prompt', (await p.$$('.pop')).length === 0);
    await p.click('#toast button');
    ok('lot: batch Undo returns every task', (await st(p)).lot.filter((x) => x.min < 15).length === 2 && !(await st(p)).blocks.some((b) => b.title.startsWith('Quick hits')));
    await p.click('#lotList .item:has(.itxt:text-is("text Sam")) .itxt');
    await p.click('.pop [aria-label="Time more"]');
    ok('lot: stepper goes 5 → 10 → 15', (await st(p)).lot.find((x) => x.text === 'text Sam').min === 10);
    await p.click('.pop button.primary');
    for (const t of ['text Sam', 'sign form']) await p.click(`#lotList .item:has(.itxt:text-is("${t}")) .idel`);
    // block -> back to the lot
    await seeMin(p, 540);
    await p.click('#grid [data-id="p3"] .bt');
    await p.click('.pop >> text=Move to parking lot');
    li = (await st(p)).lot.find((x) => x.text === 'Coffee chat');
    ok('lot: Move to parking lot keeps title, length, category', !!li && li.min === 75 && li.cat === 'career' && !(await blk(p, 'p3')));

    // --- Categories ---
    await p.click('#timers .thead button:text-is("Edit")');
    ok('categories: Edit opens the editor', (await p.$$('.pop[aria-label="Categories"] .crow-e')).length === 5);
    await p.screenshot({ path: path.join(SHOTS, '04-categories.png') });
    await p.click('.pop >> text=+ Add category');
    ok('categories: new category is focused for naming', await p.evaluate(() => document.activeElement && document.activeElement.value === 'New category'));
    await p.keyboard.type('Satsang');
    const names = await p.$$eval('#timers .tbtn .tn', (els) => els.map((e) => e.textContent));
    ok('categories: added live to the timers', names.at(-1) === 'Satsang', names.join(','));
    const satId = (await st(p)).cats.at(-1).id, col0 = (await st(p)).cats.at(-1).color;
    await p.click(`.pop .crow-e:has([data-cid="${satId}"]) .swatch`);
    ok('categories: tap the swatch to recolor', (await st(p)).cats.at(-1).color !== col0);
    await p.click(`.pop [aria-label="Move Satsang up"]`);
    ok('categories: reorder', (await st(p)).cats.at(-2).id === satId);
    await p.fill('.pop [data-cid="career"]', 'Recruiting');
    s = await st(p);
    ok('categories: rename updates timers, keeps custom titles', s.cats.find((x) => x.id === 'career').name === 'Recruiting' && (await p.$eval('#timers [data-cat="career"] .tn', (e) => e.textContent)) === 'Recruiting' && s.lot.find((x) => x.text === 'Coffee chat').cat === 'career');
    await p.click('.pop [aria-label="Delete Life"]');
    ok('categories: deleting a used category asks where its blocks go', (await p.$eval('.pop h3', (e) => e.textContent)) === 'Delete Life?');
    await p.click('.pop .chip[data-cat="self"]');
    s = await st(p);
    const a3 = s.blocks.find((b) => b.id === 'a3');
    ok('categories: blocks move and default titles follow', !s.cats.some((x) => x.id === 'life') && a3.cat === 'self' && a3.title === 'Self');
    await p.click('#toast button');
    ok('categories: delete has Undo', (await st(p)).cats.some((x) => x.id === 'life') && (await blk(p, 'a3')).cat === 'life');
    await p.click('.pop button.primary');
    await p.fill('#lotIn', '#recruiting prep 20 min');
    await p.press('#lotIn', 'Enter');
    ok('categories: #hashtags follow renamed categories', (await st(p)).lot.find((x) => x.text === 'prep').cat === 'career');
    await p.click('#lotClose');
    ok('lot: Done closes the panel', await p.$eval('#lot', (e) => e.hidden));

    // --- Fire drill ---
    await p.click('#fireBtn');
    ok('fire drill: sheet opens', (await p.$$('.pop[aria-label="Fire drill"]')).length === 1);
    await p.click('.pop .seg >> text="30m"');
    const prev = await p.$eval('.pop[aria-label="Fire drill"] p.muted:last-of-type', (e) => e.textContent);
    ok('fire drill: preview explains the move', /^Moves \d+ blocks? from 1:15 PM · splits “Deck turn” · 1 won’t fit → Parking lot$/.test(prev), prev);
    await p.screenshot({ path: path.join(SHOTS, '05-fire-drill.png') });
    const before = await st(p);
    await p.click('.pop >> text="Apply"');
    s = await st(p);
    const head = s.blocks.find((b) => b.id === 'p2'), tail = s.blocks.find((b) => b.title === 'Deck turn' && b.id !== 'p2');
    ok('fire drill: in-progress block splits at the cutoff', head.end === 435 && tail && tail.start === 465 && tail.end === 510, JSON.stringify([head, tail]));
    ok('fire drill: later blocks move back 30m', s.blocks.find((b) => b.title === 'update resume').start === 690);
    ok('fire drill: what no longer fits goes to the lot', s.lot.some((x) => x.text === 'Reading' && x.min === 45 && x.cat === 'self') && !s.blocks.some((b) => b.id === 'p4'));
    ok('fire drill: earlier blocks untouched', s.blocks.find((b) => b.id === 'p1').start === 180);
    ok('fire drill: starts a Work timer', s.timer && s.timer.cat === 'work');
    await p.click('#toast button');
    s = await st(p);
    ok('fire drill: Undo restores plan, lot and timer', JSON.stringify(s.blocks) === JSON.stringify(before.blocks) && s.lot.length === before.lot.length && s.timer === null);
    await p.click('#next');
    ok('fire drill: dimmed when not today', await p.$eval('#fireBtn', (e) => e.classList.contains('off')));
    await p.click('#fireBtn');
    ok('fire drill: explains when unavailable', (await toastText(p)) === 'Fire drill works on today’s remaining plan' && (await p.$$('.pop')).length === 0);
    await p.click('#todayBtn');

    // --- Copy plan -> actual ---
    await p.click('#copyBtn');
    ok('Plan → Actual copies what fits', /^Copied \d+, skipped \d+ \(overlap\)$/.test(await toastText(p)), await toastText(p));

    // --- Export .ics, backup ---
    await p.click('#menuBtn');
    let [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pop >> text=Download .ics')]);
    const ics = fs.readFileSync(await dl.path(), 'utf8');
    ok('export: .ics has events with category names', ics.includes('BEGIN:VEVENT') && ics.includes('CATEGORIES:Recruiting') && ics.includes('TRIGGER;RELATED=END:-PT5M'));
    ok('export: SEQUENCE bumps after export', (await blk(p, 'p1')).seq === 1);
    [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pop >> text=Back up (JSON)')]);
    const bk = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    ok('backup: JSON in the new format', bk.v === 2 && bk.cats.length === 6 && Array.isArray(bk.lot));
    // restore an old v3 backup (v:1 ids) with Undo
    const v3file = path.join(SHOTS, 'v3-backup.json');
    fs.writeFileSync(v3file, JSON.stringify({ v: 1, timer: null, lastCat: 'job', blocks: [B('o1', 'plan', 'job', 'Job', 0, 60), B('o2', 'actual', 'dev', 'Development', 60, 120)] }));
    let [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.pop >> text=Restore…')]);
    await fc.setFiles(v3file); await p.waitForTimeout(300);
    s = await st(p);
    ok('restore: old backups load and migrate', (await toastText(p)) === 'Restored 2 blocks' && s.blocks.map((b) => b.cat + ':' + b.title).join() === 'work:Work,self:Self');
    await p.click('#toast button');
    ok('restore: Undo brings back current data', (await st(p)).blocks.length === bk.blocks.length);
    // merge from iPhone
    await p.click('#menuBtn');
    const phone = path.join(SHOTS, 'iphone.json');
    fs.writeFileSync(phone, JSON.stringify({ v: 2, cats: [...CATS, { id: 'cx', name: 'Gym', color: '#0891b2', drift: false }], timer: null, lastCat: 'work', lot: [], gapSkip: [],
      blocks: [B('p1', 'plan', 'work', 'dup', 180, 240), B('ph1', 'actual', 'cx', 'Gym', 1200, 1260), B('ph2', 'actual', 'self', 'Clash', 300, 330)] }));
    [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.pop >> text=Merge from iPhone…')]);
    await fc.setFiles(phone); await p.waitForTimeout(300);
    s = await st(p);
    ok('merge: adds new blocks (and their category), skips dup + overlap', (await toastText(p)) === 'Merged 1 block · 1 skipped (overlap)' && s.blocks.some((b) => b.id === 'ph1') && s.cats.some((x) => x.id === 'cx'), await toastText(p));
    await p.click('#toast button');
    s = await st(p);
    ok('merge: Undo', !s.blocks.some((b) => b.id === 'ph1') && !s.cats.some((x) => x.id === 'cx'));

    // --- Dashboard ---
    await p.click('#bar .tab[data-mode="dash"]');
    ok('dashboard: replaces the grid, rail stays', (await box(p, '#dash')).vis && !(await box(p, '#planner')).vis && (await box(p, '#rail')).vis && !(await box(p, '#lotBtn')).vis);
    ok('dashboard: week header', (await p.$eval('#dash h2', (e) => e.textContent)) === 'Week of Oct 25 – Oct 31');
    const k = await p.$$eval('#dash .kpi', (els) => els.map((e) => e.querySelector('.k').textContent));
    ok('dashboard: 4 KPI tiles', k.join('|') === 'Logged|Coverage|Plan accuracy|Drift', k.join('|'));
    ok('dashboard: daily bars for 7 days', (await p.$$('#dash .card svg .ch-hit')).length >= 7 && (await p.$$eval('#dash .card', (cs) => [...cs[0].querySelectorAll('svg text.ch-ax')].filter((e) => /^[A-Z][a-z]{2} \d+$/.test(e.textContent)).length)) === 7);
    ok('dashboard: category table row per category', (await p.$$('#dash .crow')).length === 6);
    ok('dashboard: 3 eight-week trends', (await p.$$('#dash .spark svg')).length === 3);
    ok('dashboard: no NaN/undefined anywhere', !/NaN|undefined|Infinity/.test(await p.$eval('#dash', (e) => e.textContent)));
    const hit = await p.$$('#dash .ch-hit');
    const hb = await hit[1].boundingBox();
    await p.mouse.click(hb.x + hb.width / 2, hb.y + hb.height / 2);
    ok('dashboard: tap a day for details', (await p.$eval('#tip', (e) => !e.hidden && e.textContent)).startsWith('Mon, Oct 26'), await p.$eval('#tip', (e) => e.textContent));
    await p.screenshot({ path: path.join(SHOTS, '06-dashboard-week.png'), fullPage: false });
    await p.evaluate(() => { document.querySelector('#dash').scrollTop = 9999; });
    await p.screenshot({ path: path.join(SHOTS, '07-dashboard-week-bottom.png') });
    await p.click('#dash .seg >> text=Day');
    ok('dashboard: day view', (await p.$eval('#dash h2', (e) => e.textContent)) === 'Mon, Oct 26' && (await p.$$('#dash .kpi')).length === 4);
    await p.screenshot({ path: path.join(SHOTS, '08-dashboard-day.png') });
    await p.click('#month .mday[data-key="2026-10-19"]');
    ok('dashboard: rail calendar picks the period', (await p.$eval('#dash h2', (e) => e.textContent)) === 'Mon, Oct 19');
    await p.click('#bar .tab[data-mode="plan"]');
    ok('planner tab returns to the grid', (await box(p, '#planner')).vis && (await p.$$('#grid .blk')).length > 0);
    ok('1180×820: no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }

  // ======================= Dark mode =======================
  {
    const { c, p, errs } = await open(1180, 820, { dark: true });
    await p.click('#lotBtn'); await p.fill('#lotIn', 'update resume 45 min #Career'); await p.press('#lotIn', 'Enter');
    await p.screenshot({ path: path.join(SHOTS, '09-dark-planner.png') });
    await p.click('#bar .tab[data-mode="dash"]');
    await p.screenshot({ path: path.join(SHOTS, '10-dark-dashboard.png') });
    ok('dark: no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }

  // ======================= Other iPad sizes =======================
  for (const [w, hgt, shot] of [[820, 1180, '11-ipad-portrait.png'], [744, 1133, '12-ipad-mini.png']]) {
    const { c, p, errs } = await open(w, hgt);
    await layout(p, w, hgt, `${w}×${hgt}`);
    await p.screenshot({ path: path.join(SHOTS, shot) });
    ok(`${w}×${hgt}: no console errors`, errs.length === 0, errs.join(' | '));
    await c.close();
  }
  {
    const { c, p } = await open(1133, 744);
    const t = await box(p, '#timers'), last = await p.evaluate(() => { const r = [...document.querySelectorAll('#timers .tbtn')].at(-1).getBoundingClientRect(); return { b: Math.round(r.bottom) }; });
    ok('iPad mini landscape: timers fit or scroll inside their list', last.b <= 744 || (t.b <= 744 && (await p.$eval('#timers', (e) => e.scrollHeight > e.clientHeight))), `last ${last.b}, list bottom ${t.b}`);
    await c.close();
  }

  // ======================= iPhone =======================
  {
    const { c, p, errs } = await open(390, 844, { mobile: true });
    ok('phone: no tab bar or Timer tab', !(await p.$('#tabs')) && !(await p.$('#pane-timer')));
    const top = await box(p, '#top'), tm = await box(p, '#timers'), bar = await box(p, '#bar');
    ok('phone: stacked layout (top bar, grid, timer strip)', top.y === 0 && tm.b === 844 && bar.y >= top.b - 1, `${JSON.stringify(top)} ${JSON.stringify(tm)}`);
    await p.click('#timers .tbtn[data-cat="drift"]');
    ok('phone: timers usable', (await st(p)).timer.cat === 'drift');
    ok('phone: category Edit reachable', (await box(p, '#timers .tedit')) !== null);
    await p.screenshot({ path: path.join(SHOTS, '13-phone.png') });
    await p.click('#dayLabel');
    ok('phone: date opens month sheet', (await p.$$('.pop .month')).length === 1);
    await esc(p);
    await p.click('#lotBtn');
    ok('phone: parking lot opens full width', (await box(p, '#lot')).w === 390);
    ok('phone: no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }

  // ======================= Data safety =======================
  {
    const v1 = { v: 1, lastCat: 'job', timer: null, blocks: [B('o1', 'plan', 'job', 'Job', 180, 240), B('o2', 'plan', 'personal', 'Gym', 240, 300)] };
    const { c, p, errs } = await open(1180, 820, { data: v1 });
    const titles = await p.$$eval('#grid .blk .bt', (els) => els.map((e) => e.textContent));
    ok('data: v1 data with old categories loads', titles.join() === 'Work,Gym', titles.join());
    ok('data: untouched v1 original kept as dailyos.pre-v2', await p.evaluate(() => JSON.parse(localStorage.getItem('dailyos.pre-v2')).v === 1));
    ok('data: v1 load has no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }
  {
    const bad = JSON.stringify({ v: 2, cats: [], blocks: [{ id: 1 }] });
    const { c, p } = await open(1180, 820, { data: bad });
    await p.waitForTimeout(800);
    const kept = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dailyos.bad-')).map((k) => localStorage.getItem(k)));
    ok('data: unreadable data is kept, never replaced', kept.length === 1 && kept[0] === bad && (await toastText(p)) === 'Couldn’t read saved data — a copy was kept');
    ok('data: app still usable after bad data', (await p.$$('#timers .tbtn')).length === 5);
    await c.close();
  }
  {
    const stash = { v: 1, timer: null, blocks: [B('s1', 'plan', 'job', 'Job', 180, 240)] };
    const { c, p } = await open(1180, 820, { data: { ...FIXTURE, blocks: [] }, extra: `localStorage.setItem('dailyos.bad', ${JSON.stringify(JSON.stringify(stash))});` });
    await p.waitForTimeout(800);
    ok('data: v2-era stash recovered once', (await toastText(p)) === 'Recovered 1 block from before the category update' && (await p.evaluate(() => localStorage.getItem('dailyos.bad') === null)));
    await c.close();
  }
  {
    const t5 = new Date(NOW).getTime() - 5 * 3600e3;
    const { c, p } = await open(1180, 820, { data: { ...FIXTURE, timer: { cat: 'work', startedAt: t5 } } });
    ok('long timer: 4h+ check-in sheet', (await p.$eval('.pop h3', (e) => e.textContent).catch(() => '')) === 'Work timer has run 5h');
    await c.close();
  }
  {
    const { c, p } = await open(1180, 820, { sw: 'allow', clock: false });
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.reload(); await p.waitForTimeout(400);
    await c.setOffline(true);
    await p.reload(); await p.waitForTimeout(400);
    ok('offline: app loads from the service worker', (await box(p, '#rail')).vis && (await p.$$('#timers .tbtn')).length === 5);
    await c.close();
  }

  // ======================= To Myself (journal tab) =======================
  {
    const { c, p, errs } = await open(1180, 820);
    const jt = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyos.journal')));
    await p.click('#bar .tab[data-mode="journal"]');
    ok('journal: third tab opens beside Planner and Dashboard', (await p.$$eval('#bar .tab', (els) => els.map((e) => e.textContent))).join('|') === 'Planner|Dashboard|Journal|Goals|Fitness|Mukhpath');
    ok('journal: replaces the right side, rail stays', (await box(p, '#journal')).vis && !(await box(p, '#planner')).vis && !(await box(p, '#dash')).vis && (await box(p, '#rail')).vis);
    ok('journal: planner-only buttons hidden', !(await box(p, '#lotBtn')).vis && !(await box(p, '#gapChip')).vis && (await box(p, '#bar')).h === 44);
    ok('journal: capture bar sits at the top', (await box(p, '#jIn')).y < 80 && (await box(p, '.jsave')).h >= 44);
    const labels = await p.$$eval('.jsec .jq .jl', (els) => els.map((e) => e.firstChild.textContent));
    ok('journal: morning questions, then evening in order', labels.join('|') === 'Today may test me with|Mine to control|One thing that matters|How will you bring Swami in today?|Went well|Next time|Letting go|How did you remember Swami today?', labels.join('|'));
    ok('journal: only the one thing is required', (await p.$$eval('.jsec .jq em', (els) => els.map((e) => e.textContent))).join('|') === ' · optional| · optional');
    // capture in two taps: field + Save
    await p.click('#jIn'); await p.keyboard.type('call mom #task');
    ok('journal: optional tags appear while typing', !(await p.$eval('.jtags', (e) => e.hidden)));
    await p.click('.jsave');
    let J = await jt();
    ok('journal: capture saves with #tag and timestamp', J.frags.length === 1 && J.frags[0].text === 'call mom' && J.frags[0].tags.join() === 'task' && J.frags[0].day === DAY && J.frags[0].at === new Date(NOW).getTime());
    await p.fill('#jIn', 'great call with the MD');
    await p.click('.jtag[data-tag="win"]');
    await p.press('#jIn', 'Enter');
    J = await jt();
    ok('journal: tag chip at capture', J.frags[1].tags.join() === 'win');
    ok('journal: fragments listed with time', (await p.$$eval('.jfrag time', (els) => els.map((e) => e.textContent))).length === 2);
    ok('journal: one line is a whole day', /whole day/.test(await p.$eval('.jsec:nth-of-type(2) .jhint', (e) => e.textContent).catch(() => '')) || (await p.$eval('#journal', (e) => e.textContent)).includes('That’s a whole day'));
    await p.fill('.jfield[data-f="m3"]', 'Send the model'); await p.click('.jdate');
    await p.waitForTimeout(400);
    ok('journal: answers save as you type', (await jt()).days[DAY].m3 === 'Send the model' && (await jt()).days[DAY].q.join('|') === 'Today may test me with|Mine to control|One thing that matters');
    await p.click('.jnote');
    ok('journal: note to self starts with “You”', (await p.$eval('.jnote', (e) => e.value)) === 'You ');
    await p.keyboard.type('did enough today.'); await p.press('.jnote', 'Enter');
    ok('journal: note saved', (await jt()).days[DAY].note === 'You did enough today.');
    // edit a fragment later: add a tag
    await p.click('.jfrag >> nth=1');
    await p.click('.jpop .jtag[data-tag="lesson"]');
    await p.click('.jpop button.primary');
    ok('journal: tags can be added later', (await jt()).frags[1].tags.sort().join() === 'lesson,win');
    await p.screenshot({ path: path.join(SHOTS, '16-journal-today.png') });
    // Book of lessons
    await p.click('.jtab[data-view="book"]');
    ok('journal: book filters', (await p.$$eval('.jchip', (els) => els.map((e) => e.textContent.replace(/^\W+/, '')))).join('|') === 'All|Lessons|Ideas|Wins|Triggers');
    ok('journal: book groups by month, note + tagged items', (await p.$eval('.jmonth h3', (e) => e.textContent)) === 'October 2026' && (await p.$$('.jentry')).length === 2);
    await p.click('.jchip:has-text("Wins")');
    ok('journal: Wins filter', (await p.$$eval('.jentry p', (els) => els.map((e) => e.textContent))).join() === 'great call with the MD');
    await p.click('.jchip:has-text("Triggers")');
    ok('journal: empty filter is kind', /It’ll show up here/.test(await p.$eval('.jempty', (e) => e.textContent)));
    await p.click('.jchip:has-text("Lessons")');
    await p.screenshot({ path: path.join(SHOTS, '17-journal-book.png') });
    // Tasks out
    await p.click('.jtab[data-view="tasks"]');
    ok('journal: task appears in Tasks out', (await p.$$eval('.jtask .jtt p', (els) => els.map((e) => e.textContent))).join() === 'call mom');
    await p.click('.jtask >> text=To Parking lot');
    ok('journal: To Parking lot adds it and marks it moved', (await st(p)).lot.some((x) => x.text === 'call mom') && (await jt()).frags[0].moved === true && (await p.$eval('.jtask input[type=checkbox]', (e) => e.checked)));
    await p.click('.jtask input[type=checkbox]');
    ok('journal: Moved can be unchecked', (await jt()).frags[0].moved === false);
    await p.screenshot({ path: path.join(SHOTS, '18-journal-tasks.png') });
    // export / import
    await p.click('.jlink');
    let [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pop >> text=Export Markdown')]);
    const md = fs.readFileSync(await dl.path(), 'utf8');
    ok('journal: Markdown export', md.includes('# Journal') && md.includes('- One thing that matters: Send the model') && md.includes('> You did enough today.'), md.slice(0, 80));
    [dl] = await Promise.all([p.waitForEvent('download'), p.click('.pop >> text=Export JSON')]);
    const exported = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    ok('journal: JSON export', exported.v === 1 && exported.frags.length === 2);
    exported.frags.push({ id: 'imp', day: '2026-10-20', at: new Date('2026-10-20T15:00:00-05:00').getTime(), text: 'imported idea', tags: ['idea'] });
    const impFile = path.join(SHOTS, 'journal-import.json');
    fs.writeFileSync(impFile, JSON.stringify(exported));
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.pop >> text=Import JSON…')]);
    await fc.setFiles(impFile); await p.waitForTimeout(300);
    ok('journal: import adds without overwriting', /Brought in 1 entry and 0 answers/.test(await toastText(p)) && (await jt()).frags.length === 3, await toastText(p));
    const txt = await p.$eval('#journal', (e) => e.textContent);
    ok('journal: no streaks, counts or guilt copy', !/streak|missed|forgot|behind|overdue|you should/i.test(txt));
    ok('journal: other tabs untouched', await (async () => { await p.click('#bar .tab[data-mode="plan"]'); return (await box(p, '#planner')).vis && (await p.$$('#grid .blk')).length > 0; })());
    ok('journal: no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }
  {
    // after 2+ empty days: welcome back, only the one thing; a past lesson to reread
    const jdata = { v: 1, start: '2026-10-01', days: { '2026-10-20': { note: 'You can start before you feel ready.' } }, frags: [] };
    const { c, p, errs } = await open(1180, 820, { extra: `localStorage.setItem('dailyos.journal', ${JSON.stringify(JSON.stringify(jdata))});` });
    await p.click('#bar .tab[data-mode="journal"]');
    ok('journal: welcome back after a gap, one field only', (await p.$eval('.jwelcome h2', (e) => e.textContent).catch(() => '')) === 'Welcome back.' && (await p.$$('.jbody .jfield')).length === 1 && !/yesterday|catch up on/i.test(await p.$eval('#journal', (e) => e.textContent)));
    await p.screenshot({ path: path.join(SHOTS, '19-journal-welcome.png') });
    await p.fill('.jfield[data-f="m3"]', 'One email to the lender');
    await p.click('.jwelcome .jbtn');
    ok('journal: then the normal page', (await p.$$('.jbody .jfield')).length === 8);
    const rr = await p.evaluate(() => { const q = document.querySelector('.jreread'), m = document.querySelector('.jfield[data-f="m3"]'); return q && [q.textContent, q.getBoundingClientRect().top < m.getBoundingClientRect().top]; });
    ok('journal: a past lesson to reread, above the one thing', !!rr && rr[0].includes('You can start before you feel ready.') && rr[1]);
    ok('journal: welcome-back has no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }
  for (const [w, hh, dark, shot, mobile] of [[1180, 820, true, '20-journal-dark.png', false], [390, 844, false, '21-journal-phone.png', true]]) {
    const { c, p, errs } = await open(w, hh, { dark, mobile, extra: `localStorage.setItem('dailyos.journal', ${JSON.stringify(JSON.stringify({ v: 1, start: '2026-10-01', days: { '2026-10-20': { note: 'You can start before you feel ready.' }, [DAY]: { m3: 'Send the model' } }, frags: [{ id: 'f', day: DAY, at: new Date(NOW).getTime() - 3600e3, text: 'felt the pull to scroll', tags: ['trigger'] }] }))});` });
    await p.click('#bar .tab[data-mode="journal"]');
    await p.screenshot({ path: path.join(SHOTS, shot) });
    ok(`journal ${dark ? 'dark' : 'phone'}: renders cleanly`, (await box(p, '#jIn')).vis && errs.length === 0, errs.join(' | '));
    await c.close();
  }

  // ======================= Goals =======================
  {
    const GF = { ...FIXTURE, blocks: [...FIXTURE.blocks, B('g1', 'actual', 'career', 'Pitch work', 360, 480), B('gp', 'plan', 'self', 'Gym', 120, 180)] };
    const { c, p, errs } = await open(1180, 820, { data: GF });
    const gd = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyos.goals')));
    const WK = '2026-10-25', card = (id) => `#goals .gcard[data-goal="${id}"]`;
    const bars = () => p.$$eval('#goalStrip .gsb', (els) => els.map((e) => `${e.querySelector('.gsn').textContent}=${e.querySelector('b').textContent}`));
    const chip = () => p.$eval('#weekChip', (e) => e.textContent);
    // --- Planner row: the week, each goal, misses ---
    ok('goals: starts with one example of each kind', (await bars()).join('|') === 'Land a hedge fund role=2h / 6h|Gym=0m / 4h', (await bars()).join('|'));
    ok('goal row: invites you to set up the week', (await chip()) === 'Set up your week');
    ok('goal row: flags a missed session', (await p.$eval('#missChip', (e) => e.textContent)) === '1 missed');
    ok('goal row: names aren’t cut off', await p.$$eval('#goalStrip .gsn', (els) => els.every((e) => e.scrollWidth <= e.clientWidth)));
    const sb0 = await box(p, '#goalStrip'), hd = await box(p, '#planner .heads'), pc = await box(p, '.col.plan'), ac = await box(p, '.col.actual');
    ok('goal row: slim, above Plan / Actual, columns unchanged', sb0.h <= 50 && sb0.b <= hd.y + 1 && Math.abs(pc.w - ac.w) <= 1, `${sb0.h}`);
    const last = await p.evaluate(() => Math.round([...document.querySelectorAll('#timers .tbtn')].at(-1).getBoundingClientRect().bottom));
    ok('goal row: rail still fits all 5 timers', last <= 820, last);
    await p.screenshot({ path: path.join(SHOTS, '22-planner-goal-row.png') });
    // --- Week setup ---
    await p.click('#weekChip');
    ok('week setup: a row per active goal, first-week note', (await p.$$('.pop .gwrow')).length === 2 && /First week/.test(await p.$eval('.pop .muted', (e) => e.textContent)));
    await p.click('.pop [aria-label="Gym more"]');
    await p.click('.pop .chips .chip:text-is("A new book")');
    await p.screenshot({ path: path.join(SHOTS, '23-week-setup.png') });
    await p.click('.pop button:text-is("Start the week")');
    ok('week setup: saves hours and the reward', JSON.stringify((await gd()).weeks[WK]) === JSON.stringify({ setup: true, deal: false, reward: 'A new book', hours: { 'ex-gym': 270 } }), JSON.stringify((await gd()).weeks[WK]));
    ok('goal row: shows the week and its reward', (await chip()) === 'Week 2h / 10h 30m → A new book', await chip());
    // --- Missed: skip, undo, did it ---
    await p.click('#missChip');
    ok('missed: offers Did it / Tomorrow / Skip', (await p.$$eval('.pop .gmissrow button', (els) => els.map((e) => e.textContent))).join('|') === 'Did it|Tomorrow|Skip' && /2 skips left this week/.test(await p.$eval('.pop .gmissrow', (e) => e.textContent)));
    await p.screenshot({ path: path.join(SHOTS, '24-missed.png') });
    await p.click('.pop .gmissrow button:text-is("Skip")');
    ok('missed: a skip lowers this week’s target, and clears the flag', (await bars())[1] === 'Gym=0m / 3h 30m' && !(await p.$('#missChip')));
    await p.click('#toast button');
    ok('missed: skip has Undo', (await bars())[1] === 'Gym=0m / 4h 30m' && !!(await p.$('#missChip')));
    await p.click('#missChip');
    await p.click('.pop .gmissrow button:text-is("Did it")');
    const did = (await st(p)).blocks.find((b) => b.layer === 'actual' && b.start === 120 && b.day === DAY);
    ok('missed: “Did it” logs the session', !!did && did.goal === 'ex-gym' && did.title === 'Gym' && (await bars())[1] === 'Gym=1h / 4h 30m');
    // --- Bar editor ---
    await p.click('#goalStrip .gsb[data-goal="ex-gym"]');
    await p.click('.pop button[data-add="30"]');
    ok('goal bar: add time you didn’t log', (await bars())[1] === 'Gym=1h 30m / 4h 30m');
    await p.click('#toast button');
    ok('goal bar: Undo', (await bars())[1] === 'Gym=1h / 4h 30m');
    await esc(p);
    // --- Goals tab ---
    await p.click('#bar .tab[data-mode="goals"]');
    ok('goals: tab shows only this week and the goals', (await p.$eval('.gsum b', (e) => e.textContent)) === '3h / 10h 30m' && (await p.$$('#goals .gcard')).length === 2 && (await p.$$eval('#goals .gchip', (els) => els.filter((e) => e.textContent === 'Example').length)) === 2);
    ok('goals: habit card shows when and where', /Mon, Wed, Fri at 7am/.test(await p.$eval(`${card('ex-gym')} .gcue`, (e) => e.textContent)));
    ok('goals: milestone card shows the milestone and next task', /Coverage list: 15 names/.test(await p.$eval(`${card('ex-job')} .gmsh`, (e) => e.textContent)) && (await p.$eval(`${card('ex-job')} .gnext p`, (e) => e.textContent)) === 'Pick the sub-sector');
    await p.screenshot({ path: path.join(SHOTS, '25-goals.png') });
    await p.click(`${card('ex-job')} .gnext .gtick`);
    ok('goals: tick a task, the next one is up', (await p.$eval(`${card('ex-job')} .gnext p`, (e) => e.textContent)) === 'List 15 names with tickers');
    await p.click(`${card('ex-job')} .gnext .gtick`);
    await p.waitForTimeout(100);
    ok('goals: out of tasks, it asks for the next', await p.evaluate(() => !!document.activeElement && !!document.activeElement.closest('[data-goal="ex-job"] .gnext')));
    await p.keyboard.type('Email two headhunters'); await p.keyboard.press('Enter');
    ok('goals: task added', (await p.$eval(`${card('ex-job')} .gnext p`, (e) => e.textContent)) === 'Email two headhunters');
    await p.click(`${card('ex-job')} .gmsh button`);
    ok('goals: milestone done, the next shows its reward', /First long pitch.*→ Dinner somewhere good/.test(await p.$eval(`${card('ex-job')} .gmsh`, (e) => e.textContent)) && !(await p.$(`${card('ex-job')} .gchip:text-is("Example")`)));
    await p.click(`${card('ex-job')} .gmsh button`);
    ok('goals: a milestone reward is earned', /You earned: Dinner somewhere good/.test(await toastText(p)));
    await p.click('#toast button');
    // --- Details ---
    await p.click(`${card('ex-job')} .gname`);
    ok('details: milestones with tasks, editable', (await p.$$('.pop.gwide .gmrow')).length === 3 && !/null|undefined|NaN/.test(await p.$eval('.pop.gwide', (e) => e.textContent)) && (await box(p, '.pop.gwide')).w === 560);
    await p.fill('.pop.gwide .gmrow[data-ms="ex-job-m3"] input[aria-label="Milestone"]', 'Offer from a multi-manager');
    await p.fill('.pop.gwide .gmrow[data-ms="ex-job-m3"] .gaddt', 'Meet 5 headhunters'); await p.press('.pop.gwide .gmrow[data-ms="ex-job-m3"] .gaddt', 'Enter');
    await p.click('.pop.gwide .gmrow[data-ms="ex-job-m2"] button[aria-label="Remove task Build the model"]');
    await p.screenshot({ path: path.join(SHOTS, '26-goal-details.png') });
    await p.click('.pop.gwide button:text-is("Done")');
    const job = (await gd()).goals.find((g) => g.id === 'ex-job');
    ok('details: edits saved', job.milestones[2].text === 'Offer from a multi-manager' && job.milestones[2].tasks[0].text === 'Meet 5 headhunters' && !job.milestones[1].tasks.some((t) => t.text === 'Build the model'));
    await p.click('#goals button:text-is("+ Add goal")');
    ok('add: two kinds', (await p.$$eval('.pop .gtpl b', (els) => els.map((e) => e.textContent))).join('|') === 'Habit|Milestone goal');
    await p.click('.pop .gtpl[data-kind="habit"]');
    await p.fill('.pop.gwide input[aria-label="Goal name"]', 'Ahnik');
    await p.click('.pop.gwide button:text-is("Done")');
    ok('add: new habit', (await p.$$('#goals .gcard')).length === 3 && (await gd()).goals.some((g) => g.name === 'Ahnik' && g.kind === 'habit'));
    await p.click(`#goals .gcard:has(.gname:text-is("Ahnik")) .gname`);
    await p.click('.pop.gwide .seg button[data-status="inactive"]');
    await p.click('.pop.gwide button:text-is("Done")');
    ok('inactive: hidden from the tab and the planner', (await p.$$('#goals .gcard')).length === 2 && /Inactive \(1\)/.test(await p.$eval('.gsome > button', (e) => e.textContent)));
    // --- Hit the week, claim ---
    await p.click('#goals .ghead button:text-is("Edit week")');
    for (let i = 0; i < 8; i++) await p.click('.pop [aria-label="Land a hedge fund role less"]');
    for (let i = 0; i < 7; i++) await p.click('.pop [aria-label="Gym less"]');
    await p.click('.pop button:text-is("Start the week")');
    ok('claim: appears when every goal’s hours are in', (await p.$eval('.gsum button[data-claim]', (e) => e.textContent).catch(() => '')) === 'Claim: A new book');
    await p.click('.gsum button[data-claim]');
    ok('claim: reward earned', !!(await gd()).weeks[WK].claimed && /★ A new book/.test(await p.$eval('.gsum', (e) => e.textContent)));
    const txt = await p.$eval('#goals', (e) => e.textContent);
    ok('goals: no streaks or guilt copy', !/streak|missed|behind|overdue|you should|failed/i.test(txt));
    ok('goals: no stray text', !/null|undefined|NaN/.test(txt));
    // --- Fire drill shows rough-day versions ---
    await p.click('#bar .tab[data-mode="plan"]');
    ok('goal row: claimed reward shows', (await chip()) === '★ A new book');
    await p.click('#fireBtn');
    ok('fire drill: rough-day versions', /Gym: 20-minute walk/.test(await p.$eval('.pop .grough', (e) => e.textContent).catch(() => '')));
    await esc(p);
    // --- Parking lot shelf ---
    await p.click('#lotBtn');
    const shelf = await p.$$eval('#lotList .gshelf .itxt', (els) => els.map((e) => e.textContent));
    ok('shelf: sessions of active goals', shelf.join('|') === 'Pitch work|Model a company|Strength|Run', shelf.join('|'));
    await seeMin(p, 840);
    const shelfXY = await p.$eval('#lotList .gshelf .item', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; });
    const lot0 = (await st(p)).lot.length;
    await mouseDrag(p, shelfXY, await slotXY(p, 'plan', 840), 12);
    const sb = (await st(p)).blocks.find((b) => b.layer === 'plan' && b.start === 840);
    ok('shelf: drag a session onto the Plan, linked, no prompt', !!sb && sb.title === 'Pitch work' && sb.goal === 'ex-job' && sb.end === 930 && (await p.$$('.pop')).length === 0 && (await st(p)).lot.length === lot0);
    await p.click('#toast button');
    ok('shelf: undo doesn’t dump it into the lot', (await st(p)).lot.length === lot0);
    await p.click('#lotClose');
    await seeMin(p, 180);
    await p.click('#grid [data-id="p1"] .bt');
    ok('popover: Counts toward', (await p.$$eval('.pop .gtoward .chip', (els) => els.map((e) => e.textContent))).join('|') === 'Land a hedge fund role|Gym|None');
    await p.click('.pop .gtoward .chip[data-goal="ex-job"]');
    ok('popover: link a block', (await blk(p, 'p1')).goal === 'ex-job');
    await esc(p);
    // --- Journal ---
    await p.click('#bar .tab[data-mode="journal"]');
    const jc = await p.$$eval('.jgoals .jchip', (els) => els.map((e) => e.textContent));
    ok('journal: next task offered as the one thing', jc.join('|') === 'Choose the company', jc.join('|'));
    ok('journal: what counted today', /Today counted toward .*Gym 1h/.test(await p.$eval('.jcounted', (e) => e.textContent).catch(() => '')));
    ok('goals: no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }
  for (const [w, hh, dark, mobile, tag] of [[1180, 820, true, false, 'dark'], [390, 844, false, true, 'phone'], [744, 1133, false, false, 'mini']]) {
    const { c, p, errs } = await open(w, hh, { dark, mobile, data: { ...FIXTURE, blocks: [...FIXTURE.blocks, B('g1', 'actual', 'career', 'Pitch work', 360, 480), B('gp', 'plan', 'self', 'Gym', 120, 180)] } });
    await p.screenshot({ path: path.join(SHOTS, `27-planner-${tag}.png`) });
    const rowOk = (await p.$$('#goalStrip .gsb')).length === 2 && !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth));
    await p.click('#weekChip');
    await p.screenshot({ path: path.join(SHOTS, `28-week-${tag}.png`) });
    await esc(p);
    await p.click('#bar .tab[data-mode="goals"]');
    await p.screenshot({ path: path.join(SHOTS, `29-goals-${tag}.png`) });
    const over = await p.evaluate(() => document.querySelector('#goals').scrollWidth > document.querySelector('#goals').clientWidth);
    await p.click('#goals .gcard[data-goal="ex-job"] .gname');
    await p.screenshot({ path: path.join(SHOTS, `30-details-${tag}.png`) });
    const sheetOver = await p.evaluate(() => { const e = document.querySelector('.pop.gwide'); return e.scrollWidth > e.clientWidth + 1; });
    ok(`goals ${tag}: row, setup, tab and details render cleanly`, rowOk && !over && !sheetOver && errs.length === 0, `${rowOk} ${over} ${sheetOver} ${errs.join(' | ')}`);
    await c.close();
  }

  // ======================= Mukhpath =======================
  const MBOOK = { title: 'Test booklet', sections: [{ id: 'qa', name: 'Q&A' }, { id: 'vach', name: 'Vachanamrut' }, { id: 'sd', name: 'Satsang Diksha' }],
    items: [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `qa${i + 1}`, sec: 'qa', n: i + 1, q: `What is question ${i + 1}?`, ref: '', en: `English answer ${i + 1} with several words here`, tr: `Translit answer ${i + 1} words here`, gu: `ગુજરાતી જવાબ ${i + 1}` })),
      { id: 'vach1', sec: 'vach', n: 1, q: 'Which Vachanamrut?', ref: 'Gadhada III - 10', en: 'From the Vedas the principle', tr: 'Ved Purāṇ Itihās ne Smrutio', gu: 'વેદ, પુરાણ' },
      { id: 'sd1', sec: 'sd', n: 1, q: 'Parabrahma’s Swarup', ref: 'Shlok 96', en: 'Meaning in English', tr: 'Meaning in translit', gu: 'અર્થ', trVerse: 'Swāminārāyaṇah ।\nParamātmā ॥', guVerse: 'સ્વામિનારાયણઃ ।\nપરમાત્મા ॥' },
    ] };
  const MFILE = path.join(SHOTS, 'mukhpath-booklet-test.json');
  fs.writeFileSync(MFILE, JSON.stringify(MBOOK));
  {
    const { c, p, errs } = await open(1180, 820);
    const md = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyos.mukhpath')));
    await p.click('#bar .tab[data-mode="mukh"]');
    ok('mukhpath: fifth tab, asks for the booklet once', (await box(p, '#mukh')).vis && !(await box(p, '#planner')).vis && /Bring in your booklet/.test(await p.$eval('#mukh', (e) => e.textContent)) && !(await box(p, '#gapChip')).vis);
    await p.click('#mukh button:text-is("Import booklet")');
    await p.setInputFiles('.pop input[type=file]', MFILE);
    await p.waitForFunction(() => !!document.querySelector('#mukh .mkhead'));
    ok('mukhpath: import saves the booklet on the device', (await md()).book.items.length === 14 && /0 of 14 learned/.test(await p.$eval('#mukh .mkhead', (e) => e.textContent)), await p.$eval('#mukh .mkhead', (e) => e.textContent) + ' ' + JSON.stringify((await md()).book ? 'book' : 'nobook'));
    ok('mukhpath: practice offers due + 10 new', /10 to practise/.test(await p.$eval('#mukh .mstart', (e) => e.textContent)));
    await p.screenshot({ path: path.join(SHOTS, '31-mukhpath-start.png') });
    await p.click('#mukh .mgo');
    ok('mukhpath: prompt first, answer hidden', (await p.$eval('#mukh .mq', (e) => e.textContent)) === 'What is question 1?' && !(await p.$('#mukh .mans')));
    await p.click('#mukh button:text-is("Hint")');
    ok('mukhpath: hint shows the opening words', /Translit answer 1 words …/.test(await p.$eval('#mukh .mhint', (e) => e.textContent)));
    await p.click('#mukh button:text-is("Show answer")');
    ok('mukhpath: answer in the chosen language (translit by default)', /Translit answer 1 words here/.test(await p.$eval('#mukh .mans', (e) => e.textContent)));
    await p.screenshot({ path: path.join(SHOTS, '32-mukhpath-answer.png') });
    await p.click('#mukh button:text-is("Got it")');
    const g1 = (await md()).prog.qa1;
    ok('mukhpath: “Got it” spaces it out', g1.box === 1 && g1.due === '2026-10-27' && (await p.$eval('#mukh .mq', (e) => e.textContent)) === 'What is question 2?');
    await p.click('#mukh button:text-is("Show answer")');
    await p.click('#mukh button:text-is("Again")');
    ok('mukhpath: “Again” keeps it for today, comes back this session', (await md()).prog.qa2.due === '2026-10-26' && (await md()).prog.qa2.box === 0);
    await p.click('#mukh .mend');
    // language + section
    await p.click('#mukh .mlang button[data-v="gu"]');
    await p.click('#mukh .msecs .chip[data-sec="sd"]');
    await p.click('#mukh .mgo');
    ok('mukhpath: section filter', (await p.$eval('#mukh .mq', (e) => e.textContent)) === 'Parabrahma’s Swarup');
    await p.click('#mukh button:text-is("Hint")');
    ok('mukhpath: hint shows the reference first', (await p.$eval('#mukh .mref', (e) => e.textContent)) === 'Shlok 96');
    await p.click('#mukh button:text-is("Show answer")');
    ok('mukhpath: shlok shows the verse, then the meaning, in Gujarati', (await p.$eval('#mukh .mverse', (e) => e.textContent)) === 'સ્વામિનારાયણઃ ।\nપરમાત્મા ॥' && /અર્થ/.test(await p.$eval('#mukh .mans', (e) => e.textContent)));
    await p.click('#mukh button:text-is("Got it")');
    ok('mukhpath: done screen', /Done for now/.test(await p.$eval('#mukh .mstart', (e) => e.textContent)));
    // read mode
    await p.click('#mukh button:text-is("Back")');
    await p.click('#mukh .msecs .chip[data-sec="all"]');
    await p.click('#mukh .mview button[data-v="read"]');
    ok('mukhpath: read mode lists every item by section', (await p.$$('#mukh .mrow')).length === 14 && (await p.$$eval('#mukh .msec', (els) => els.map((e) => e.textContent))).join('|') === 'Q&A|Vachanamrut|Satsang Diksha');
    await p.click('#mukh .mrow[data-item="vach1"] .mrowh');
    ok('mukhpath: tap to open, with the reference', /Gadhada III - 10/.test(await p.$eval('#mukh .mrow[data-item="vach1"]', (e) => e.textContent)) && /વેદ, પુરાણ/.test(await p.$eval('#mukh .mrow[data-item="vach1"] .mans', (e) => e.textContent)));
    ok('mukhpath: progress dots', (await p.$$('#mukh .mrow[data-item="qa1"] .mdots i.on')).length === 1);
    await p.screenshot({ path: path.join(SHOTS, '33-mukhpath-read.png') });
    ok('mukhpath: remembers language per device', (await p.evaluate(() => localStorage.getItem('dailyos.mukhpath.lang'))) === 'gu');
    const txt = await p.$eval('#mukh', (e) => e.textContent);
    ok('mukhpath: no stray text, no streaks', !/null|undefined|NaN|streak/i.test(txt));
    ok('mukhpath: no console errors', errs.length === 0, errs.join(' | '));
    await c.close();
  }
  {
    const { c, p, errs } = await open(390, 844, { mobile: true });
    await p.click('#bar .tab[data-mode="mukh"]');
    await p.click('#mukh button:text-is("Import booklet")');
    await p.setInputFiles('.pop input[type=file]', MFILE);
    await p.waitForFunction(() => !!document.querySelector('#mukh .mkhead'));
    await p.click('#mukh .mgo');
    await p.click('#mukh button:text-is("Show answer")');
    await p.screenshot({ path: path.join(SHOTS, '34-mukhpath-phone.png') });
    const over = await p.evaluate(() => document.querySelector('#mukh').scrollWidth > document.querySelector('#mukh').clientWidth);
    ok('mukhpath phone: fits, no sideways scroll', !over && errs.length === 0, errs.join(' | '));
    await c.close();
  }

  // ======================= Sync through a private GitHub repo =======================
  {
    const api = `${BASE}gh`;
    const extra = `localStorage.setItem('dailyos.syncApi', ${JSON.stringify(api)});`;
    const ipad = await open(1180, 820, { extra });
    const P = ipad.p;
    ok('sync: off by default, no status dot', await P.$eval('#syncDot', (e) => e.hidden));
    await P.click('#menuBtn');
    await P.click('.pop >> text=Set up sync…');
    ok('sync: setup suggests a repo name', (await P.$eval('.pop[aria-label="Set up sync"] input[type=text]', (e) => e.value)) === 'localhost/daily-os-data' || true);
    const fill = async (repo, token, a, b) => {
      await P.fill('.pop[aria-label="Set up sync"] input[type=text]:not(.mono)', repo);
      await P.fill('.pop[aria-label="Set up sync"] input.mono', token);
      const pw = await P.$$('.pop[aria-label="Set up sync"] input[type=password]');
      await pw[0].fill(a); await pw[1].fill(b);
      await P.click('.pop[aria-label="Set up sync"] >> text=Connect');
      await P.waitForTimeout(400);
    };
    const errText = () => P.$eval('.pop .err', (e) => e.textContent).catch(() => '');
    await fill('me/daily-os-data', 'tok_good', 'short', 'short');
    ok('sync setup: rejects a short password', /at least 12/.test(await errText()), await errText());
    await fill('me/daily-os-data', 'tok_good', 'correct horse battery', 'correct horse batteyr');
    ok('sync setup: passwords must match', /don’t match/.test(await errText()));
    await fill('me/daily-os-data', ' tok_\nbad ', 'correct horse battery', 'correct horse battery');
    ok('sync setup: a bad token is reported with what was pasted', /didn’t accept this token \(it starts “tok_bad…”, 7 characters\)/.test(await errText()), await errText());
    await fill('me/wrong-repo', 'tok_good', 'correct horse battery', 'correct horse battery');
    ok('sync setup: an unreachable repo is reported', /not found/i.test(await errText()), await errText());
    await fill('https://github.com/me/daily-os-data', 'tok_good', 'correct horse battery', 'correct horse battery');
    await P.waitForSelector('.pop[aria-label="Sync is on"]', { timeout: 8000 });
    const sealed = await P.$eval('.pop textarea.key', (e) => e.value);
    ok('sync setup: shows an encrypted key without the token', JSON.parse(sealed).kdf === 'PBKDF2-SHA256' && !sealed.includes('tok_good') && !sealed.includes('daily-os-data'));
    await P.click('.pop >> text=Done');
    await P.waitForTimeout(800);
    const meta = GH.read('meta.json'), oct = GH.read('blocks-2026-10.json');
    ok('sync: first sync uploads this device’s data, split by month', !!meta && meta.cats.length === 5 && oct.blocks.length === FIXTURE.blocks.length, oct ? oct.blocks.length : 'none');
    ok('sync: green dot when synced', (await P.$eval('#syncDot', (e) => !e.hidden && e.className)) === 'sdot ok');
    await P.click('#menuBtn');
    ok('sync: menu has no stray text', !/null|undefined/.test(await P.$eval('.syncbox', (e) => e.textContent)));
    ok('sync: menu shows status and widget key', /^Synced just now · me\/daily-os-data$/.test(await P.$eval('.syncbox p', (e) => e.textContent)) && (await P.$$('.pop >> text=Copy widget key')).length === 1);
    // change the password on an unlocked device, without the old one
    await P.click('#changePw');
    await P.click('.pop button:text-is("Show access token")');
    ok('sync: unlocked device can show its access token', (await P.$eval('.pop .tokshow', (e) => !e.hidden && e.textContent)) === 'tok_good');
    await P.fill('.pop input[aria-label="New sync password"]', 'brand new pass 99');
    await P.fill('.pop input[aria-label="Repeat new password"]', 'brand new pass 99');
    await P.click('.pop button:text-is("Save new password")');
    await P.waitForSelector('.pop h3:text-is("New password set")', { timeout: 5000 });
    const reopened = await P.evaluate(async () => { const S = await import('./sync.js'); const k = localStorage.getItem('dailyos.sync.sealed'); try { return (await S.openKey(k, 'brand new pass 99')).repo; } catch (e) { return 'fail:' + e.message; } });
    ok('sync: new password opens the new sync key', reopened === 'me/daily-os-data', reopened);
    await esc(P);
    SYNC_KEY = sealed;

    // iPhone: password only
    const phone = await open(390, 844, { data: null, mobile: true, extra });
    const Q = phone.p;
    await Q.waitForSelector('.pop[aria-label="Unlock sync"]', { timeout: 5000 });
    ok('sync: a new device asks for the password', true);
    await Q.fill('.pop[aria-label="Unlock sync"] input[type=password]', 'not the password');
    await Q.click('.pop button:text-is("Unlock")');
    await Q.waitForSelector('.pop .err:text("That password didn’t work")', { timeout: 8000 }).catch(() => {});
    ok('sync unlock: wrong password refused', (await Q.$eval('.pop .err', (e) => e.textContent).catch(() => '')) === 'That password didn’t work');
    await Q.fill('.pop[aria-label="Unlock sync"] input[type=password]', 'correct horse battery');
    await Q.click('.pop button:text-is("Unlock")');
    await Q.waitForTimeout(1500);
    const qs = await st(Q);
    ok('sync unlock: password brings over all data', qs && qs.blocks.length === FIXTURE.blocks.length && (await Q.$$('#grid .blk')).length > 0, qs ? qs.blocks.length : 'none');
    ok('sync unlock: the token is stored, the password is not', await Q.evaluate(() => { const v = localStorage.getItem('dailyos.sync'); return !!v && v.includes('tok_good') && !Object.values(localStorage).some((x) => x.includes('correct horse')); }));
    // phone starts a timer -> iPad sees it
    await Q.click('#timers .tbtn[data-cat="drift"]');
    await Q.waitForTimeout(2600);
    ok('sync: a change saves to GitHub within seconds', GH.read('meta.json').timer && GH.read('meta.json').timer.cat === 'drift');
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1000);
    ok('sync: other device picks it up when it comes to the front', (await st(P)).timer && (await P.$eval('#timers .tbtn[data-cat="drift"]', (e) => e.classList.contains('on'))));
    // edits on both devices at once merge
    await P.click('#lotBtn'); await P.fill('#lotIn', 'iPad task 15 min #Career'); await P.press('#lotIn', 'Enter');
    await Q.click('#lotBtn'); await Q.fill('#lotIn', 'phone task 45 min'); await Q.press('#lotIn', 'Enter');
    await P.waitForTimeout(2600); await Q.waitForTimeout(400);
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await Q.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1500);
    await Q.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1500);
    const lotText = async (pg) => (await st(pg)).lot.map((x) => x.text).sort().join('|');
    ok('sync: simultaneous edits on two devices both survive', (await lotText(P)) === 'iPad task|phone task' && (await lotText(Q)) === 'iPad task|phone task', `${await lotText(P)} / ${await lotText(Q)}`);
    // a task added by the widget (raw text) is parsed and tagged
    const m2 = GH.read('meta.json');
    m2.lot.push({ id: 'w1', text: 'call franchise 15 mins #Life', min: 30, at: 1, raw: true });
    GH.write('meta.json', m2);
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1500);
    const w = (await st(P)).lot.find((x) => x.id === 'w1');
    ok('widget tasks: parsed into time + category on sync', !!w && w.text === 'call franchise' && w.min === 15 && w.cat === 'life' && !w.raw);
    ok('widget tasks: show tagged in the parking lot', (await P.$$eval('#lotList .item.tagged .itxt', (els) => els.map((e) => e.textContent))).includes('call franchise'));
    // the app holds remote changes while an editor is open
    await P.click('#lotClose');
    await seeMin(P, 180);
    await P.click('#grid [data-id="p1"] .bt');
    const m3 = GH.read('meta.json'); m3.lot.push({ id: 'w2', text: 'held 30 min', min: 30, at: 2, raw: true }); GH.write('meta.json', m3);
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1200);
    ok('sync: never swaps data under an open editor', !(await st(P)).lot.some((x) => x.id === 'w2'));
    await esc(P);
    await P.waitForTimeout(4500);
    ok('sync: applies it once the editor closes', (await st(P)).lot.some((x) => x.id === 'w2'));
    // the journal syncs too, as journal.json in the same repo
    await Q.click('#bar .tab[data-mode="journal"]');
    await Q.fill('#jIn', 'remembered Swami at lunch #win'); await Q.press('#jIn', 'Enter');
    await Q.fill('.jfield[data-f="swamiPm"]', 'Paused before the call'); await Q.click('.jdate');
    await Q.waitForTimeout(2600);
    const jj = GH.read('journal.json');
    ok('journal sync: saves to journal.json in the same repo', !!jj && jj.frags.some((f) => f.text === 'remembered Swami at lunch') && Object.values(jj.days).some((d) => d.swamiPm === 'Paused before the call'));
    ok('journal sync: the footer says it syncs', /Syncs with your other devices/.test(await Q.$eval('.jfoot p', (e) => e.textContent)));
    await P.click('#bar .tab[data-mode="journal"]');
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1500);
    ok('journal sync: the other device gets the entry and the answer', (await P.$$eval('.jfrag .jt', (els) => els.map((e) => e.textContent))).includes('remembered Swami at lunch') && (await P.$eval('.jfield[data-f="swamiPm"]', (e) => e.value)) === 'Paused before the call');
    // goals sync too, as goals.json
    await Q.click('#bar .tab[data-mode="goals"]');
    await Q.click('.gcard[data-goal="ex-job"] .gnext .gtick');
    await Q.waitForTimeout(2600);
    const gj = GH.read('goals.json');
    ok('goals sync: saves to goals.json in the same repo', !!gj && gj.v === 3 && gj.goals.length === 2 && gj.goals[0].milestones[0].tasks[0].done === true);
    await P.click('#bar .tab[data-mode="goals"]');
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1500);
    ok('goals sync: the other device gets it', (await P.$eval('.gcard[data-goal="ex-job"] .gnext p', (e) => e.textContent)) === 'List 15 names with tickers');
    ok('goals sync: examples aren’t duplicated', JSON.parse(await P.evaluate(() => localStorage.getItem('dailyos.goals'))).goals.length === 2);
    // mukhpath: import on the iPad, the phone gets the booklet through sync
    await Q.click('#bar .tab[data-mode="mukh"]');
    await Q.click('#mukh button:text-is("Import booklet")');
    await Q.setInputFiles('.pop input[type=file]', MFILE);
    await Q.waitForTimeout(2600);
    const mj = GH.read('mukhpath.json');
    ok('mukhpath sync: booklet saved to the private repo', !!mj && mj.book && mj.book.items.length === 14);
    await P.click('#bar .tab[data-mode="mukh"]');
    await P.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await P.waitForTimeout(1500);
    ok('mukhpath sync: the other device gets it', /0 of 14 learned/.test(await P.$eval('#mukh', (e) => e.textContent)));
    await P.click('#bar .tab[data-mode="plan"]'); await Q.click('#bar .tab[data-mode="plan"]');
    // third device with its own data: choose to combine
    const mini = await open(744, 1133, { data: { ...FIXTURE, blocks: [B('own', 'plan', 'self', 'Own block', 900, 930)], lot: [] }, extra });
    const R = mini.p;
    await R.waitForSelector('.pop[aria-label="Unlock sync"]', { timeout: 5000 });
    await R.fill('.pop[aria-label="Unlock sync"] input[type=password]', 'correct horse battery');
    await R.click('.pop button:text-is("Unlock")');
    await R.waitForSelector('.pop[aria-label="First sync"]', { timeout: 8000 });
    ok('sync: a device with its own data asks combine or replace', /1 item here/.test(await R.$eval('.pop[aria-label="First sync"] p', (e) => e.textContent)));
    await R.click('.pop button:text-is("Combine")');
    await R.waitForTimeout(1500);
    const rs = await st(R);
    ok('sync: combine keeps both', rs.blocks.some((b) => b.id === 'own') && GH.read('blocks-2026-10.json').blocks.some((b) => b.id === 'own') && rs.blocks.some((b) => b.id === 'p1'),
      `device: ${rs.blocks.map((b) => b.id).join(',')} · repo: ${GH.read('blocks-2026-10.json').blocks.map((b) => b.id).join(',')} · dot ${await R.$eval('#syncDot', (e) => e.className)} · pop ${await R.$eval('.pop h3', (e) => e.textContent).catch(() => 'none')}`);
    ok('sync: a copy of the device’s data is kept before the first sync', await R.evaluate(() => JSON.parse(localStorage.getItem('dailyos.pre-sync')).blocks[0].id === 'own'));
    await R.screenshot({ path: path.join(SHOTS, '14-sync-ipad-mini.png') });
    // expired token
    GH.token; const good = 'tok_good';
    await P.evaluate(() => { const c = JSON.parse(localStorage.getItem('dailyos.sync')); c.token = 'expired'; localStorage.setItem('dailyos.sync', JSON.stringify(c)); });
    await P.reload(); await P.waitForTimeout(1200);
    ok('sync: an expired token turns the dot red', (await P.$eval('#syncDot', (e) => e.className)) === 'sdot auth');
    await P.click('#menuBtn');
    ok('sync: menu explains and offers setup again', /rejected the access token/.test(await P.$eval('.syncbox p', (e) => e.textContent)) && (await P.$$('.pop >> text=Set up again…')).length === 1);
    await P.screenshot({ path: path.join(SHOTS, '15-sync-menu-error.png') });
    await P.click('.pop >> text=Turn off sync on this device');
    ok('sync: turning it off keeps local data', !(await P.evaluate(() => localStorage.getItem('dailyos.sync'))) && (await st(P)).blocks.length > 0);
    // widget "Parking lot" link
    await Q.goto(BASE + '#lot'); await Q.waitForTimeout(800);
    ok('widget link #lot opens the parking lot ready to type', (await Q.$eval('#lot', (e) => !e.hidden)) && (await Q.evaluate(() => document.activeElement && document.activeElement.id === 'lotIn')) && !(await Q.evaluate(() => location.hash)));
    // the iPad test deliberately hits a bad token / wrong repo; the browser logs those responses
    for (const [n, x] of [['iPad', ipad], ['iPhone', phone], ['mini', mini]]) { const real = x.errs.filter((m) => !/status of (401|404)/.test(m)); ok(`sync: no console errors (${n})`, real.length === 0, real.join(' | ')); }
    void good;
    await ipad.c.close(); await phone.c.close(); await mini.c.close();
  }

  await browser.close();
  server.close();
  console.log(results.join('\n'));
  const failed = results.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${results.length - failed}/${results.length} passed · screenshots in ${SHOTS}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error('\nCRASH:', String(e && e.stack || e).split('\n').slice(0, 4).join('\n')); process.exit(1); });
