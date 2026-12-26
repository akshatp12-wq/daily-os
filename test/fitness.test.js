import test from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../fitness.js';

const lift = (day, kind, lifts = {}, id = day + kind) => ({ id, day, kind, min: 45, lifts, at: 1 });
const squat = F.LIBRARY.find((l) => l.id === 'squat');

test('fresh data is valid; bad data is not', () => {
  const d = F.freshFitness();
  assert.equal(F.validFitness(d), true);
  assert.equal(F.validFitness({ ...d, sessions: [{ id: 'x', day: 'nope', kind: 'A', min: 1 }] }), false);
});
test('days rotate in plan order; cardio and deleted days don’t change whose turn it is', () => {
  const d = F.freshFitness();
  assert.equal(F.nextDay(d).name, 'Legs');
  d.sessions.push(lift('2026-12-27', 'legs'), { id: 'r', day: '2026-12-28', kind: 'run', mode: 'Bike', min: 20 });
  assert.equal(F.nextDay(d).name, 'Back');
  d.sessions.push(lift('2026-12-29', 'gone'));
  assert.equal(F.nextDay(d).name, 'Back');
  d.sessions.push(lift('2026-12-30', 'chest'));
  assert.equal(F.nextDay(d).name, 'Legs', 'wraps round');
  assert.equal(F.everyDays(d), 7);
});
test('library ids are unique, starter days resolve, v1 data keeps its log', () => {
  assert.equal(new Set(F.LIBRARY.map((l) => l.id)).size, F.LIBRARY.length);
  for (const g of F.GROUPS) assert.ok(F.starterDay(g, 'x').ex.every((e) => e.id && e.name), g);
  const { plan, ...cfg } = F.freshFitness().cfg;
  const m = F.migrateFitness({ ...F.freshFitness(), v: 1, cfg, sessions: [lift('2026-12-27', 'A', { squat: { w: 40, reps: [12, 9] } })] });
  assert.equal(F.validFitness(m), true);
  assert.equal(F.suggestLift(m, squat).w, 40);
});
test('weight goes up only when every set hits the top', () => {
  const d = F.freshFitness();
  assert.equal(F.suggestLift(d, squat).w, 25);
  d.sessions.push(lift('2026-12-27', 'legs', { squat: { w: 25, reps: [12, 11] } }));
  assert.deepEqual([F.suggestLift(d, squat).w, F.suggestLift(d, squat).up], [25, false]);
  d.sessions.push(lift('2027-01-02', 'legs', { squat: { w: 25, reps: [12, 12] } }));
  assert.deepEqual([F.suggestLift(d, squat).w, F.suggestLift(d, squat).up], [30, true]);
});
test('two sets for two weeks, then three', () => {
  const d = F.freshFitness();
  assert.equal(F.setsNow(d, '2026-12-27'), 2);
  d.sessions.push(lift('2026-12-27', 'A'));
  assert.equal(F.setsNow(d, '2027-01-09'), 2);
  assert.equal(F.setsNow(d, '2027-01-10'), 3);
});
test('tapping a set: top, one fewer each time, then clear', () => {
  assert.equal(F.tapRep(squat, 0), 12);
  assert.equal(F.tapRep(squat, 12), 11);
  assert.equal(F.tapRep(squat, 4), 0);
});
test('a deal week needs two lifts and no runs', () => {
  const d = F.freshFitness();
  d.sessions.push(lift('2026-12-27', 'A'), lift('2026-12-29', 'B'));
  assert.equal(F.weekOf(d, '2026-12-30').hit, false);
  assert.equal(F.weekOf(d, '2026-12-30', true).hit, true);
});
test('three-week rule: stall, progress, too fast, and silence without enough data', () => {
  const mk = (rows) => ({ ...F.freshFitness(), checks: rows.map(([day, weight, waist]) => ({ id: day, day, weight, waist })) });
  assert.equal(F.verdict(mk([['2026-12-27', 150, 35]]), '2027-01-17'), null);
  assert.equal(F.verdict(mk([['2026-12-27', 150, 35], ['2027-01-17', 150, 35]]), '2027-01-17').kind, 'stall');
  assert.equal(F.verdict(mk([['2026-12-27', 150, 35], ['2027-01-17', 150, 34.5]]), '2027-01-17').kind, 'good');
  assert.equal(F.verdict(mk([['2026-12-27', 150, 35], ['2027-01-17', 143, 34]]), '2027-01-17').kind, 'fast');
});
test('check-ins: weight weekly, waist every two weeks', () => {
  const d = F.freshFitness();
  assert.equal(F.due(d, '2026-12-27'), 'baseline');
  d.checks.push({ id: 'c', day: '2026-12-27', weight: 150, waist: 35 });
  assert.equal(F.due(d, '2026-12-30'), null);
  assert.equal(F.due(d, '2027-01-03'), 'weight');
  assert.equal(F.due(d, '2027-01-10'), 'waist');
});
test('sync keeps both devices’ entries and honours deletes', () => {
  const base = F.freshFitness(); delete base.pristine;
  base.eaten.push({ id: 'e0', day: '2026-12-27', name: 'x', g: 10 });
  const a = structuredClone(base), b = structuredClone(base);
  a.eaten = [{ id: 'e1', day: '2026-12-27', name: 'y', g: 20 }];
  b.sessions.push(lift('2026-12-27', 'A')); b.cfg.protein = 130;
  const m = F.mergeFitness3(base, a, b);
  assert.equal(F.validFitness(m), true);
  assert.deepEqual(m.eaten.map((e) => e.id), ['e1']);
  assert.deepEqual([m.sessions.length, m.cfg.protein], [1, 130]);
  assert.equal(F.mergeFitness3(null, F.freshFitness(), b), b, 'a new device takes the synced copy');
});
test('trend lines bridge missed weeks but never invent the ends', () => {
  assert.deepEqual(F.bridge([{ v: null }, { v: 36 }, { v: null }, { v: 35 }, { v: null }]).map((p) => p.v), [null, 36, 35.5, 35, null]);
});
