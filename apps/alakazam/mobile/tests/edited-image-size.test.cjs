const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTs } = require('./load-ts.cjs');

const { editedImageSize } = loadTs('lib/editor/edited-image-size.ts', {});

test('photo information follows scale and rotation edits without rendering pixels', () => {
  assert.deepEqual(editedImageSize({ width: 4032, height: 3024 }, { 'action-scale': 200 }, []), {
    width: 8064,
    height: 6048,
  });
  assert.deepEqual(
    editedImageSize({ width: 4032, height: 3024 }, { 'action-scale': 50 }, ['action-rotate-left']),
    { width: 1512, height: 2016 },
  );
});

test('photo information keeps at least one pixel and ignores unrelated edits', () => {
  assert.deepEqual(editedImageSize({ width: 1, height: 2 }, { 'action-scale': 25, 'action-brightness': 20 }, []), {
    width: 1,
    height: 1,
  });
});
