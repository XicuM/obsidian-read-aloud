// The settings are declared for Obsidian 1.13's settings API; this checks the
// declarations against a stand-in for Obsidian, in each state of calibre.
import test from 'node:test';
import assert from 'node:assert';
import type { SettingDefinitionItem } from 'obsidian';
import type { ReadAloudSettingTab, EngineState, ReadAloudSettings } from '../src/main.ts';
import type { Voice } from '../src/voices.ts';
import { loadBundle, obsidianStub } from './bundle.ts';
import { must } from './must.ts';

class PluginSettingTab {
  app: unknown;
  plugin: { settings: Record<string, unknown> };
  updates = 0;
  constructor(app: unknown, plugin: { settings: Record<string, unknown> }) {
    this.app = app;
    this.plugin = plugin;
  }
  getControlValue(key: string): unknown { return this.plugin.settings[key]; }
  update(): void { this.updates++; }
  hide(): void {}
}

const { ReadAloudSettingTab: Tab, DEFAULT_SETTINGS } = loadBundle<{
  ReadAloudSettingTab: typeof ReadAloudSettingTab;
  DEFAULT_SETTINGS: ReadAloudSettings;
}>(obsidianStub({ PluginSettingTab }));

function tab(engine: EngineState | null, settings: Partial<ReadAloudSettings> = {}): ReadAloudSettingTab {
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    calibre: () => ({ label: '/opt/calibre' }),
    edgeVoice(this: { settings: ReadAloudSettings }) { return this.settings.edgeVoice || 'hu-HU-NoemiNeural'; },
  };
  // The stand-in plugin has only what the settings tab uses.
  const t = new Tab({} as never, plugin as never);
  if (engine) t.engine = engine;
  return t;
}

/** A setting row, as the tests look at it. */
interface Row {
  name?: string;
  heading: string;
  control?: { key: string; type?: string; defaultValue?: unknown; options?: Record<string, string> };
  action?: unknown;
  render?: unknown;
}

/** Every setting row, flattened, with its group heading. */
function rows(defs: SettingDefinitionItem[], heading = ''): Row[] {
  return defs.flatMap((d): Row[] => {
    if ('type' in d && (d.type === 'group' || d.type === 'list')) {
      return rows((d.items ?? []) as SettingDefinitionItem[], d.heading ?? '');
    }
    return [{ ...(d as Omit<Row, 'heading'>), heading }];
  });
}

const voicesList: Voice[] = [
  { key: 'hu_HU-anna-medium', lang: 'hu_HU', name: 'anna', quality: 'medium', installed: true },
  { key: 'en_US-amy-low', lang: 'en_US', name: 'amy', quality: 'low', installed: false },
];
const info = { calibre: '9.15.0', voicesDir: '/v' };

const states: [string, EngineState | null][] = [
  ['checking', null],
  ['error', { status: 'error', error: 'calibre was not found.' }],
  ['no voice', { status: 'ok', info, dir: '/v', voices: [{ ...must(voicesList[1]) }] }],
  ['ready', { status: 'ok', info, dir: '/v', voices: voicesList }],
];

for (const [state, engine] of states) {
  test(`settings declarations are well formed while ${state}`, () => {
    const all = rows(tab(engine).getSettingDefinitions());
    for (const r of all) {
      assert.ok(r.name, 'every row has a name, for search');
      const kinds = [r.control, r.action, r.render].filter((k) => k !== undefined);
      assert.ok(kinds.length <= 1, `${r.name}: one of control, action, render`);
      if (r.control) assert.ok(r.control.key in DEFAULT_SETTINGS, `${r.name}: ${r.control.key} is a setting`);
    }
    // The groups are always there, so the search finds them.
    const headings = new Set(all.map((r) => r.heading));
    for (const h of ['Speech engine', 'Voice', 'Download voices', 'Reading', 'Filters', 'Advanced']) assert.ok(headings.has(h), h);
    assert.ok(all.some((r) => r.name === 'Speed'));
    for (const key of ['skipTables', 'skipFootnotes', 'skipHeadings', 'skipBlockquotes', 'skipCallouts', 'skipInlineCode', 'skipInlineMath', 'skipTags']) {
      assert.ok(all.some((r) => r.control?.key === key), key);
    }
  });
}

test('the voice setting offers the installed voices, and shows the one read with', () => {
  const t = tab({ status: 'ok', info, dir: '/v', voices: voicesList });
  const voice = must(rows(t.getSettingDefinitions()).find((r) => r.control?.key === 'voice'));
  assert.deepStrictEqual(Object.keys(must(voice.control?.options)), ['hu_HU-anna-medium']);
  assert.strictEqual(t.getControlValue('voice'), 'hu_HU-anna-medium');   // none chosen yet
  assert.strictEqual(t.getControlValue('speed'), 1);
});

test('a changed setting is saved, trimmed', async () => {
  const t = tab(null);
  let saved = 0;
  let forgot = 0;
  t.plugin.saveSettings = async () => { saved++; };
  t.plugin.forgetCalibre = () => { forgot++; };
  await t.setControlValue('calibreDebug', '  /opt/calibre  ');
  assert.strictEqual(t.plugin.settings.calibreDebug, '/opt/calibre');
  assert.deepStrictEqual([saved, forgot], [1, 1]);
});

