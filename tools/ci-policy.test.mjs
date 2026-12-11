import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  canSkipEditedBuild,
  changedPaths,
  docsOnly,
  needsPython,
  needsWheels,
  needsWindowsBinding,
  plan,
  runCommand,
  verifyResults,
} from './ci-policy.mjs';

const pullRequest = (action, changes = {}, base = 'dev') => ({
  action,
  changes,
  pull_request: { base: { sha: 'base', ref: base }, head: { sha: 'head' } },
});

test('only explicit prose and metadata paths skip builds', () => {
  assert(docsOnly(['README.md', 'docs/guide.md']));
  assert(docsOnly(['NOTICE', '.github/CODEOWNERS', '.github/dependabot.yml']));
  for (const files of [
    [],
    ['grammar.js'],
    ['README.md', 'package.json'],
    ['test/fixtures/README.md'],
    ['test/corpus/errors.txt'],
    ['.github/workflows/verify.yml'],
    ['LICENSE'],
    ['.editorconfig'],
    ['.gitattributes'],
  ]) {
    assert(!docsOnly(files), files.join(', '));
  }
});

test('the Windows binding job runs for changes it can see differently', () => {
  for (const path of [
    'bindings/node/index.js',
    'bindings/node/binding.cc',
    'binding.gyp',
    'package.json',
    'package-lock.json',
    'src/scanner.c',
    'src/tree_sitter/alloc.h',
    '.gitattributes',
    '.nvmrc',
    '.github/workflows/verify.yml',
  ]) {
    assert(needsWindowsBinding([path]), path);
  }
  assert(!needsWindowsBinding(['README.md', 'grammar.js', 'src/parser.c', 'bindings/rust/lib.rs']));
});

test('the Python job runs for what the package builds, ships, or tests against', () => {
  for (const path of [
    'bindings/python/tree_sitter_vb_net/binding.c',
    'bindings/python/tests/test_binding.py',
    'pyproject.toml',
    'setup.py',
    'src/parser.c',
    'src/scanner.c',
    'queries/tags.scm',
    'test/fixtures/winforms-form.vb',
    '.github/workflows/verify.yml',
  ]) {
    assert(needsPython([path]), path);
  }
  assert(
    !needsPython(['README.md', 'grammar.js', 'bindings/node/index.js', 'test/corpus/errors.txt']),
  );
});

test('wheels build when the Python build changes and on every promotion', () => {
  for (const path of [
    'pyproject.toml',
    'setup.py',
    'bindings/python/tree_sitter_vb_net/binding.c',
    '.github/workflows/verify.yml',
    '.github/workflows/release.yml',
  ]) {
    assert(needsWheels([path], 'dev'), path);
  }
  assert(
    !needsWheels(['src/parser.c', 'bindings/python/tests/test_binding.py', 'README.md'], 'dev'),
  );
  assert(needsWheels(['src/parser.c'], 'main'));
});

test('renames include the removed source path when classifying prose', () => {
  const files = changedPaths('base', 'head', (command, args) => {
    assert.equal(command, 'git');
    assert.deepEqual(args, ['diff', '--no-renames', '--name-only', '-z', 'base...head']);
    return 'docs/grammar.md\0grammar.js\0';
  });
  assert.deepEqual(files, ['docs/grammar.md', 'grammar.js']);
  assert(!docsOnly(files));
});

test('only an edit of an already verified head skips the build', () => {
  assert(canSkipEditedBuild(pullRequest('edited'), true));
  assert(!canSkipEditedBuild(pullRequest('edited'), false));
  assert(!canSkipEditedBuild(pullRequest('edited', { base: { ref: {} } }), true));
  assert(!canSkipEditedBuild(pullRequest('synchronize'), true));
});

const prose = () => ['README.md'];
const grammar = () => ['grammar.js'];
const parser = () => ['grammar.js', 'src/parser.c'];
const wheel = () => ['setup.py'];
const everything = { build: true, windows: true, python: true, wheels: false };
const nothing = { build: false, windows: false, python: false, wheels: false };

