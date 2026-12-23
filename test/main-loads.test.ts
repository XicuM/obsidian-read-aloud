// The bundled main.js must load with only what Obsidian provides, and the
// committed one must be what the source builds to (as the release checks).
import test from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { root, build, loadBundle, obsidianStub } from './bundle.ts';

test('main.js builds and exports the plugin class', () => {
  const obsidian = obsidianStub();
  const bundle = loadBundle<{ default: new (...args: unknown[]) => unknown }>(obsidian);
  const ReadAloud = bundle.default;
  assert.strictEqual(typeof ReadAloud, 'function');
  assert.ok(ReadAloud.prototype instanceof (obsidian.Plugin as new () => unknown));
});

test('the committed main.js is up to date with the source', () => {
  const { code, dir } = build();
  fs.rmSync(dir, { recursive: true, force: true });
  const committed = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.ok(committed === code, 'main.js is out of date: run `npm run build`');
});

test('preparePiperText adds pauses for em dashes, spaced en dashes, parentheses, and colons', () => {
  const { preparePiperText } = loadBundle<{
    preparePiperText: (text: string) => string;
  }>(obsidianStub());

  // Em dashes (unspaced, spaced, paired)
  assert.strictEqual(preparePiperText('word—word'), 'word, word');
  assert.strictEqual(preparePiperText('word — word'), 'word, word');
  assert.strictEqual(preparePiperText('word—aside—more.'), 'word, aside, more.');

  // Spaced en dashes vs unspaced numeric ranges
  assert.strictEqual(preparePiperText('word – word'), 'word, word');
  assert.strictEqual(preparePiperText('2020–2025'), '2020–2025');

  // Em dashes near punctuation or at start/end
  assert.strictEqual(preparePiperText('Wait—.'), 'Wait.');
  assert.strictEqual(preparePiperText('Wait—'), 'Wait');
  assert.strictEqual(preparePiperText('—Hello'), 'Hello');

  // Parentheses
  assert.strictEqual(preparePiperText('word (aside) more'), 'word, aside, more');
  assert.strictEqual(preparePiperText('word (aside).'), 'word, aside.');
  assert.strictEqual(preparePiperText('(aside) more'), 'aside, more');
  assert.strictEqual(preparePiperText('Title (draft)'), 'Title, draft');
  assert.strictEqual(preparePiperText('Note: (important) detail'), 'Note; important, detail');
  assert.strictEqual(preparePiperText('word; (aside)'), 'word; aside');
  assert.strictEqual(preparePiperText('word (really?) more'), 'word, really? more');

  // Colons
  assert.strictEqual(preparePiperText('Note: hello'), 'Note; hello');
  assert.strictEqual(preparePiperText('Note:'), 'Note.');
  assert.strictEqual(preparePiperText('10:30'), '10:30');
});