test('the Filters group declares every filter as a toggle, in order, with its default value', () => {
  const t = tab(null);
  const groups: string[] = [];
  for (const d of t.getSettingDefinitions()) {
    if ('type' in d && d.type === 'group') groups.push(d.heading ?? '');
  }
  assert.deepStrictEqual(groups, ['Speech engine', 'Voice', 'Download voices', 'Reading', 'Filters', 'Advanced']);

  const filterRows = rows(t.getSettingDefinitions()).filter((r) => r.heading === 'Filters');
  const expected = ['skipTables', 'skipFootnotes', 'skipHeadings', 'skipBlockquotes',
    'skipCallouts', 'skipInlineCode', 'skipInlineMath', 'skipTags'];
  assert.deepStrictEqual(filterRows.map((r) => r.control?.key), expected);
  for (const r of filterRows) {
    const control = must(r.control);
    assert.strictEqual(control.type, 'toggle', r.name);
    assert.strictEqual(control.defaultValue, DEFAULT_SETTINGS[control.key as keyof ReadAloudSettings], r.name);
  }
});

test('Piper is the engine unless Edge is chosen', () => {
  assert.strictEqual(DEFAULT_SETTINGS.engine, 'piper');
  const all = rows(tab(null).getSettingDefinitions());
  const engine = must(all.find((r) => r.control?.key === 'engine'));
  assert.deepStrictEqual(Object.keys(must(engine.control?.options)), ['piper', 'edge']);
  assert.ok(all.some((r) => r.name === 'calibre with Piper'));
  assert.ok(!all.some((r) => r.control?.key === 'edgeVoice'));
});

for (const state of ['checking', 'error', 'ok'] as const) {
  test(`with Edge, its voices are offered and nothing of calibre's but the advanced paths (${state})`, () => {
    const t = tab(null, { engine: 'edge' });
    if (state === 'error') t.edgeState = { status: 'error', error: 'offline' };
    if (state === 'ok') {
      t.edgeState = { status: 'ok', voices: [
        { name: 'de-DE-KatjaNeural', locale: 'de-DE', gender: 'Female' },
        { name: 'hu-HU-TamasNeural', locale: 'hu-HU', gender: 'Male' },
        { name: 'hu-HU-NoemiNeural', locale: 'hu-HU', gender: 'Female' },
      ] };
    }
    const all = rows(t.getSettingDefinitions());
    for (const r of all) {
      assert.ok(r.name, 'every row has a name, for search');
      const kinds = [r.control, r.action, r.render].filter((k) => k !== undefined);
      assert.ok(kinds.length <= 1, `${r.name}: one of control, action, render`);
      if (r.control) assert.ok(r.control.key in DEFAULT_SETTINGS, `${r.name}: ${r.control.key} is a setting`);
    }
    const headings = new Set(all.map((r) => r.heading));
    for (const h of ['Speech engine', 'Voice', 'Reading', 'Filters', 'Advanced']) assert.ok(headings.has(h), h);
    assert.ok(!headings.has('Download voices'));
    assert.ok(all.some((r) => r.name === 'Microsoft Edge voices'));
    assert.ok(all.some((r) => r.name === 'Listen to this voice'));
    assert.ok(all.some((r) => r.name === 'Speed'));
    const voice = must(all.find((r) => r.control?.key === 'edgeVoice'));
    const keys = Object.keys(must(voice.control?.options));
    assert.ok(keys.includes('hu-HU-NoemiNeural') && keys.includes('hu-HU-TamasNeural'), keys.join());
    assert.strictEqual(t.getControlValue('edgeVoice'), 'hu-HU-NoemiNeural');
  });
}

test('changing the engine stops reading and redraws the settings', async () => {
  const t = tab(null);
  let changed = 0;
  t.plugin.saveSettings = async () => {};
  t.plugin.engineChanged = () => { changed++; };
  const before = (t as unknown as { updates: number }).updates;
  await t.setControlValue('engine', 'edge');
  assert.strictEqual(t.plugin.settings.engine, 'edge');
  assert.strictEqual(changed, 1);
  assert.strictEqual((t as unknown as { updates: number }).updates, before + 1);
});

test('the filter toggles default to skipping noise, and to reading the rest', () => {
  assert.strictEqual(DEFAULT_SETTINGS.skipTables, true);
  assert.strictEqual(DEFAULT_SETTINGS.skipFootnotes, true);
  assert.strictEqual(DEFAULT_SETTINGS.skipTags, true);
  assert.strictEqual(DEFAULT_SETTINGS.skipHeadings, false);
  assert.strictEqual(DEFAULT_SETTINGS.skipBlockquotes, false);
  assert.strictEqual(DEFAULT_SETTINGS.skipCallouts, false);
  assert.strictEqual(DEFAULT_SETTINGS.skipInlineCode, false);
  assert.strictEqual(DEFAULT_SETTINGS.skipInlineMath, false);
});