test('the plan narrows pull requests only', () => {
  assert.deepEqual(plan('push', {}, false, prose), everything);
  assert.deepEqual(plan('workflow_dispatch', {}, false, prose), everything);
  assert.deepEqual(
    plan('pull_request', pullRequest('edited', { base: {} }), true, prose),
    everything,
  );
  assert.deepEqual(plan('pull_request', pullRequest('edited', { base: {} }, 'main'), true, prose), {
    ...everything,
    wheels: true,
  });
  assert.deepEqual(plan('pull_request', pullRequest('opened'), false, prose), nothing);
  assert.deepEqual(plan('pull_request', pullRequest('opened', {}, 'main'), false, prose), nothing);
  assert.deepEqual(plan('pull_request', pullRequest('opened'), false, grammar), {
    build: true,
    windows: false,
    python: false,
    wheels: false,
  });
  assert.deepEqual(plan('pull_request', pullRequest('opened'), false, parser), {
    build: true,
    windows: false,
    python: true,
    wheels: false,
  });
  assert.deepEqual(plan('pull_request', pullRequest('opened'), false, wheel), {
    build: true,
    windows: false,
    python: true,
    wheels: true,
  });
  assert.deepEqual(plan('pull_request', pullRequest('opened', {}, 'main'), false, parser), {
    build: true,
    windows: false,
    python: true,
    wheels: true,
  });
  assert.deepEqual(plan('pull_request', pullRequest('edited'), false, grammar), {
    build: true,
    windows: false,
    python: false,
    wheels: false,
  });
  assert.deepEqual(plan('pull_request', pullRequest('edited'), true, grammar), nothing);
});

const JOBS = [
  'changes',
  'verify',
  'node-binding',
  'python-binding',
  'python-wheels',
  'secret-scanning',
  'pr-title',
  'workflow-meta',
];

function results(build, eventName, python = build, wheels = 'false') {
  return Object.fromEntries(
    JOBS.map((job) => {
      const skipped =
        (job === 'pr-title' && eventName !== 'pull_request') ||
        (['verify', 'node-binding', 'python-binding'].includes(job) && build === 'false') ||
        (job === 'python-binding' && python === 'false') ||
        (job === 'python-wheels' && wheels !== 'true');
      return [
        job,
        {
          result: skipped ? 'skipped' : 'success',
          outputs: job === 'changes' ? { build, python, wheels } : {},
        },
      ];
    }),
  );
}

test('the aggregate accepts only planned skips', () => {
  for (const eventName of ['pull_request', 'push', 'workflow_dispatch']) {
    for (const [build, python, wheels] of [
      ['true', 'true', 'true'],
      ['true', 'true', 'false'],
      ['true', 'false', 'false'],
      ['false', 'false', 'false'],
    ]) {
      const valid = results(build, eventName, python, wheels);
      verifyResults(valid, eventName);
      for (const job of Object.keys(valid)) {
        for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
          if (valid[job].result === result) continue;
          assert.throws(() =>
            verifyResults({ ...valid, [job]: { ...valid[job], result } }, eventName),
          );
        }
      }
    }
  }
});

test('a failed changes job cannot pass the aggregate', () => {
  const needs = results('true', 'pull_request');
  needs.changes = { result: 'failure', outputs: {} };
  needs.verify = { result: 'skipped', outputs: {} };
  assert.throws(() => verifyResults(needs, 'pull_request'), /changes must finish as success/);
});

test('a draft pull request cannot pass the aggregate', () => {
  const needs = results('true', 'pull_request');
  needs.verify = { result: 'skipped', outputs: {} };
  needs['node-binding'] = { result: 'skipped', outputs: {} };
  assert.throws(
    () => verifyResults(needs, 'pull_request', true),
    /Draft pull requests require a full verification run/,
  );
});

test('the changes command writes the job outputs', () => {
  const root = mkdtempSync(join(tmpdir(), 'vbnet-ci-policy-'));
  try {
    const event = join(root, 'event.json');
    const output = join(root, 'output');
    writeFileSync(event, '{}');
    runCommand('changes', {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_EVENT_PATH: event,
      GITHUB_OUTPUT: output,
    });
    assert.equal(
      readFileSync(output, 'utf8'),
      'build=true\nwindows=true\npython=true\nwheels=false\n',
    );
    assert.throws(() => runCommand('nothing', {}), /unknown command/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
