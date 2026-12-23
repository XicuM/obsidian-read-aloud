import test from 'node:test';
import assert from 'node:assert';
import { segment, speakable, blocks } from '../src/segmenter.ts';
import type { Filters } from '../src/segmenter.ts';

const texts = (src: string, opts?: { maxLength?: number; filters?: Filters }) => segment(src, opts).map((s) => s.text);

test('skips front matter, code, math and comments', () => {
  const src = [
    '---', 'tags: [x]', '---',
    'Első bekezdés.', '',
    '```js', 'const a = 1;', '```', '',
    '$$', 'x^2', '$$', '',
    '%%', 'rejtett', '%%', '',
    'Utolsó bekezdés.',
  ].join('\n');
  assert.deepStrictEqual(texts(src), ['Első bekezdés.', 'Utolsó bekezdés.']);
});

test('headings, list items, callouts and table rows are separate blocks', () => {
  const src = [
    '# Cím', '',
    '- első', '- [x] második', '  folytatás', '1. harmadik', '',
    '> [!note] Megjegyzés', '> Szöveg.', '> Még egy sor.', '',
    '| Név | Kor |', '|---|---|', '| Anna | 30 |',
  ].join('\n');
  assert.deepStrictEqual(texts(src), [
    'Cím', 'első', 'második folytatás', 'harmadik',
    'Megjegyzés', 'Szöveg.', 'Még egy sor.', 'Név, Kor', 'Anna, 30',
  ]);
});

test('lines of one paragraph stay together', () => {
  assert.deepStrictEqual(texts('Egy sor\nmásik sor.\n\nÚj bekezdés.'),
    ['Egy sor másik sor.', 'Új bekezdés.']);
});

test('sentences know their paragraph', () => {
  const src = 'Első. Második?\n\nHarmadik!';
  const s = segment(src);
  assert.deepStrictEqual(s.map((x) => src.slice(x.from, x.to)), ['Első.', 'Második?', 'Harmadik!']);
  assert.deepStrictEqual(s.map((x) => src.slice(x.block.from, x.block.to)),
    ['Első. Második?', 'Első. Második?', 'Harmadik!']);
});

test('ranges point at the source text without its Markdown prefix', () => {
  const src = 'Bevezető.\n\n## Második *rész*\n\n- elem';
  const pieces = segment(src);
  assert.deepStrictEqual(pieces.map((p) => src.slice(p.from, p.to)),
    ['Bevezető.', 'Második *rész*', 'elem']);
});

test('Markdown syntax is not spoken', () => {
  assert.strictEqual(
    speakable('**Félkövér** és _dőlt_ [[Jegyzet#Fejezet|alias]] [[Mappa/Másik]] [link](https://x.hu) `kód` #címke ^id1'),
    'Félkövér és dőlt alias Másik link kód címke');
  assert.strictEqual(speakable('Nézd: https://example.com/a?b=1 itt ![[kép.png]]'), 'Nézd: itt');
  assert.strictEqual(speakable('snake_case_nev marad'), 'snake_case_nev marad');
  assert.strictEqual(speakable('---'), '');
});

test('a paragraph is read sentence by sentence', () => {
  const sentence = 'Ez egy mondat, amely körülbelül hatvan karakter hosszú lesz. ';
  const pieces = segment(sentence.repeat(10).trim(), { maxLength: 200 });
  assert.strictEqual(pieces.length, 10);
  for (const p of pieces) assert.strictEqual(p.text, sentence.trim());
});

test('ordinal numbers and abbreviations do not end a sentence', () => {
  const src = ('Tegnap, 2026. szeptember 27-én pl. a 3. fejezetet olvastuk el együtt. ').repeat(6).trim();
  for (const p of segment(src, { maxLength: 150 })) {
    assert.match(p.text, /^Tegnap, 2026\. szeptember.*együtt\.$/);
  }
});

test('an endless sentence is cut at commas, then between words', () => {
  const pieces = segment('szó, '.repeat(200).trim(), { maxLength: 100 });
  assert.ok(pieces.every((p) => p.to - p.from <= 100));
  const words = segment('szó '.repeat(200).trim(), { maxLength: 100 });
  assert.ok(words.every((p) => p.to - p.from <= 100));
  assert.strictEqual(words.map((p) => p.text).join(' ').split(' ').length, 200);
});

test('heading closers, HTML entities, emoji and footnote marks are not spoken', () => {
  assert.deepStrictEqual(texts('## Cím ##'), ['Cím']);
  assert.strictEqual(speakable('Tom &amp; Jerry&nbsp;és &lt;b&gt; &#8211; &#x41;'), 'Tom & Jerry és <b> – A');
  assert.strictEqual(speakable('Kész ✅ és 😀 jó 🇭🇺'), 'Kész és jó');
  assert.deepStrictEqual(texts('Szöveg.[^1]\n\n[^1]: A lábjegyzet.'), ['Szöveg.', 'A lábjegyzet.']);
});

test('comments, links, code and math are never cut, so hidden text stays hidden', () => {
  assert.deepStrictEqual(texts('Látható. %%Titkos. Ne olvasd.%% Tovább.'), ['Látható.', 'Tovább.']);
  assert.deepStrictEqual(texts('Lásd [Mi ez? Útmutató](https://x.y/z) most.'), ['Lásd Mi ez? Útmutató most.']);
  assert.deepStrictEqual(texts('Link [[Jegyzet. Kettő|Alias]] vége. `kód. Kód` és $a. B$ vége.'),
    ['Link Alias vége.', 'kód. Kód és a. B vége.']);
});

