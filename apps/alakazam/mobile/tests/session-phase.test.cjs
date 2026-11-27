const assert = require('node:assert/strict');
const { test } = require('node:test');
const { BehaviorSubject, Subject } = require('rxjs');
const { loadTs } = require('./load-ts.cjs');

/**
 * The editor session is always in exactly one phase (`closed`, `loading`, `ready`, `failed`, `discarding`; see `SessionPhase`). These tests open the
 * real `editor-session.ts` and watch the phase it moves through, so a load that fails, is closed half way, or belongs to a project that is being
 * reset cannot leave the flags that used to stand for the phase (`ready`, `historyReady`, `loadError`) disagreeing.
 *
 * Everything the session imports that is not part of the phase is a stand-in that does nothing: the pictures, the models and the controls are
 * tested elsewhere. A decode is held until the test settles it, so the test decides when a load ends.
 */
const settle = async () => {
  for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
};

function fixture() {
  const subject = value => new BehaviorSubject(value);
  class AbraImage {
    clone() {
      return new AbraImage();
    }
  }
  const decodes = [];
  const written = { projects: [] };
  const closeRequested = new Subject();
  let closeRequests = 0;
  closeRequested.subscribe(() => closeRequests++);

  const session = loadTs('state/session.ts', { rxjs: require('rxjs'), 'rxjs/operators': require('rxjs/operators'), '@alakazam/mobile': { AbraImage } });
  const projectSession = loadTs('state/project-session.ts', { rxjs: require('rxjs') });

  // Anything not named here is a function that does nothing, in a module that is not named at all and in one that is named in part.
  const quiet = new Proxy({}, { get: () => () => undefined });
  const partly = names => new Proxy(names, { get: (target, name) => (name in target ? target[name] : () => undefined) });
  const real = {
    rxjs: require('rxjs'),
    'rxjs/operators': require('rxjs/operators'),
    'react-native': { Alert: { alert() {} }, AppState: { addEventListener: () => ({ remove() {} }) } },
    '@alakazam/mobile': { AbraImage, personDetectionDownloaded: () => true },
    '@abra/core/image': {
      Image: {
        readAsync: () =>
          new Promise((resolve, reject) => {
            decodes.push({ resolve: () => resolve(new AbraImage()), reject });
          }),
      },
    },
    '@/src/lib/utils/batch': { batch: run => run() },
    '@/src/lib/native/native-handles': loadTs('lib/native/native-handles.ts', { react: { useEffect() {}, useRef() {}, useState() {} } }, { __DEV__: false }),
    '@/src/lib/editor/edit-source': { resolveLocalPhotoPath: async () => 'photo.png', toLocalPath: path => path },
    '@/src/lib/native/native-image': { ownedImage: image => image },
    '@/src/lib/utils/error-message': { errorMessage: String },
    '@/src/lib/editor/editor-preview': { startEditorPreview: () => ({ unsubscribe() {} }) },
    '@/src/lib/editor/editor-replay': partly({ startReplay: () => ({ unsubscribe() {} }) }),
    '@/src/lib/project/edit-sections': { EDIT_SECTIONS: [] },
    '@/src/lib/project/timeline': { emptyTimeline: {}, changesPixels: () => false },
    '@/src/state/toolbar-usage': { orderToolbarSections: () => [{ key: 'section-test' }], toolbarUsage: subject({}) },
    '@/src/state/session': session,
    '@/src/state/project-session': projectSession,
    '@/src/state/commands': { closeRequested },
    '@/src/state/projects': { updateProject: async project => void written.projects.push(project) },
    '@/src/state/history': { timeline: subject(null) },
    '@/src/state/preview': { previewSourceImage: subject(null), showingCheckpoint: subject(false) },
    '@/src/state/person-selection': { personSelection: subject(null) },
    '@/src/state/edits': {
      activeSectionKey: subject(null),
      adjustments: subject({}),
      appliedActions: subject([]),
      focusedControlKey: subject(null),
      openGroupKey: subject(null),
    },
    '@/src/state/analysis': {
      analysisVersion: subject(0),
      analysisVersion$: subject(0),
      faceBoxes: subject(null),
      faceBoxes$: subject(null),
      people: subject(null),
      people$: subject(null),
      skinMask: subject(null),
      skinMask$: subject(null),
    },
  };
  const modules = new Proxy(real, { has: () => true, get: (target, name) => (name in target ? target[name] : quiet) });
  const api = loadTs('lib/editor/editor-session.ts', modules, { __DEV__: false });
  return { api, session, projectSession, decodes, written, closeRequests: () => closeRequests };
}

