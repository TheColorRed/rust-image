const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTs } = require('./load-ts.cjs');

const { computePreviewImagePoint, clampPreviewImagePoint, computePreviewScreenPoint } = loadTs('lib/editor/preview-coordinates.ts', {
  '@/src/lib/utils/clamp': loadTs('lib/utils/clamp.ts', {}),
});

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} !== ${expected}`);

test('the middle of the photo is the middle of the box when nothing is zoomed, panned or turned', () => {
  const point = computePreviewScreenPoint({ width: 4000, height: 3000 }, { box: { width: 400, height: 600 }, scale: 1, translate: { x: 0, y: 0 } }, { x: 0.5, y: 0.5 });
  close(point.x, 200);
  close(point.y, 300);
});

test('a photo wider than the box is shown with bars above and below it', () => {
  // 4:3 photo in a 400 x 600 box is 400 x 300 shown, with 150 above it.
  const top = computePreviewScreenPoint({ width: 4000, height: 3000 }, { box: { width: 400, height: 600 }, scale: 1, translate: { x: 0, y: 0 } }, { x: 0, y: 0 });
  close(top.x, 0);
  close(top.y, 150);
});

test('it is the opposite of the screen point to a photo point, however the photo is zoomed, panned and turned', () => {
  const box = { width: 390, height: 520 };
  for (const [scale, translate, rotation] of [
    [1, { x: 0, y: 0 }, 0],
    [2.5, { x: -40, y: 25 }, 0],
    [1.3, { x: 12, y: -60 }, Math.PI / 2],
    [0.8, { x: 5, y: 5 }, 0.4],
    [3, { x: -100, y: 80 }, -1.2],
  ]) {
    for (const share of [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }, { x: 0.9, y: 0.75 }]) {
      const view = { box, scale, translate, rotation };
      const screen = computePreviewScreenPoint({ width: 1600, height: 1200 }, view, share);
      const photo = computePreviewImagePoint({ width: 1600, height: 1200 }, view, screen);
      assert.ok(photo, 'a point of the photo is on the photo');
      close(photo.x / 1600, share.x);
      close(photo.y / 1200, share.y);
    }
  }
});

test('a point off the photo is nothing, or with the clamped version the nearest point on its edge', () => {
  const photo = { width: 1600, height: 1200 };
  const view = { box: { width: 400, height: 600 }, scale: 1, translate: { x: 0, y: 0 } };
  // The photo is 400 x 300 in the box, with 150 above it, so a point at the top of the box is above the photo.
  const above = { x: 200, y: 10 };
  assert.equal(computePreviewImagePoint(photo, view, above), null);
  const edge = clampPreviewImagePoint(photo, view, above);
  close(edge.x, 800);
  close(edge.y, 0);
  const inside = { x: 200, y: 300 };
  assert.deepEqual(clampPreviewImagePoint(photo, view, inside), computePreviewImagePoint(photo, view, inside), 'on the photo they agree');
  assert.equal(clampPreviewImagePoint({ width: 0, height: 0 }, view, inside), null, 'with no photo there is no point');
});
