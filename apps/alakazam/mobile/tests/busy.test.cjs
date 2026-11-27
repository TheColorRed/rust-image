const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTs } = require('./load-ts.cjs');

/**
 * The editor is busy while anything has a reason to keep it busy (see `busyReasons`). One writer finishing must not switch off the indicator of
 * another that has not: a replay that ends while a plugin's AI job still runs, or two jobs at once.
 */
const load = () =>
  loadTs('state/session.ts', { rxjs: require('rxjs'), 'rxjs/operators': require('rxjs/operators'), '@alakazam/mobile': {} });

test('a replay that finishes does not switch off the indicator of an AI job that is still running', () => {
  const { busy$, setBusy } = load();
  const seen = [];
  busy$.subscribe(value => seen.push(value));
  assert.deepEqual(seen, [false], 'not busy to start with');

  setBusy('ai-job:remove-objects', true);
  setBusy('replay', true);
  setBusy('replay', false);
  assert.deepEqual(seen, [false, true], 'the job keeps the editor busy, and the replay starting and ending changes nothing seen');

  setBusy('ai-job:remove-objects', false);
  assert.deepEqual(seen, [false, true, false], 'it is not busy when the last reason is gone');
});

test('two jobs at once keep the editor busy until both have ended', () => {
  const { busy$, setBusy } = load();
  let busy = false;
  busy$.subscribe(value => (busy = value));
  setBusy('ai-job:first', true);
  setBusy('ai-job:second', true);
  setBusy('ai-job:first', false);
  assert.equal(busy, true);
  setBusy('ai-job:second', false);
  assert.equal(busy, false);
});

test('setting a reason that is already set, or clearing one that is not, changes nothing and tells nobody', () => {
  const { busy$, busyReasons, setBusy } = load();
  const seen = [];
  busy$.subscribe(value => seen.push(value));
  let changes = 0;
  busyReasons.subscribe(() => changes++);
  const start = changes;
  setBusy('replay', false);
  setBusy('replay', true);
  setBusy('replay', true);
  setBusy('replay', false);
  setBusy('replay', false);
  assert.equal(changes - start, 2, 'one change to busy and one back');
  assert.deepEqual(seen, [false, true, false]);
});

test('ending a session clears every reason', () => {
  const { busy$, busyReasons, setBusy } = load();
  let busy = false;
  busy$.subscribe(value => (busy = value));
  setBusy('red-eye', true);
  setBusy('plugin', true);
  busyReasons.next(new Set());
  assert.equal(busy, false);
});
