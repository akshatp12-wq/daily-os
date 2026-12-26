import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../mukhpath.js';

const book = { title: 'T', sections: [{ id: 'qa', name: 'Q&A' }, { id: 'sd', name: 'Satsang Diksha' }],
  items: Array.from({ length: 14 }, (_, i) => ({ id: `qa${i}`, sec: i < 12 ? 'qa' : 'sd', n: i + 1, q: `Q${i}`, ref: i >= 12 ? `Shlok ${i}` : '', en: `answer ${i} one two three four five`, tr: `tr ${i}`, gu: `ગુ ${i}`, ...(i >= 12 ? { trVerse: 'a ।\nb ॥', guVerse: 'ક ।\nખ ॥' } : {}) })) };
const T = '2026-12-26';

test('booklet and data validation', () => {
  assert.equal(M.validBook(book), true);
  assert.equal(M.validBook({ ...book, items: [] }), false);
  assert.equal(M.validBook({ ...book, items: [book.items[0], book.items[0]] }), false, 'duplicate ids');
  assert.equal(M.validMukh({ v: 1, book: null, prog: {} }), true);
  assert.equal(M.validMukh({ v: 1, book, prog: { qa0: { box: 9, due: T } } }), false);
});

test('spacing: got it moves up a box, again resets to today', () => {
  let p = M.grade(undefined, true, T, 1);
  assert.deepEqual(p, { box: 1, due: '2026-12-27', first: T, last: 1 });
  p = M.grade(p, true, '2026-12-27', 2);
  assert.deepEqual([p.box, p.due, p.first], [2, '2026-12-30', T]);
  p = M.grade(p, false, '2026-12-30', 3);
  assert.deepEqual([p.box, p.due, p.first], [0, '2026-12-30', T]);
  let q = { box: 5, due: T, first: T };
  assert.equal(M.grade(q, true, T).box, 5, 'tops out');
});

test('queue: due reviews first, then up to 10 new a day', () => {
  const prog = { qa5: { box: 1, due: '2026-12-20', first: '2026-12-19' }, qa3: { box: 2, due: '2026-12-25', first: '2026-12-19' }, qa1: { box: 3, due: '2027-01-05', first: '2026-12-19' } };
  const q = M.queue(book, prog, T).map((i) => i.id);
  assert.deepEqual(q.slice(0, 2), ['qa5', 'qa3']);
  assert.equal(q.length, 2 + 10);
  assert.ok(!q.includes('qa1'), 'not due yet');
  assert.deepEqual(M.queue(book, prog, T, 'sd').map((i) => i.id), ['qa12', 'qa13']);
  const today = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`qa${i + 6}`, { box: 1, due: '2026-12-27', first: T }]));
  assert.equal(M.queue(book, today, T).length, 2, 'only 2 new left today');
  assert.equal(M.queue(book, today, T, 'all', 10).length, 6, 'learn more on request');
});

test('stats and hints', () => {
  const prog = { qa0: { box: 3, due: '2027-01-02', first: T }, qa1: { box: 1, due: T, first: T } };
  assert.deepEqual(M.stats(book, prog, T), { total: 14, learned: 1, seen: 2, due: 1, unseen: 12, next: '2027-01-02' });
  assert.equal(M.firstWords('one two three four five six'), 'one two three four …');
  assert.equal(M.firstWords('one two'), 'one two');
});

test('sync merge: booklet from either side, most recent practice wins', () => {
  const base = { v: 1, book: null, prog: { qa0: { box: 1, due: T, first: T, last: 1 } } };
  const local = { v: 1, book: null, prog: { qa0: { box: 2, due: T, first: T, last: 5 }, qa1: { box: 1, due: T, first: T, last: 2 } } };
  const remote = { v: 1, book, prog: { qa0: { box: 0, due: T, first: T, last: 9 } } };
  const m = M.mergeMukh3(base, local, remote);
  assert.equal(m.book, book);
  assert.deepEqual(Object.keys(m.prog).sort(), ['qa0', 'qa1']);
  assert.equal(m.prog.qa0.last, 9);
  assert.equal(M.validMukh(m), true);
  assert.equal(M.mergeMukh3(null, local, null), local);
});
