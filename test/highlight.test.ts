import test from 'node:test';
import assert from 'node:assert';
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { readingField, setReadingForTest } from '../src/highlight.ts';
import { must } from './must.ts';

test('the highlight follows edits made before and inside it', () => {
  let state = EditorState.create({ doc: 'Első bekezdés.\n\nMásodik bekezdés.', extensions: [readingField] });
  assert.strictEqual(state.field(readingField).range, null);
  assert.strictEqual(state.field(readingField).deco, Decoration.none);

  state = state.update({ effects: setReadingForTest({ from: 16, to: 33, block: { from: 16, to: 33 } }) }).state;
  assert.deepStrictEqual(state.field(readingField).range, { from: 16, to: 33, block: { from: 16, to: 33 } });
  assert.strictEqual(state.field(readingField).deco, Decoration.none);

  state = state.update({ changes: { from: 0, insert: 'Új. ' } }).state;
  assert.deepStrictEqual(state.field(readingField).range, { from: 20, to: 37, block: { from: 20, to: 37 } });
  assert.strictEqual(state.sliceDoc(20, 37), 'Második bekezdés.');
  assert.strictEqual(state.field(readingField).deco, Decoration.none);

  state = state.update({ changes: { from: 28, insert: 'szép ' } }).state;
  const { from, to } = must(state.field(readingField).range);
  assert.strictEqual(state.sliceDoc(from, to), 'Második szép bekezdés.');
  assert.strictEqual(state.field(readingField).deco, Decoration.none);

  state = state.update({ effects: setReadingForTest(null) }).state;
  assert.strictEqual(state.field(readingField).range, null);
  assert.strictEqual(state.field(readingField).deco, Decoration.none);
});

test('the field provides Decoration.none, so the editor itself is never marked', () => {
  /** True while the decorations the field gives the editor are all Decoration.none. */
  const unmarked = (state: EditorState) =>
    state.facet(EditorView.decorations)
      .every((entry) => typeof entry === 'function' || entry === Decoration.none);

  let state = EditorState.create({ doc: 'Első bekezdés.\n\nMásodik bekezdés.', extensions: [readingField] });
  assert.ok(unmarked(state));

  state = state.update({ effects: setReadingForTest({ from: 16, to: 33, block: { from: 16, to: 33 } }) }).state;
  assert.deepStrictEqual(state.field(readingField).range, { from: 16, to: 33, block: { from: 16, to: 33 } });
  assert.ok(unmarked(state));   // the range is tracked, but nothing is marked in the editor

  state = state.update({ changes: { from: 0, insert: 'Új. ' } }).state;
  assert.deepStrictEqual(state.field(readingField).range, { from: 20, to: 37, block: { from: 20, to: 37 } });
  assert.ok(unmarked(state));

  state = state.update({ effects: setReadingForTest(null) }).state;
  assert.strictEqual(state.field(readingField).range, null);
  assert.ok(unmarked(state));
});
