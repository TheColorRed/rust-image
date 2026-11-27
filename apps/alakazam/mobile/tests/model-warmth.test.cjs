const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTs } = require('./load-ts.cjs');

/**
 * A model is loaded once, kept while a tool holds it or a run uses it, and freed after the last of them lets go (see the phases at the top of
 * `model-warmth.ts`). The native load is a stand-in the test settles by hand, so the test decides when a load arrives, and what is freed is
 * written down, so a model freed too early (loaded again for nothing) or never (a leak) fails here.
 */
const wait = () => new Promise(resolve => setTimeout(resolve, 10));

function fixture() {
  const loads = [];
  const freed = [];
  const api = loadTs('lib/ai/model-warmth.ts', {
    '@alakazam/mobile': {
      loadAiModelAsync: role =>
        new Promise((resolve, reject) => {
          const load = { role, model: { role, n: loads.length }, arrive: () => resolve(load.model), fail: reject };
          loads.push(load);
        }),
    },
    '@/src/lib/native/native-handles': { release: model => void freed.push(model) },
  });
  const multi = (owner, role, extra = {}) => ({ owner, role, lifetime: { ...api.aiModelLifetimes.multiShot, ...extra } });
  const once = (owner, role) => ({ owner, role, lifetime: api.aiModelLifetimes.oneShot });
  return { api, loads, freed, multi, once };
}

test('a registered model stays loaded until its owner releases it, and is then freed once, not inside the release', async () => {
  const { api, loads, freed, multi } = fixture();
  const registered = api.registerAiModel(multi('tool', 'skin'));
  assert.equal(loads.length, 1);
  loads[0].arrive();
  await registered;
  await wait();
  assert.equal(freed.length, 0, 'held models are kept');

  api.releaseAiModel('tool', 'skin');
  assert.equal(freed.length, 0, 'the model is dropped after the current interaction, not in the handler that released it');
  await wait();
  assert.deepEqual(freed, [loads[0].model]);
  await wait();
  assert.equal(freed.length, 1, 'and only once');
});

test('a model released while it loads, and registered by another tool before it arrives, is kept and not loaded again', async () => {
  const { api, loads, freed, multi } = fixture();
  const first = api.registerAiModel(multi('first', 'skin'));
  api.releaseAiModel('first', 'skin');
  const second = api.registerAiModel(multi('second', 'skin'));
  assert.equal(loads.length, 1, 'both share the one load');
  loads[0].arrive();
  await Promise.all([first, second]);
  await wait();
  assert.equal(freed.length, 0, 'the second tool wants it, so the first tool letting go must not take it away');

  api.releaseAiModel('second', 'skin');
  await wait();
  assert.deepEqual(freed, [loads[0].model], 'it is freed when the second tool lets go');
  assert.equal(loads.length, 1);
});

test('a model that nobody holds when it arrives is freed, and the registration that was released never holds it', async () => {
  const { api, loads, freed, multi } = fixture();
  let released = 0;
  const registered = api.registerAiModel(multi('tool', 'skin', { onRelease: () => released++ }));
  api.releaseAiModel('tool', 'skin');
  loads[0].arrive();
  await registered;
  await wait();
  assert.deepEqual(freed, [loads[0].model]);
  assert.equal(released, 0, 'a registration that never completed has nothing to release');
});

test('releasing one model of a tool leaves the tool’s other models alone, and releasing with no model lets go of all of them', async () => {
  const { api, loads, freed, multi } = fixture();
  const both = Promise.all([api.registerAiModel(multi('tool', 'skin')), api.registerAiModel(multi('tool', 'people'))]);
  loads.forEach(load => load.arrive());
  await both;

  api.releaseAiModel('tool', 'skin');
  await wait();
  assert.deepEqual(freed, [loads[0].model], 'only the model that was named');

  api.releaseAiModel('tool');
  await wait();
  assert.deepEqual(freed, [loads[0].model, loads[1].model]);
});

test('runs at the same time share one load, and the model is freed only after the last one has ended', async () => {
  const { api, loads, freed, once } = fixture();
  let finishFirst;
  let finishSecond;
  const first = api.runWithAiModel(once('tool', 'skin'), model => new Promise(resolve => (finishFirst = () => resolve(model))));
  const second = api.runWithAiModel(once('tool', 'skin'), model => new Promise(resolve => (finishSecond = () => resolve(model))));
  assert.equal(loads.length, 1);
  loads[0].arrive();
  await wait();

  finishFirst();
  await first;
  await wait();
  assert.equal(freed.length, 0, 'the second run is still using it');

  finishSecond();
  await second;
  await wait();
  assert.deepEqual(freed, [loads[0].model]);
});

test('a model that is asked for while it waits to be dropped is not dropped, and not loaded again', async () => {
  const { api, loads, freed, multi, once } = fixture();
  const registered = api.registerAiModel(multi('tool', 'skin'));
  loads[0].arrive();
  await registered;
  api.releaseAiModel('tool', 'skin');

  let finish;
  const run = api.runWithAiModel(once('other', 'skin'), model => new Promise(resolve => (finish = () => resolve(model))));
  await wait();
  assert.equal(loads.length, 1, 'the model that was there is used');
  assert.equal(freed.length, 0, 'and is not dropped from under the run');

  finish();
  await run;
  await wait();
  assert.deepEqual(freed, [loads[0].model], 'it is dropped when the run is over');
});

test('a load that fails holds nothing: the registration is gone, and a later one loads again', async () => {
  const { api, loads, freed, multi } = fixture();
  const failing = api.registerAiModel(multi('tool', 'skin'));
  loads[0].fail(new Error('no model on this device'));
  await assert.rejects(failing, /no model on this device/);
  await wait();

  const again = api.registerAiModel(multi('tool', 'skin'));
  assert.equal(loads.length, 2, 'a failed load is not remembered as a model');
  loads[1].arrive();
  await again;
  api.releaseAiModel('tool', 'skin');
  await wait();
  assert.deepEqual(freed, [loads[1].model]);
});

test('a run that fails frees a one-shot model and keeps a model that a tool holds', async () => {
  const { api, loads, freed, multi, once } = fixture();
  const failing = api.runWithAiModel(once('tool', 'skin'), async () => {
    throw new Error('the model failed');
  });
  loads[0].arrive();
  await assert.rejects(failing, /the model failed/);
  await wait();
  assert.deepEqual(freed, [loads[0].model], 'a one-shot model is freed even when its run failed');

  const registered = api.registerAiModel(multi('holder', 'people'));
  loads[1].arrive();
  await registered;
  await assert.rejects(
    api.runWithAiModel(multi('holder', 'people'), async () => {
      throw new Error('the model failed');
    }),
    /the model failed/,
  );
  await wait();
  assert.equal(freed.length, 1, 'a held model survives a failed run');
});

test('the owner is told once when it releases a registration that completed', async () => {
  const { api, loads, multi } = fixture();
  let released = 0;
  const registered = api.registerAiModel(multi('tool', 'skin', { onRelease: () => released++ }));
  loads[0].arrive();
  await registered;
  api.releaseAiModel('tool', 'skin');
  api.releaseAiModel('tool', 'skin');
  assert.equal(released, 1);
});
