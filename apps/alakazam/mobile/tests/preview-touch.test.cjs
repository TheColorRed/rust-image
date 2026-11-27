const assert = require('node:assert/strict');
const { test } = require('node:test');
const { BehaviorSubject } = require('rxjs');
const { loadTs } = require('./load-ts.cjs');

/**
 * Who has the fingers on the photo (`previewFingerClaims`), and how long a finger has been held (`usePreviewHold`). Both are one value that is
 * always in exactly one state, so an overlay going away cannot take another's claim, and a hold cannot be showing and tapped at once.
 */
const subject = value => new BehaviorSubject(value);

function gestures() {
  class Value {
    constructor(value) {
      this.value = value;
    }
    setValue(value) {
      this.value = value;
    }
    addListener() {}
    removeListener() {}
    stopAnimation() {}
  }
  return loadTs('state/gestures.ts', {
    rxjs: require('rxjs'),
    'rxjs/operators': require('rxjs/operators'),
    'react-native': { Animated: { Value }, PanResponder: { create: config => config } },
    '@/src/lib/project/edit-sections/keys': { BLEMISH_TOOL_KEY: 'blemish', CROP_TOOL_KEY: 'crop' },
    '@/src/state/edits': {
      focusedControlKey: subject(null),
      focusedControlKey$: subject(null),
      isBlemishToolFocused: () => false,
      isCropToolFocused: () => false,
    },
    '@/src/state/crop': { cropHandleGrabbed: subject(false) },
    '@/src/state/plugin-touch': { pluginTakesPinch: () => false },
    '@/src/lib/utils/clamp': loadTs('lib/utils/clamp.ts', {}),
  });
}

// A finger that has moved far enough to be a pan, on a photo that is zoomed in, so the preview takes it unless something else has it.
const oneFingerMove = { nativeEvent: { touches: [{}] } };
const farMove = { dx: 40, dy: 0 };

test('an overlay that goes away gives back only its own claim: another that is still shown keeps the fingers', () => {
  const g = gestures();
  g.previewScaleValue.next(2);
  const responder = g.createPreviewPanResponder();
  const takes = () => responder.onMoveShouldSetPanResponderCapture(oneFingerMove, farMove);
  assert.equal(takes(), true, 'with no claim, a zoomed photo is panned by one finger');

  const giveBackArea = g.claimPreviewFingers('draw-area');
  const giveBackPlugin = g.claimPreviewFingers('plugin');
  assert.equal(takes(), false, 'a drawn area has the finger');
  giveBackArea();
  assert.equal(takes(), false, 'the plugin overlay is still there, so it still has the finger');
  giveBackPlugin();
  assert.equal(takes(), true, 'and with both gone the photo is panned again');
});

test('a claim is given back once, however often it is called, and two claims of the same kind are two claims', () => {
  const g = gestures();
  g.previewScaleValue.next(2);
  const responder = g.createPreviewPanResponder();
  const takes = () => responder.onMoveShouldSetPanResponderCapture(oneFingerMove, farMove);
  const first = g.claimPreviewFingers('plugin');
  const second = g.claimPreviewFingers('plugin');
  first();
  first();
  assert.equal(takes(), false, 'the second claim is still there');
  second();
  assert.equal(takes(), true);
});

test('while "Circle to zoom" draws, not even two fingers are taken; a drawn area still lets two fingers pinch', () => {
  const g = gestures();
  const responder = g.createPreviewPanResponder();
  const twoFingers = { nativeEvent: { touches: [{}, {}] } };
  assert.equal(responder.onStartShouldSetPanResponderCapture(twoFingers), true);
  const giveBackArea = g.claimPreviewFingers('draw-area');
  assert.equal(responder.onStartShouldSetPanResponderCapture(twoFingers), true, 'two fingers still pinch while an area is drawn');
  assert.equal(responder.onMoveShouldSetPanResponderCapture(twoFingers, farMove), true);
  giveBackArea();
  const giveBackCircle = g.claimPreviewFingers('circle');
  assert.equal(responder.onStartShouldSetPanResponderCapture(twoFingers), false);
  assert.equal(responder.onMoveShouldSetPanResponderCapture(twoFingers, farMove), false);
  giveBackCircle();
});

