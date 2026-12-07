const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require(
  require.resolve('@babel/core', {
    paths: [path.dirname(require.resolve('@react-native/babel-preset'))],
  }),
);

/** The logger every file writes to. A test does not read the log, so it is silent unless a test passes its own in `modules`. */
const quietLog = new Proxy({}, { get: () => () => undefined });

/**
 * Loads one TypeScript file of `src` with its real code and stand-ins for everything it imports: an import that is not in
 * `modules` fails the test, so a new import has to be dealt with. `globals` are the names the code reads without importing.
 */
function loadTs(file, modules, globals = {}) {
  const filename = path.join(__dirname, '..', 'src', file);
  const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    presets: ['module:@react-native/babel-preset'],
  });
  const loaded = { exports: {} };
  const names = Object.keys(globals);
  vm.runInThisContext(`(function (module, exports, require, ${names.join(', ')}) {${code}
})`)(
    loaded,
    loaded.exports,
    specifier => {
      // Babel's own helpers are real; every other import must be one of the stand-ins.
      if (specifier.startsWith('@babel/runtime/helpers/')) return require(specifier);
      if (specifier === '@/src/lib/log' && !(specifier in modules)) return quietLog;
      assert.ok(specifier in modules, `${file} imports ${specifier}, which has no stand-in`);
      return modules[specifier];
    },
    ...names.map(name => globals[name]),
  );
  return loaded.exports;
}

/** Stands in for anything the sections import that is not a section: it can be called, built, read and turned into text, and does nothing. */
const anything = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});

/**
 * Loads the app's edit sections as they are, with every control and its assistant phrases: the files of `src/lib/project/edit-sections` are their
 * real code, and so are `REAL`, the plain data and arithmetic that the controls' `fromText` reads (the crop shapes, the title bars' words).
 * Everything else they import is a stand-in, because only the controls are read, never run.
 */
const REAL = ['@/src/lib/project/edit-sections', '@/src/lib/tools/crop', '@/src/effects/stripe-overlay', '@/src/lib/utils/clamp'];

function editSections() {
  const loaded = new Map();
  const load = specifier => {
    const file = path.join(__dirname, '..', 'src', specifier.replace(/^@\/src\//, ''));
    const filename = fs.existsSync(`${file}.ts`) ? `${file}.ts` : path.join(file, 'index.ts');
    if (loaded.has(filename)) return loaded.get(filename).exports;
    const module = { exports: {} };
    loaded.set(filename, module);
    const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
      filename,
      babelrc: false,
      configFile: false,
      presets: ['module:@react-native/babel-preset'],
    });
    vm.runInThisContext(`(function (module, exports, require) {${code}\n})`)(module, module.exports, imported =>
      imported.startsWith('@babel/runtime/helpers/')
        ? require(imported)
        : REAL.some(real => imported.startsWith(real))
          ? load(imported)
          : anything,
    );
    return module.exports;
  };
  return load('@/src/lib/project/edit-sections').EDIT_SECTIONS;
}

module.exports = { loadTs, quietLog, editSections, anything };