test('block filters leave out headings, tables, footnotes, quotes and callouts', () => {
  const src = [
    '# Cím', '',
    'Szöveg.', '',
    '> [!note] Megjegyzés', '',
    '> Idézet.', '',
    '| a | b |', '',
    'Szöveg.[^1]', '',
    '[^1]: Lábjegyzet.',
  ].join('\n');
  assert.deepStrictEqual(texts(src),
    ['Cím', 'Szöveg.', 'Megjegyzés', 'Idézet.', 'a, b', 'Szöveg.', 'Lábjegyzet.']);
  assert.deepStrictEqual(texts(src, { filters: {
    skipHeadings: true, skipFootnotes: true, skipTables: true, skipBlockquotes: true, skipCallouts: true,
  } }), ['Szöveg.', 'Szöveg.']);
});

test('each block filter skips only its own kind of block', () => {
  const src = [
    '# Cím', '',
    '> [!note] Megjegyzés', '',
    '> Idézet.', '',
    '| a | b |', '',
    'Szöveg.[^1]', '',
    '[^1]: Lábjegyzet.',
  ].join('\n');
  assert.deepStrictEqual(texts(src, { filters: { skipHeadings: true } }),
    ['Megjegyzés', 'Idézet.', 'a, b', 'Szöveg.', 'Lábjegyzet.']);
  assert.deepStrictEqual(texts(src, { filters: { skipTables: true } }),
    ['Cím', 'Megjegyzés', 'Idézet.', 'Szöveg.', 'Lábjegyzet.']);
  assert.deepStrictEqual(texts(src, { filters: { skipBlockquotes: true } }),
    ['Cím', 'Megjegyzés', 'a, b', 'Szöveg.', 'Lábjegyzet.']);
  assert.deepStrictEqual(texts(src, { filters: { skipCallouts: true } }),
    ['Cím', 'Idézet.', 'a, b', 'Szöveg.', 'Lábjegyzet.']);
  assert.deepStrictEqual(texts(src, { filters: { skipFootnotes: true } }),
    ['Cím', 'Megjegyzés', 'Idézet.', 'a, b', 'Szöveg.']);
});

test('footnote definitions form blocks of their own, skipped only when told to', () => {
  assert.deepStrictEqual(texts('Szöveg.[^1]\n\n[^1]: A lábjegyzet.'), ['Szöveg.', 'A lábjegyzet.']);
  assert.deepStrictEqual(texts('Szöveg.[^1]\n\n[^1]: A lábjegyzet.', { filters: { skipFootnotes: true } }),
    ['Szöveg.']);
});

test('a footnote definition spanning lines is one block, detected by its [^id]: first line', () => {
  const src = [
    'Szöveg.[^1]', '',
    '[^1]: Első sora a lábjegyzetnek.',
    'Második sora is hozzá tartozik.', '',
    'Vége.',
  ].join('\n');
  const footnotes = blocks(src).filter((b) => b.kind === 'footnote');
  assert.strictEqual(footnotes.length, 1);
  assert.strictEqual(src.slice(footnotes[0].from, footnotes[0].to),
    '[^1]: Első sora a lábjegyzetnek.\nMásodik sora is hozzá tartozik.');
  assert.deepStrictEqual(texts(src),
    ['Szöveg.', 'Első sora a lábjegyzetnek.', 'Második sora is hozzá tartozik.', 'Vége.']);
  assert.deepStrictEqual(texts(src, { filters: { skipFootnotes: true } }), ['Szöveg.', 'Vége.']);
});

test('inline filters leave out code, math and tags', () => {
  const src = 'Kód `x+1` és math $a+b$ valamint #cimke itt.';
  assert.deepStrictEqual(texts(src), ['Kód x+1 és math a+b valamint cimke itt.']);
  assert.deepStrictEqual(texts(src, { filters: { skipInlineCode: true, skipInlineMath: true, skipTags: true } }),
    ['Kód és math valamint itt.']);
});

test('each inline filter skips only its own span', () => {
  const src = 'Kód `x+1` és math $a+b$ valamint #cimke itt.';
  assert.deepStrictEqual(texts(src, { filters: { skipInlineCode: true } }),
    ['Kód és math a+b valamint cimke itt.']);
  assert.deepStrictEqual(texts(src, { filters: { skipInlineMath: true } }),
    ['Kód x+1 és math valamint cimke itt.']);
  assert.deepStrictEqual(texts(src, { filters: { skipTags: true } }),
    ['Kód x+1 és math a+b valamint itt.']);
  // skipTags does not touch block ids (^id), which are always left out
  assert.deepStrictEqual(texts('Vég ^id1', { filters: { skipTags: true } }), ['Vég']);
});

test('a too long sentence is paused at semicolons and colons as well', () => {
  assert.deepStrictEqual(texts('alma, körte; szilva: barack.', { maxLength: 9 }),
    ['alma,', 'körte;', 'szilva:', 'barack.']);
});

test('a too long sentence splits on unspaced em dashes but not numeric en-dash ranges', () => {
  assert.deepStrictEqual(texts('first—second—third.', { maxLength: 10 }),
    ['first—', 'second—', 'third.']);
  assert.deepStrictEqual(texts('2020–2025 nextword', { maxLength: 12 }),
    ['2020–2025', 'nextword']);
});

test('Chinese and Japanese sentences, and text without spaces', () => {
  assert.deepStrictEqual(texts('这是第一句。这是第二句！'), ['这是第一句。', '这是第二句！']);
  const long = segment('没有空格也没有标点'.repeat(40), { maxLength: 120 });
  assert.ok(long.length >= 3 && long.every((p) => p.to - p.from <= 120));
});

test('a big paragraph is cut quickly', () => {
  const start = Date.now();
  segment('Ez egy mondat 123. Másik mondat. '.repeat(3000));
  assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms`);
});