const project = { version: 2, id: 'p1', name: 'p', sourceFile: 'a.png', recipe: { adjustments: {}, appliedActions: [] }, layers: [], savedCrops: [], dir: '/p1' };

test('a session is loading as soon as it opens, ready when the photo is loaded, and closed again when it ends', async () => {
  const { api, session, decodes } = fixture();
  assert.equal(session.sessionPhase.value.kind, 'closed', 'before any editor, the session is closed');

  const close = api.openEditorSession({});
  assert.equal(session.sessionPhase.value.kind, 'loading', 'opening starts loading at once, before the first await');
  await settle();
  assert.equal(session.sessionPhase.value.kind, 'loading', 'still loading while the photo is being decoded');

  decodes.shift().resolve();
  await settle();
  assert.deepEqual(session.sessionPhase.value, { kind: 'ready' });

  close();
  assert.equal(session.sessionPhase.value.kind, 'closed');
});

test('a photo that cannot be loaded makes the phase failed with the reason, and ending the session clears it', async () => {
  const { api, session, decodes } = fixture();
  const close = api.openEditorSession({});
  await settle();
  decodes.shift().reject(new Error('the file is gone'));
  await settle();
  assert.deepEqual(session.sessionPhase.value, { kind: 'failed', message: 'the file is gone' });

  close();
  assert.deepEqual(session.sessionPhase.value, { kind: 'closed' }, 'the next photo does not start with the last one’s error');
});

test('closing the editor during the load means the late photo never makes it ready, and a late failure never makes it failed', async () => {
  const { api, session, decodes } = fixture();
  const close = api.openEditorSession({});
  await settle();
  close();
  decodes.shift().resolve();
  await settle();
  assert.equal(session.sessionPhase.value.kind, 'closed', 'a closed session stays closed when its decode arrives');

  const closeAgain = api.openEditorSession({});
  await settle();
  closeAgain();
  decodes.shift().reject(new Error('too late'));
  await settle();
  assert.equal(session.sessionPhase.value.kind, 'closed', 'and when its decode fails');
});

test('a project that is being reset to new is discarding: it is saved once, as new, and nothing saves over it', async () => {
  const { api, session, written, closeRequests, decodes } = fixture();
  const close = api.openEditorSession({ project });
  await settle();
  decodes.shift().resolve();
  await settle();
  assert.deepEqual(session.sessionPhase.value, { kind: 'ready' });

  await api.resetProjectToNew();
  assert.equal(session.sessionPhase.value.kind, 'discarding');
  assert.equal(written.projects.length, 1, 'the new project was written');
  assert.deepEqual(written.projects[0].recipe, { adjustments: {}, appliedActions: [] });
  assert.equal(closeRequests(), 1, 'the editor was asked to close');

  await api.saveOpenProject();
  close();
  assert.equal(written.projects.length, 1, 'the save that runs when the editor closes did not write the old edits back');
  assert.equal(session.sessionPhase.value.kind, 'closed');
});

test('a project that is reset to new while it is still loading stays the new one when the late photo arrives', async () => {
  const { api, projectSession, written, closeRequests, decodes } = fixture();
  const close = api.openEditorSession({ project });
  await settle();

  await api.resetProjectToNew();
  assert.equal(written.projects.length, 1, 'the new project was written even though the photo had not loaded');
  assert.equal(closeRequests(), 1, 'the editor was asked to close');
  const fresh = written.projects[0];
  assert.equal(projectSession.openProject.value, fresh);

  decodes.shift()?.resolve();
  await settle();
  assert.equal(projectSession.openProject.value, fresh, 'the photo that loads late does not put the old project back');
  // The editor is not closed here: the load that ends after a reset still moves the phase to ready, which is the session phase's to settle.
  void close;
});