function hold() {
  const timers = new Map();
  let id = 0;
  const shown = [];
  const restored = [];
  const taps = [];
  const ref = { current: { kind: 'idle' } };
  const target = { current: { measureInWindow: run => run(0, 0) } };
  const { usePreviewHold } = loadTs(
    'hooks/usePreviewHold.ts',
    {
      react: { useRef: () => ref, useCallback: fn => fn, useEffect() {} },
      '@/src/state/commands': {
        showCheckpointRequested: { next: () => shown.push(1) },
        restorePreviewRequested: { next: () => restored.push(1) },
      },
      '@/src/state/gestures': { previewOrigin: { next() {} }, previewPressed: { next: press => taps.push(press) } },
    },
    {
      setTimeout: run => {
        timers.set(++id, run);
        return id;
      },
      clearTimeout: key => timers.delete(key),
    },
  );
  const handlers = usePreviewHold(target);
  const at = (x, y) => ({ nativeEvent: { pageX: x, pageY: y } });
  return {
    handlers,
    at,
    shown,
    restored,
    taps,
    timers,
    state: () => ref.current.kind,
    holdFor: () => {
      // The timers that are due run once, and are gone.
      const due = [...timers.values()];
      timers.clear();
      due.forEach(run => run());
    },
  };
}

test('a quick press is a tap on the photo, and a press held still shows the before and after until the finger lifts', () => {
  const quick = hold();
  quick.handlers.onPressIn(quick.at(10, 10));
  assert.equal(quick.state(), 'waiting');
  quick.handlers.onPressOut();
  quick.handlers.onPress(quick.at(10, 10));
  assert.equal(quick.timers.size, 0, 'the timer is gone, so nothing shows later');
  assert.equal(quick.taps.length, 1, 'a tap');
  assert.equal(quick.shown.length, 0);

  const held = hold();
  held.handlers.onPressIn(held.at(10, 10));
  held.holdFor();
  assert.equal(held.state(), 'showing');
  assert.equal(held.shown.length, 1);
  held.handlers.onPressOut();
  assert.equal(held.state(), 'ended');
  assert.equal(held.restored.length, 1, 'the preview is taken down when the finger lifts');
  held.handlers.onPress(held.at(10, 10));
  assert.equal(held.taps.length, 0, 'and the lift that ended a hold is not a tap');
});

test('a finger that moves past the tolerance is not holding, before or after the preview shows, and one that drifts a little still is', () => {
  const early = hold();
  early.handlers.onPressIn(early.at(10, 10));
  early.handlers.onTouchMove(early.at(14, 10));
  assert.equal(early.state(), 'waiting', 'a drift inside the tolerance is still a hold');
  early.handlers.onTouchMove(early.at(30, 10));
  assert.equal(early.state(), 'idle');
  assert.equal(early.timers.size, 0, 'the preview never shows');
  assert.equal(early.restored.length, 0);

  const late = hold();
  late.handlers.onPressIn(late.at(10, 10));
  late.holdFor();
  late.handlers.onTouchMove(late.at(15, 10));
  assert.equal(late.state(), 'showing', 'a drift inside the tolerance keeps the preview');
  late.handlers.onTouchMove(late.at(60, 10));
  assert.equal(late.state(), 'ended');
  assert.equal(late.restored.length, 1, 'moving away takes it down');
  late.handlers.onPressOut();
  assert.equal(late.restored.length, 1, 'once');
});

test('a new press while a preview is still showing takes the old one down first, and starts a new hold', () => {
  const f = hold();
  f.handlers.onPressIn(f.at(10, 10));
  f.holdFor();
  f.handlers.onPressIn(f.at(50, 50));
  assert.equal(f.restored.length, 1);
  assert.equal(f.state(), 'waiting');
  f.holdFor();
  assert.equal(f.shown.length, 2, 'and the new hold shows its own');
});
