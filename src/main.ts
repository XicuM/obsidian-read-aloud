import {
  Plugin, PluginSettingTab, Notice, MarkdownView, FileSystemAdapter, Modal, MarkdownRenderer,
  Component, setIcon, setTooltip, getLanguage, Menu,
} from 'obsidian';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { segment, speakable } from './segmenter.ts';
import { matchText, keyLength, isKey, foldCase } from './text-match.ts';
import { PiperClient } from './piper-client.ts';
import {
  EdgeClient, BUILT_IN_VOICES, chooseEdgeVoice, edgeVoiceName, fetchEdgeVoices, localeOfVoice,
} from './edge-client.ts';
import type { EdgeVoice } from './edge-client.ts';
import { findCalibre } from './calibre.ts';
import * as voices from './voices.ts';
import { readingField, showReading, readingRange } from './highlight.ts';
import type { App, Setting, SettingDefinitionItem, SettingGroupItem, TFile } from 'obsidian';
import type { EditorView } from '@codemirror/view';
import type { Filters, Sentence } from './segmenter.ts';
import type { TextPoint } from './text-match.ts';
import type { Voice } from './voices.ts';
import type { Calibre } from './calibre.ts';
import type { ErrorInfo, ServerInfo, Catalog } from './piper-client.ts';
import HELP from '../HELP.md';
import SERVER_SOURCE from './piper_server.py';

/** Piper through calibre, on this computer; or Microsoft Edge's online voices. */
export type Engine = 'piper' | 'edge';

export interface ReadAloudSettings {
  engine: Engine;
  edgeVoice: string;
  calibreDebug: string;
  voicesDir: string;
  voice: string;
  speed: number;
  maxLength: number;
  paragraphPause: number;
  follow: boolean;
  skipTables: boolean;
  skipFootnotes: boolean;
  skipHeadings: boolean;
  skipBlockquotes: boolean;
  skipCallouts: boolean;
  skipInlineCode: boolean;
  skipInlineMath: boolean;
  skipTags: boolean;
}

/** A piece of a sentence's audio, as Piper sends it. */
interface Chunk {
  samples: Float32Array;
  rate: number;
}

/** A sentence being synthesized and played. */
interface Track {
  id: number;
  seg: Sentence;
  playing: boolean;
  done: boolean;
  pending: number;
  queued: Chunk[];
  sources: AudioBufferSourceNode[];
  startAt?: number;
  finished?: boolean;
  /** How many seconds of audio it has, once known. */
  duration?: number;
}

/** Reading one note. */
interface Session {
  view: MarkdownView;
  cm: EditorView;
  file: TFile | null;
  current: Track | null;
  next: Track | null;
  paused: boolean;
  loading: boolean;
  /** The Piper .onnx file, or the Edge voice, read with. */
  model: string | null;
  /** The sentences of a selection being read, instead of the note's. */
  customSentences: Sentence[] | null;
}

/** Where reading starts: at the cursor, at the top, in the selection, or in the selection if there is one. */
type StartWhere = 'cursor' | 'start' | 'selection' | 'auto';

/** A word of the sentence being read in reading view, as a range in the page. */
interface PreviewWord {
  range: Range;
  weight: number;
}

/** Where `matchText` found a sentence: a start and an end in the text nodes. */
type MatchFound = NonNullable<ReturnType<typeof matchText>>;

/** The sentence clicked in reading view, and the word in it that was clicked. */
interface SentencePick {
  seg: Sentence;
  word: string | null;
}

/** The words of the sentence marked in reading view, and when each is due. */
interface PreviewWords {
  win: PageWindow;
  words: PreviewWord[];
  totalWeight: number;
  trackId: number | undefined;
}

/** The speed slider, opened from the note's header. */
interface SpeedPopover {
  pop: HTMLElement;
  doc: Document;
  onDown: (ev: PointerEvent) => void;
  onKey: (ev: KeyboardEvent) => void;
}

/** The parts of the two speech clients that reading uses. */
interface Speaker {
  setVoice(model: string, speed: number): void;
  speak(id: number, text: string): void;
}

/** The Edge voice list, as far as it is known. */
export type EdgeVoicesState =
  | { status: 'checking' }
  | { status: 'error'; error: string }
  | { status: 'ok'; voices: EdgeVoice[] };

/** What the speech server said about calibre and the voices. */
export type EngineState =
  | { status: 'checking' }
  | { status: 'error'; error: string }
  | { status: 'ok'; info: ServerInfo; voices: Voice[]; dir: string };

/** A voice's sample playing in the settings. */
interface TestPlayback {
  id: number;
  head: number;
  sources: AudioBufferSourceNode[];
  model: string;
}

/** A block of the reading view, as Obsidian's renderer keeps it (not public API). */
interface PreviewSection {
  lineStart: number;
  lineEnd: number;
  el: HTMLElement;
}

/** The parts of Obsidian used here that are not in its public API. */
interface PreviewInternals {
  renderer: { sections: PreviewSection[] };
}

/** A window with the CSS custom highlight API, which every window of Obsidian has. */
type PageWindow = Window & { CSS: typeof CSS; Highlight: typeof Highlight };

interface SettingInternals {
  setting?: { open(): void; openTabById(id: string): void };
}

/** The message of something thrown. */
function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The CodeMirror view of a Markdown editor (Obsidian's `editor.cm`). */
function editorView(view: MarkdownView): EditorView | null {
  const editor = view.editor as unknown as { cm?: EditorView } | undefined;
  return editor?.cm ?? null;
}

/**
 * The text as Piper reads it best. Piper takes a colon as nothing at all and
 * stumbles over brackets and em dashes, but it knows what a comma, a semicolon
 * and a full stop are: those become the pauses. "10:30" keeps its colon,
 * numeric ranges like "2020–2025" keep their en dash, and ":" at the end of a
 * piece becomes a full stop.
 */
function preparePiperText(text: string): string {
  return text
    .replace(/(?<!\d):\s+/g, '; ')
    .replace(/(?<!\d):$/g, '.')
    .replace(/\s*\(\s*/g, ', ')
    .replace(/\s*\)(?=[.,;:!?])/g, '')
    .replace(/\s*\)\s*/g, ', ')
    .replace(/\s*—(?=[.,;:!?])/g, '')
    .replace(/\s*—\s*/g, ', ')
    .replace(/\s+–\s+/g, ', ')
    .replace(/([.;:!?])\s*,+/g, '$1')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/^,\s*/, '')
    .replace(/,\s*$/, '')
    .trim();
}

const DEFAULT_SETTINGS: ReadAloudSettings = {
  engine: 'piper',    // offline; Edge sends the text to Microsoft, so only if chosen
  edgeVoice: '',      // empty: a voice in the user's language (Noémi for Hungarian)
  calibreDebug: '',   // empty: found automatically
  voicesDir: '',      // empty: calibre's own folder of Piper voices
  voice: '',          // empty: an installed voice in the user's language
  speed: 1.0,
  maxLength: 300,
  paragraphPause: 0.5,
  follow: true,
  skipTables: true,
  skipFootnotes: true,
  skipHeadings: false,
  skipBlockquotes: false,
  skipCallouts: false,
  skipInlineCode: false,
  skipInlineMath: false,
  skipTags: true,
};

/**
 * The user's languages, most preferred first, e.g. ['hu-HU', 'en-US']: the
 * system's, which notes are most likely written in, then Obsidian's own.
 */
function userLocales(): string[] {
  const list = [...(navigator.languages || []), navigator.language || ''];
  list.push(getLanguage());
  return list.filter(Boolean);
}

class ReadAloudPlugin extends Plugin {
  settings: ReadAloudSettings = { ...DEFAULT_SETTINGS };
  session: Session | null = null;
  audio: AudioContext | null = null;
  nextTrackId = 1;
  playhead = 0;
  piper!: PiperClient;
  edge!: EdgeClient;
  edgeVoices: EdgeVoice[] | null = null;
  test: TestPlayback | null = null;
  foundCalibre: Calibre | null | undefined = undefined;
  lastCatalog: Catalog | null = null;
  sentenceCache: { doc: unknown; max: number; filterKey: string; sentences: Sentence[] } | null = null;
  previewWin: PageWindow | null = null;
  /** The words of the sentence being read in reading view, fading one by one. */
  previewWordState: PreviewWords | null = null;
  wordRafId = 0;
  /** Until then, the user scrolls: the page is not scrolled along. */
  manualScrollUntil = 0;
  /** The reading view being read, marked so clicks in it read from there. */
  activePreviewEl: HTMLElement | null = null;
  /** A silent looping sound that keeps the note in the media controls (MPRIS, earbuds). */
  mediaEl: HTMLAudioElement | null = null;
  mediaElUrl: string | null = null;
  speedPopover: SpeedPopover | null = null;
  status!: HTMLElement;
  statusLabel!: HTMLElement;
  pauseButton!: HTMLElement;
  ribbon!: HTMLElement;

  async onload() {
    await this.loadSettings();
    this.session = null;
    this.audio = null;
    this.nextTrackId = 1;

    this.piper = new PiperClient({
      serverSource: SERVER_SOURCE,
      scriptDir: this.pluginDir(),
      onAudio: (id, samples, rate, last) => this.onAudio(id, samples, rate, last),
      onError: (err, info) => this.onSpeechError(err, info),
      isBusy: () => !!this.session,
    });
    this.edge = new EdgeClient({
      decode: async (mp3) => {
        const buffer = await this.audioContext().decodeAudioData(mp3);
        return { samples: buffer.getChannelData(0), rate: buffer.sampleRate };
      },
      onAudio: (id, samples, rate, last) => this.onAudio(id, samples, rate, last),
      onError: (err, info) => this.onSpeechError(err, info),
    });

    this.registerEditorExtension(readingField);

    this.ribbon = this.addRibbonIcon('volume-2', 'Read aloud / pause', () => this.toggle());
    this.buildStatus();
    this.updateStatus();

    this.addCommand({
      id: 'read-from-cursor',
      name: 'Read from the cursor',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return false;
        if (!checking) void this.startInView(view, 'cursor');
        return true;
      },
    });
    this.addCommand({
      id: 'read-note',
      name: 'Read note from the start',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return false;
        if (!checking) void this.startInView(view, 'start');
        return true;
      },
    });
    this.addCommand({
      id: 'read-selection',
      name: 'Read selection aloud',
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const cm = view ? editorView(view) : null;
        if (!view || !cm || !this.getSelectedText(view, cm)) return false;
        if (!checking) void this.startInView(view, 'selection');
        return true;
      },
    });
    this.addCommand({
      id: 'pause-resume',
      name: 'Pause / resume',
      checkCallback: (checking) => {
        if (!this.session) return false;
        if (!checking) this.togglePause();
        return true;
      },
    });
    this.addCommand({
      id: 'stop',
      name: 'Stop reading',
      checkCallback: (checking) => {
        if (!this.session) return false;
        if (!checking) this.stop();
        return true;
      },
    });
    const skipCommand = (id: string, name: string, direction: 1 | -1, by: 'sentence' | 'paragraph') => this.addCommand({
      id,
      name,
      checkCallback: (checking) => {
        if (!this.session) return false;
        if (!checking) this.skip(direction, by);
        return true;
      },
    });
    skipCommand('next-sentence', 'Next sentence', 1, 'sentence');
    skipCommand('previous-sentence', 'Previous sentence', -1, 'sentence');
    skipCommand('next', 'Next paragraph', 1, 'paragraph');
    skipCommand('previous', 'Previous paragraph', -1, 'paragraph');

    this.addCommand({
      id: 'help',
      name: 'Help',
      callback: () => new HelpModal(this.app, this).open(),
    });

    this.registerEvent(this.app.workspace.on('editor-menu', (menu, _editor, info) => {
      if (!(info instanceof MarkdownView)) return;
      const cm = editorView(info);
      if (cm && this.getSelectedText(info, cm)) {
        menu.addItem((item) => item
          .setTitle('Read selection aloud')
          .setIcon('volume-2')
          .onClick(() => { void this.startInView(info, 'selection'); }));
      }
      menu.addItem((item) => item
        .setTitle('Read aloud from here')
        .setIcon('volume-2')
        .onClick(() => { void this.startInView(info, 'cursor'); }));
    }));

    // Reading view has no editor menu: a selection there gets its own menu.
    this.registerDomEvent(document, 'contextmenu', (e) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || view.getMode() !== 'preview') return;
      const previewEl = view.previewMode.containerEl;
      if (!previewEl.contains(target)) return;
      const cm = editorView(view);
      const sel = cm ? this.getSelectedText(view, cm) : '';
      if (!sel) return;
      const ev = e as MouseEvent & { __readingMenu?: Menu };
      if (e.defaultPrevented && !ev.__readingMenu) return;
      const menu = ev.__readingMenu ?? new Menu();
      menu.addItem((item) => item
        .setTitle('Read selection aloud')
        .setIcon('volume-2')
        .onClick(() => { void this.startInView(view, 'selection'); }));
      if (!ev.__readingMenu) {
        e.preventDefault();
        ev.__readingMenu = menu;
        menu.addItem((item) => item
          .setTitle('Copy')
          .setIcon('lucide-copy')
          .setSection('clipboard')
          .onClick(() => { void navigator.clipboard.writeText(sel); }));
        queueMicrotask(() => menu.showAtMouseEvent(e));
      }
    });

    // Clicking a sentence in reading view reads it from there.
    this.registerDomEvent(document, 'click', (e) => this.onPreviewClick(e), true);
    // Scrolling by hand holds the page still for a while.
    this.registerDomEvent(document, 'wheel', (e) => {
      if (!this.session || !(e.target instanceof Node)) return;
      const previewEl = this.session.view.previewMode.containerEl;
      if (previewEl.contains(e.target)) this.manualScrollUntil = Date.now() + 8000;
    }, { passive: true });

    // Reading a note that is closed or replaced in its tab makes no sense.
    this.registerEvent(this.app.workspace.on('layout-change', () => {
      this.checkView();
      this.updateHeaderControls();
    }));
    this.registerEvent(this.app.workspace.on('file-open', () => {
      this.checkView();
      this.updateHeaderControls();
    }));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.updateHeaderControls()));
    // The reading view's word highlights take the theme's accent color.
    this.registerEvent(this.app.workspace.on('css-change', () => this.syncThemeAccent()));
    this.syncThemeAccent();
    this.updateHeaderControls();

    this.addSettingTab(new ReadAloudSettingTab(this.app, this));
  }

  onunload(): void {
    this.closeSpeedPopover();
    this.stop();
    this.piper.stop();
    this.edge.stop();
    if (this.mediaEl) {
      this.mediaEl.pause();
      this.mediaEl.remove();
      this.mediaEl = null;
    }
    if (this.mediaElUrl) {
      URL.revokeObjectURL(this.mediaElUrl);
      this.mediaElUrl = null;
    }
    this.activePreviewEl?.classList.remove('readaloud-active-preview');
    this.activePreviewEl = null;
    if (this.audio) void this.audio.close();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      leaf.view.containerEl.querySelector('.readaloud-header-controls')?.remove();
    }
  }

  pluginDir(): string {
    const adapter = this.app.vault.adapter;
    const base = adapter instanceof FileSystemAdapter ? adapter.getBasePath() : '';
    return path.join(base, this.manifest.dir ?? '');
  }

  /** The audio output, made on first use (and again if it was closed). */
  audioContext(): AudioContext {
    if (!this.audio || this.audio.state === 'closed') this.audio = new AudioContext();
    return this.audio;
  }

  /**
   * A silent sound that loops for ten seconds, for the media controls: the
   * operating system (MPRIS on Linux, the buttons of Bluetooth earbuds) shows
   * and controls what an <audio> element plays, not what an AudioContext does.
   * The real sound keeps going straight to the speakers.
   */
  ensureMediaEl(): HTMLAudioElement {
    if (this.mediaEl) return this.mediaEl;
    const dataLen = 80000;   // ten seconds of 8 kHz, 8-bit mono
    const buf = new ArrayBuffer(44 + dataLen);
    const dv = new DataView(buf);
    const ws = (o: number, str: string): void => {
      for (let i = 0; i < str.length; i++) dv.setUint8(o + i, str.charCodeAt(i));
    };
    ws(0, 'RIFF');
    dv.setUint32(4, 36 + dataLen, true);
    ws(8, 'WAVEfmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 1, true);
    dv.setUint32(24, 8000, true);
    dv.setUint32(28, 8000, true);
    dv.setUint16(32, 1, true);
    dv.setUint16(34, 8, true);
    ws(36, 'data');
    dv.setUint32(40, dataLen, true);
    new Uint8Array(buf, 44).fill(128);   // 128 is silence in 8-bit PCM
    this.mediaElUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    this.mediaEl = document.body.createEl('audio');
    this.mediaEl.setCssProps({ display: 'none' });
    this.mediaEl.src = this.mediaElUrl;
    this.mediaEl.loop = true;
    return this.mediaEl;
  }

  // ------------------------------------------------------------ speech engine

  /**
   * How to run calibre, looked up once: in a Flatpak sandbox every look asks
   * the host. `forgetCalibre` makes the next start look again.
   */
  calibre(): Calibre | null {
    if (this.foundCalibre === undefined) this.foundCalibre = findCalibre(this.settings.calibreDebug);
    return this.foundCalibre;
  }

  forgetCalibre(): void {
    this.foundCalibre = undefined;
  }

  /** Starts the speech server if needed; resolves with its "ready" message. */
  startPiper(): Promise<ServerInfo> {
    return this.piper.ready || this.piper.start(this.calibre());
  }

  /** The voices calibre knows, marked installed or not; starts the server. */
  async catalog(): Promise<Catalog> {
    await this.startPiper();
    this.lastCatalog = await this.piper.catalog(this.settings.voicesDir);
    return this.lastCatalog;
  }

  usingEdge(): boolean {
    return this.settings.engine === 'edge';
  }

  /** The client that speaks with the engine chosen in the settings. */
  speaker(): Speaker {
    return this.usingEdge() ? this.edge : this.piper;
  }

  /** Drops what either engine is still preparing. */
  cancelSpeech(): void {
    this.piper.cancel();
    this.edge.cancel();
  }

  /** The Edge voice to read with: the chosen one, else one in the user's language. */
  edgeVoice(): string {
    return chooseEdgeVoice(this.edgeVoices ?? BUILT_IN_VOICES, this.settings.edgeVoice, userLocales());
  }

  /** The Edge voices: the service's list, loaded once per Obsidian session. */
  async loadEdgeVoices(fresh = false): Promise<EdgeVoice[]> {
    if (!this.edgeVoices || fresh) this.edgeVoices = await fetchEdgeVoices();
    return this.edgeVoices;
  }

  /**
   * What to read with: the Edge voice, or the .onnx file of the Piper voice
   * (null if none is installed).
   */
  async voiceModel(): Promise<string | null> {
    if (this.usingEdge()) return this.edgeVoice();
    const { voices: list, dir } = await this.catalog();
    const key = voices.chooseVoice(list, this.settings.voice, userLocales());
    return key ? path.join(dir, key + '.onnx') : null;
  }

  /** Reads a sample sentence with a voice, for the settings. */
  async testVoice(voice: Voice): Promise<void> {
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    const { dir } = await this.catalog();   // (re)starts the server, and the folder may have changed
    void this.audioContext().resume();
    const model = path.join(dir, voice.key + '.onnx');
    this.test = { id: this.nextTrackId++, head: 0, sources: [], model };
    this.piper.setVoice(model, this.settings.speed);
    this.piper.speak(this.test.id, voices.sampleText(voice));
  }

  /** Reads a sample sentence with an Edge voice, for the settings. */
  testEdgeVoice(name: string): void {
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    void this.audioContext().resume();
    const lang = localeOfVoice(name).replace('-', '_');
    this.test = { id: this.nextTrackId++, head: 0, sources: [], model: name };
    this.edge.setVoice(name, this.settings.speed);
    this.edge.speak(this.test.id, voices.sampleText({ key: name, lang, name, quality: '', installed: true }));
  }

  stopTest(): void {
    if (!this.test) return;
    for (const s of this.test.sources) {
      try { s.stop(); } catch { /* not started */ }
    }
    this.test = null;
    this.cancelSpeech();
  }

  openSettings(): void {
    try {
      const setting = (this.app as unknown as SettingInternals).setting;
      setting?.open();
      setting?.openTabById(this.manifest.id);
    } catch { /* internal API changed */ }
  }

  // ------------------------------------------------------------ starting

  toggle(): void {
    if (this.session) {
      this.togglePause();
      return;
    }
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) {
      new Notice('Open a note to read it aloud.');
      return;
    }
    void this.startInView(view, 'cursor');
  }

  /** Which parts of the Markdown are left out of what is read, from the settings. */
  currentFilters(): Filters {
    return {
      skipTables: this.settings.skipTables,
      skipFootnotes: this.settings.skipFootnotes,
      skipHeadings: this.settings.skipHeadings,
      skipBlockquotes: this.settings.skipBlockquotes,
      skipCallouts: this.settings.skipCallouts,
      skipInlineCode: this.settings.skipInlineCode,
      skipInlineMath: this.settings.skipInlineMath,
      skipTags: this.settings.skipTags,
    };
  }

  /** What is selected in the view, in editing or in reading view, trimmed; '' if nothing is. */
  getSelectedText(view: MarkdownView, cm: EditorView): string {
    if (view.getMode() === 'preview') {
      const sel = view.containerEl.ownerDocument.defaultView?.getSelection();
      const previewEl = view.previewMode.containerEl;
      if (!sel || sel.isCollapsed) return '';
      const anchor = sel.anchorNode;
      if (!anchor || !previewEl.contains(anchor)) return '';
      return sel.toString().trim();
    }
    const { from, to } = cm.state.selection.main;
    if (from === to) return '';
    return cm.state.sliceDoc(from, to).trim();
  }

  async startInView(view: MarkdownView, where: StartWhere, retried = false): Promise<void> {
    const cm = editorView(view);
    if (!cm) {
      new Notice('This view cannot be read aloud.');
      return;
    }
    const selText = where === 'selection' || where === 'auto' ? this.getSelectedText(view, cm) : '';
    const mode: StartWhere = where === 'auto' ? (selText ? 'selection' : 'start') : where;
    let offset = 0;
    if (mode === 'cursor') {
      offset = view.getMode() === 'preview' ? this.previewTopOffset(view, cm) : cm.state.selection.main.head;
    }
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    const filters = this.currentFilters();
    let customSentences: Sentence[] | null = null;
    let seg: Sentence | null = null;
    if (mode === 'selection') {
      if (!selText) {
        new Notice('Select some text to read aloud.');
        return;
      }
      customSentences = segment(selText, { maxLength: this.settings.maxLength, filters });
      // A selection without anything speakable (a table, say, when tables are
      // skipped) is read as plain text rather than not at all.
      if (!customSentences.length) {
        const fallback = speakable(selText, filters);
        if (fallback) {
          customSentences = [{ from: 0, to: selText.length, text: fallback, block: { from: 0, to: selText.length } }];
        }
      }
      seg = customSentences[0] ?? null;
    } else {
      const sentences = segment(cm.state.doc.toString(), { maxLength: this.settings.maxLength, filters });
      seg = sentences.find((p) => p.to > offset) ?? null;
      if (!seg && mode === 'cursor') seg = sentences[0] ?? null;
    }
    if (!seg) {
      new Notice('There is nothing to read in this note.');
      return;
    }

    // `loading` lasts until the first sound: starting calibre and loading the
    // voice takes a few seconds the first time.
    const session: Session = {
      view, cm, file: view.file, customSentences, current: null, next: null, paused: false, loading: true, model: null,
    };
    this.session = session;
    this.updateStatus();

    void this.audioContext().resume();
    this.playhead = 0;

    try {
      session.model = await this.voiceModel();
    } catch (err) {
      if (this.session === session) this.stop();
      if (!this.usingEdge()) this.piper.stop();   // a server that does not answer is started anew next time
      new Notice('Read Aloud could not start: ' + errorText(err)
        + '\n\nSee Settings → Read Aloud and the help there.', 15000);
      console.error('Read Aloud:', err);
      return;
    }
    if (this.session !== session) return;   // stopped while loading
    if (!session.model) {
      this.stop();
      new Notice('No voice is installed yet. Download one in the settings, which open now.', 10000);
      this.openSettings();
      return;
    }
    this.play(session, seg);
    this.watchStart(session, view, where, retried);
  }

  /**
   * A speech server that is alive but silent (stuck after the computer slept,
   * or after calibre was updated) would leave the status on "loading" for
   * ever: if no sound comes in 20 seconds, restart the server and try once more.
   * (Edge gives up on a sentence after 15 seconds by itself, and says why.)
   */
  watchStart(session: Session, view: MarkdownView, where: StartWhere, retried: boolean): void {
    window.setTimeout(() => {
      if (this.session !== session || !session.loading || session.paused) return;
      this.stop();
      this.piper.stop();
      if (retried) {
        new Notice(this.usingEdge()
          ? 'Read Aloud: Microsoft\'s speech service did not answer. Check the internet connection.'
          : 'Read Aloud could not get the speech server to answer. Check calibre in the settings.', 10000);
        return;
      }
      void this.startInView(view, where, true);
    }, 20000);
  }

  /** In reading view, the note offset of the first section on screen. */
  previewTopOffset(view: MarkdownView, cm: EditorView): number {
    try {
      const { renderer } = view.previewMode as unknown as PreviewInternals;
      const top = view.previewMode.containerEl.getBoundingClientRect().top;
      for (const s of renderer.sections) {
        if (s.el.isConnected && s.el.getBoundingClientRect().bottom > top + 10) {
          return cm.state.doc.line(Math.min(s.lineStart + 1, cm.state.doc.lines)).from;
        }
      }
    } catch { /* internal API changed; start from the top */ }
    return 0;
  }

  // ------------------------------------------------------------ sentences

  request(session: Session, seg: Sentence): Track {
    const track: Track = {
      id: this.nextTrackId++, seg, playing: false, done: false, pending: 0, queued: [], sources: [],
    };
    const speaker = this.speaker();
    if (session.model) speaker.setVoice(session.model, this.settings.speed);
    const spoken = this.usingEdge() ? seg.text : preparePiperText(seg.text);
    speaker.speak(track.id, spoken || seg.text);
    return track;
  }

  /** Starts reading the sentence `seg`, using its audio if it was prepared. */
  play(session: Session, seg: Sentence): void {
    let track = session.next;
    session.next = null;
    if (!track || track.seg.text !== seg.text) {
      if (track) this.cancelSpeech();
      track = this.request(session, seg);
    }
    track.seg = seg;
    track.playing = true;
    session.current = track;
    this.highlight(session, seg);
    this.updateStatus();

    // Prepare the following sentence while this one is read.
    const following = this.sentenceAfter(session, seg.to);
    if (following) session.next = this.request(session, following);

    for (const chunk of track.queued) this.schedule(track, chunk);
    track.queued = [];
    this.checkFinished(track);
  }

  /**
   * The sentences of the note as it is now. A document state never changes,
   * so they are only worked out again after an edit.
   */
  sentences(session: Session): Sentence[] {
    if (session.customSentences) return session.customSentences;
    const doc = session.cm.state.doc;
    const max = this.settings.maxLength;
    const filters = this.currentFilters();
    const filterKey = JSON.stringify(filters);
    const cache = this.sentenceCache;
    if (cache && cache.doc === doc && cache.max === max && cache.filterKey === filterKey) return cache.sentences;
    const sentences = segment(doc.toString(), { maxLength: max, filters });
    this.sentenceCache = { doc, max, filterKey, sentences };
    return sentences;
  }

  /** The first sentence starting at or after `offset` in the note as it is now. */
  sentenceAfter(session: Session, offset: number): Sentence | null {
    return this.sentences(session).find((p) => p.from >= offset) ?? null;
  }

  onAudio(id: number, samples: Float32Array, rate: number, last: boolean): void {
    if (this.test && this.test.id === id) {
      this.playTest(this.test, samples, rate);
      return;
    }
    const session = this.session;
    if (!session) return;
    const track = [session.current, session.next].find((t) => t && t.id === id);
    if (!track) return;
    const chunk = { samples, rate };
    if (last) track.done = true;
    if (track.playing) {
      if (session.loading) {
        session.loading = false;
        this.updateStatus();
      }
      this.schedule(track, chunk);
      this.checkFinished(track);
    } else {
      track.queued.push(chunk);
    }
  }

  /** Hands a piece of audio to the speakers, at `at` or right away. */
  playChunk({ samples, rate }: Chunk, at: number): AudioBufferSourceNode {
    const ctx = this.audioContext();
    const buffer = ctx.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(Math.max(ctx.currentTime + 0.03, at));
    return source;
  }

  schedule(track: Track, chunk: Chunk): void {
    if (!chunk.samples.length) return;
    const at = Math.max(this.audioContext().currentTime + 0.03, this.playhead);
    const source = this.playChunk(chunk, at);
    this.playhead = at + chunk.samples.length / chunk.rate;
    track.duration = (track.duration ?? 0) + chunk.samples.length / chunk.rate;
    if (track.startAt === undefined) track.startAt = at;
    track.pending++;
    track.sources.push(source);
    source.onended = () => {
      track.pending--;
      this.checkFinished(track);
    };
  }

  playTest(test: TestPlayback, samples: Float32Array, rate: number): void {
    if (!samples.length) return;
    const at = Math.max(this.audioContext().currentTime + 0.03, test.head);
    test.sources.push(this.playChunk({ samples, rate }, at));
    test.head = at + samples.length / rate;
  }

  checkFinished(track: Track): void {
    const session = this.session;
    if (!session || session.current !== track || !track.done || track.pending > 0) return;
    if (track.finished) return;
    track.finished = true;
    this.advance(session, track);
  }

  advance(session: Session, track: Track): void {
    if (!this.viewAlive()) {
      this.stop();
      return;
    }
    let seg: Sentence | null = null;
    let newBlock = false;
    if (session.customSentences) {
      const idx = session.customSentences.indexOf(track.seg);
      seg = idx >= 0 ? session.customSentences[idx + 1] ?? null : null;
      newBlock = !!seg && seg.block !== track.seg.block;
    } else {
      const range = readingRange(session.cm) ?? track.seg;
      seg = this.sentenceAfter(session, range.to);
      newBlock = !!seg && seg.block.from >= range.block.to;
    }
    if (!seg) {
      this.stop();
      return;
    }
    // Piper pauses after each sentence itself; a new paragraph gets more.
    this.playhead = this.audioContext().currentTime
      + (newBlock ? this.settings.paragraphPause / this.settings.speed : 0);
    this.play(session, seg);
  }

  /**
   * Jumps to the next (+1) or previous (-1) sentence or paragraph. Going back
   * a sentence more than a couple of seconds into one starts it again, like
   * the back button of a player; pressed right after, it goes one further.
   */
  skip(direction: 1 | -1, by: 'sentence' | 'paragraph' = 'sentence'): void {
    const session = this.session;
    const track = session?.current;
    if (!session || !track) return;
    const range = readingRange(session.cm) ?? track.seg;
    const sentences = this.sentences(session);
    let target: Sentence | undefined;
    if (by === 'paragraph') {
      if (direction > 0) {
        target = sentences.find((p) => p.block.from >= range.block.to);
      } else {
        const before = sentences.filter((p) => p.block.to <= range.block.from);
        const block = before.length ? before[before.length - 1].block : range.block;
        target = sentences.find((p) => p.block.from === block.from);
      }
    } else if (direction > 0) {
      target = sentences.find((p) => p.from >= range.to);
    } else {
      const heard = track.startAt === undefined ? 0 : this.audioContext().currentTime - track.startAt;
      const before = sentences.filter((p) => p.to <= range.from);
      target = heard > 2 || !before.length
        ? sentences.find((p) => p.to > range.from)
        : before[before.length - 1];
    }
    if (!target) return;
    this.silence(session);
    this.cancelSpeech();
    session.next = null;
    this.playhead = 0;
    if (session.paused) {
      session.paused = false;
      void this.audioContext().resume();
    }
    this.play(session, target);
  }

  // ------------------------------------------------------------ pause / stop

  togglePause(): void {
    const session = this.session;
    if (!session || !session.current) return;
    session.paused = !session.paused;
    if (session.paused) void this.audioContext().suspend();
    else void this.audioContext().resume();
    this.updateStatus();
  }

  /** Stops the sounds already handed to the speakers. */
  silence(session: Session): void {
    for (const track of [session.current, session.next]) {
      if (!track) continue;
      track.finished = true;
      for (const s of track.sources) {
        s.onended = null;
        try { s.stop(); } catch { /* not started */ }
      }
    }
  }

  stop(): void {
    const session = this.session;
    if (!session) return;
    this.silence(session);
    this.session = null;
    this.cancelSpeech();
    if (this.audio && session.paused) void this.audio.resume();
    try { showReading(session.cm, null, false); } catch { /* editor gone */ }
    this.clearPreviewHighlight();
    this.updateStatus();
  }

  /**
   * An error from the speech server or Edge. Reading stops only for what breaks it:
   * the server crashing, the sentence being read failing, or the voice it
   * reads with failing to load. A voice tried in the settings says so.
   */
  onSpeechError(err: Error, info: ErrorInfo = {}): void {
    console.error('Read Aloud:', err);
    const test = this.test;
    if (test && ((info.id !== undefined && info.id === test.id)
      || (info.voiceFailed && info.model === test.model) || info.crashed)) {
      this.test = null;
      new Notice('Read Aloud: ' + err.message, 10000);
    }
    const session = this.session;
    if (!session) return;
    let fatal = info.crashed === true;
    if (info.id !== undefined) {
      if (session.next && session.next.id === info.id) session.next = null;
      fatal = session.current !== null && session.current.id === info.id;
    } else if (info.voiceFailed) {
      fatal = info.model === session.model;
    }
    if (!fatal) return;
    new Notice('Read Aloud error: ' + err.message, 8000);
    this.stop();
  }

  viewAlive(): boolean {
    const s = this.session;
    if (!s) this.closeSpeedPopover();
    return !!s && s.cm.dom.isConnected && s.view.file === s.file;
  }

  checkView(): void {
    const session = this.session;
    if (!session) return;
    if (!this.viewAlive()) this.stop();
    else if (session.current) this.highlightPreview(session, session.current.seg, false);
  }

  // ------------------------------------------------------------ showing it

  highlight(session: Session, seg: Sentence): void {
    showReading(session.cm, { from: seg.from, to: seg.to, block: seg.block }, false);
    this.highlightPreview(session, seg, this.settings.follow);
  }

  /**
   * In reading view, the editor's highlight is not visible: the sentence is
   * found in the rendered text and its words are marked with CSS custom
   * highlights, which leave the rendered page itself untouched. The word being
   * spoken is the brightest, the ones just before it fade out.
   */
  highlightPreview(session: Session, seg: Sentence, scroll: boolean): void {
    this.clearPreviewHighlight();
    if (session.view.getMode() !== 'preview') return;
    try {
      const doc = session.cm.state.doc;
      const preview = session.view.previewMode;
      const { renderer } = preview as unknown as PreviewInternals;
      const connected = renderer.sections.filter((s) => s.el.isConnected);
      if (!connected.length) return;
      // The note may be in a pop-out window, which has its own document and
      // its own highlights.
      const page = connected[0].el.ownerDocument;
      const win = page.defaultView as PageWindow | null;
      if (!win || !('highlights' in win.CSS)) return;

      // The front matter renders into the first sections, and is not read.
      const collectNodes = (secs: PreviewSection[]): Text[] => {
        const list: Text[] = [];
        for (const s of secs) {
          if (s.el.classList.contains('mod-frontmatter') || s.el.querySelector('.metadata-container')) continue;
          const walker = page.createTreeWalker(s.el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (n.parentElement?.closest('.metadata-container, .frontmatter')) continue;
            list.push(n as Text);
          }
        }
        return list;
      };
      const findInSections = (secs: PreviewSection[], hint: number): { nodes: Text[]; found: MatchFound } | null => {
        const nodes = collectNodes(secs);
        const found = matchText(nodes.map((n) => n.data), seg.text, hint);
        return found ? { nodes, found } : null;
      };

      // First the sections the sentence is in, then, if it was rendered
      // elsewhere (a selection's copy, a callout), the whole note.
      let res: { nodes: Text[]; found: MatchFound } | null = null;
      let matchedConn: PreviewSection[] = [];
      if (!session.customSentences) {
        const range = readingRange(session.cm) ?? seg;
        const first = doc.lineAt(Math.min(range.block.from, doc.length)).number - 1;
        const last = doc.lineAt(Math.min(range.to, doc.length)).number - 1;
        const matched = renderer.sections.filter((s) => s.lineEnd >= first && s.lineStart <= last);
        if (matched.length && scroll && !matched[0].el.isConnected) preview.applyScroll(first);
        matchedConn = matched.filter((s) => s.el.isConnected);
        if (matchedConn.length) {
          // Repeated sentences: the one closest to where it should be.
          let hint = 0;
          if (Number.isFinite(matchedConn[0].lineStart)) {
            const lineNum = Math.min(Math.max(1, matchedConn[0].lineStart + 1), doc.lines);
            const lineFrom = doc.line(lineNum).from;
            if (range.from > lineFrom) {
              hint = keyLength(speakable(doc.sliceString(lineFrom, range.from), this.currentFilters()));
            }
          }
          res = findInSections(matchedConn, hint);
        }
      }
      if (!res) res = findInSections(connected, 0);

      let words: PreviewWord[] = [];
      let totalWeight = 0;
      let scrollEl: HTMLElement | null = null;
      if (res) {
        const { nodes, found } = res;
        // The sentence's characters, each with the text node it came from.
        let full = '';
        const pos: TextPoint[] = [];
        for (let ni = found.start[0]; ni <= found.end[0]; ni++) {
          const data = nodes[ni].data;
          const from = ni === found.start[0] ? found.start[1] : 0;
          const to = ni === found.end[0] ? found.end[1] : data.length;
          for (let oi = from; oi < to; oi++) {
            full += data[oi];
            pos.push([ni, oi]);
          }
        }
        for (const m of full.matchAll(/\S+/g)) {
          const sIdx = m.index;
          const eIdx = sIdx + m[0].length - 1;
          const r = page.createRange();
          r.setStart(nodes[pos[sIdx][0]], pos[sIdx][1]);
          r.setEnd(nodes[pos[eIdx][0]], pos[eIdx][1] + 1);
          // Longer words and the end of a clause take longer to say.
          const w = Math.max(2, m[0].length) + (/[.,;:!?)]$/.test(m[0]) ? 3 : 0);
          totalWeight += w;
          words.push({ range: r, weight: w });
        }
        scrollEl = nodes[found.start[0]]?.parentElement ?? null;
      } else {
        // The sentence is in the page but not as its source says (a line
        // break added, punctuation changed): find its words one by one.
        const fuzzy = (matchedConn.length ? this.matchWordsFuzzy(page, collectNodes(matchedConn), seg.text) : null)
          ?? this.matchWordsFuzzy(page, collectNodes(connected), seg.text);
        if (!fuzzy || !fuzzy.length) return;
        words = fuzzy;
        for (const w of words) totalWeight += w.weight;
        scrollEl = words[0].range.startContainer.parentElement;
      }
      this.previewWin = win;
      if (words.length) {
        win.CSS.highlights.set('readaloud-word-0', new win.Highlight(words[0].range));
        this.previewWordState = { win, words, totalWeight, trackId: session.current?.id };
        this.startWordHighlightLoop();
      }
      // Keep the sentence in the middle of the page, unless the user scrolls.
      if (scroll && scrollEl && Date.now() >= this.manualScrollUntil) {
        const cRect = preview.containerEl.getBoundingClientRect();
        const eRect = scrollEl.getBoundingClientRect();
        const topLimit = cRect.top + cRect.height * 0.2;
        const bottomLimit = cRect.top + cRect.height * 0.72;
        if (eRect.top < topLimit || eRect.bottom > bottomLimit) {
          scrollEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
    } catch (err) {
      console.warn('Read Aloud highlight:', err);
    }
  }

  /**
   * The words of `segText` in the page's words, ignoring anything that is not
   * a letter or a digit: the best run of matches, with the words between them
   * that the page has and the sentence does not. Null if too little matches.
   */
  matchWordsFuzzy(page: Document, nodes: Text[], segText: string): PreviewWord[] | null {
    const norm = (str: string): string => {
      let out = '';
      for (const ch of str) if (isKey(ch)) out += foldCase(ch);
      return out;
    };
    const needles = (segText.match(/\S+/g) ?? []).map(norm).filter(Boolean);
    if (!needles.length) return null;
    const domWords: { key: string; range: Range; weight: number }[] = [];
    for (let ni = 0; ni < nodes.length; ni++) {
      const data = nodes[ni].data;
      for (const m of data.matchAll(/\S+/g)) {
        const k = norm(m[0]);
        if (!k) continue;
        const r = page.createRange();
        r.setStart(nodes[ni], m.index);
        r.setEnd(nodes[ni], m.index + m[0].length);
        const w = Math.max(2, m[0].length) + (/[.,;:!?)]$/.test(m[0]) ? 3 : 0);
        domWords.push({ key: k, range: r, weight: w });
      }
    }
    if (!domWords.length) return null;
    let bestHits = 0;
    let bestSpan: { key: string; range: Range; weight: number }[] | null = null;
    for (let start = 0; start < domWords.length; start++) {
      if (domWords[start].key !== needles[0]) continue;
      let di = start;
      let ni = 0;
      let hits = 0;
      const picked: { key: string; range: Range; weight: number }[] = [];
      while (di < domWords.length && ni < needles.length) {
        if (domWords[di].key === needles[ni]) {
          picked.push(domWords[di]);
          hits++;
          di++;
          ni++;
        } else {
          // The page may have a word the sentence does not (a footnote mark,
          // a tag): skip up to four of them.
          let found = false;
          for (let look = 1; look <= 4 && di + look < domWords.length; look++) {
            if (domWords[di + look].key === needles[ni]) {
              di += look;
              found = true;
              break;
            }
          }
          if (!found) ni++;
        }
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestSpan = picked;
        if (bestHits === needles.length) break;
      }
    }
    if (!bestSpan || bestHits < Math.max(1, Math.ceil(needles.length * 0.5))) return null;
    return bestSpan.map(({ range, weight }) => ({ range, weight }));
  }

  /**
   * Clicking a sentence in reading view reads it from there, like the pointer
   * of a player. The sentence clicked is found by its text; the word clicked
   * in it starts it, so a click in the middle of a long sentence is heard
   * from there.
   */
  onPreviewClick(e: MouseEvent): void {
    const session = this.session;
    if (!session || session.view.getMode() !== 'preview') return;
    const raw = e.target;
    const target = raw instanceof Element ? raw : raw instanceof Node ? raw.parentElement : null;
    if (!target) return;
    const previewEl = session.view.previewMode.containerEl;
    if (!previewEl.contains(target)) return;
    if (target.closest('a, button, input, .clickable-icon, .readaloud-header-controls')) return;
    const win = previewEl.ownerDocument.defaultView;
    const sel = win?.getSelection();
    if (sel && !sel.isCollapsed) return;
    try {
      const { renderer } = session.view.previewMode as unknown as PreviewInternals;
      const sec = renderer.sections.find((s) => s.el.isConnected && s.el.contains(target));
      const doc = session.cm.state.doc;
      const all = segment(doc.toString(), { maxLength: this.settings.maxLength, filters: this.currentFilters() });
      if (!all.length) return;
      let best: SentencePick | null = null;
      const page = previewEl.ownerDocument;
      // The candidate whose text the click falls in; the first one if the
      // click is outside them all.
      const pickInContainer = (el: HTMLElement | null, candidates: Sentence[], secFrom: number | null): SentencePick | null => {
        if (!el || !candidates.length) return null;
        let chosen = candidates[0];
        let word: string | null = null;
        const caret = page.caretPositionFromPoint?.(e.clientX, e.clientY);
        if (!caret || !el.contains(caret.offsetNode)) return { seg: chosen, word };
        const caretNode: Node = caret.offsetNode;
        const caretOffset = caret.offset;
        const nodes: Text[] = [];
        const walker = page.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
        let clickChars = 0;
        for (const n of nodes) {
          if (n === caretNode) {
            clickChars += caretOffset;
            break;
          }
          clickChars += n.data.length;
        }
        let bestDist = Infinity;
        for (const seg of candidates) {
          const hint = secFrom !== null && seg.from > secFrom
            ? keyLength(speakable(doc.sliceString(secFrom, seg.from), this.currentFilters()))
            : 0;
          const found = matchText(nodes.map((n) => n.data), seg.text, hint);
          if (!found) continue;
          let startChars = 0;
          let endChars = 0;
          let domSlice = '';
          for (let i = 0; i < nodes.length; i++) {
            if (i < found.start[0]) startChars += nodes[i].data.length;
            else if (i === found.start[0]) startChars += found.start[1];
            if (i < found.end[0]) endChars += nodes[i].data.length;
            else if (i === found.end[0]) { endChars += nodes[i].data.length ? found.end[1] : 0; break; }
          }
          if (clickChars >= startChars && clickChars <= endChars) {
            chosen = seg;
            for (let ni = found.start[0]; ni <= found.end[0]; ni++) {
              const from = ni === found.start[0] ? found.start[1] : 0;
              const to = ni === found.end[0] ? found.end[1] : nodes[ni].data.length;
              domSlice += nodes[ni].data.slice(from, to);
            }
            // The clicked word, if it is not the sentence's first.
            let rel = Math.max(0, clickChars - startChars);
            while (rel > 0 && /\S/.test(domSlice[rel - 1])) rel--;
            const prefixWords = (domSlice.slice(0, rel).match(/\S+/g) ?? []).length;
            const segWords = [...seg.text.matchAll(/\S+/g)];
            if (prefixWords > 0 && prefixWords < segWords.length) {
              word = seg.text.slice(segWords[prefixWords].index);
            }
            break;
          }
          const dist = clickChars < startChars ? startChars - clickChars : clickChars - endChars;
          if (dist < bestDist) {
            bestDist = dist;
            chosen = seg;
          }
        }
        return { seg: chosen, word };
      };
      // The sections the click is in, by the note's line numbers.
      if (sec && Number.isFinite(sec.lineStart) && Number.isFinite(sec.lineEnd)) {
        const secFrom = doc.line(Math.min(Math.max(1, sec.lineStart + 1), doc.lines)).from;
        const secTo = doc.line(Math.min(Math.max(1, sec.lineEnd + 1), doc.lines)).to;
        const candidates = all.filter((s) => s.to > secFrom && s.from <= secTo);
        best = pickInContainer(sec.el, candidates, secFrom);
      }
      // Failing that, the block clicked (a paragraph, a list item, a heading).
      if (!best) {
        const blockEl = target.closest<HTMLElement>('p, li, h1, h2, h3, h4, h5, h6, blockquote') ?? sec?.el ?? null;
        const blockText = blockEl?.textContent?.trim();
        if (blockText) {
          best = pickInContainer(blockEl, all.filter((s) => matchText([blockText], s.text, 0)), null);
        }
      }
      if (!best) return;
      const targetSeg: Sentence = best.word ? { ...best.seg, text: best.word } : best.seg;
      this.silence(session);
      this.cancelSpeech();
      session.customSentences = null;
      session.next = null;
      this.playhead = 0;
      if (session.paused) {
        session.paused = false;
        void this.audioContext().resume();
      }
      this.manualScrollUntil = 0;
      this.play(session, targetSeg);
    } catch (err) {
      console.warn('Read Aloud click-to-jump:', err);
    }
  }

  /** The word highlights take the theme's accent color, so they match it. */
  syncThemeAccent(): void {
    try {
      const probe = document.body.createSpan();
      probe.setCssProps({ color: 'var(--color-green, var(--interactive-accent))', display: 'none' });
      const col = getComputedStyle(probe).color;
      probe.remove();
      const m = col.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) document.documentElement.setCssProps({ '--readaloud-accent-rgb': `${m[1]}, ${m[2]}, ${m[3]}` });
    } catch { /* no theme to ask */ }
  }

  /**
   * Moves the reading view's highlight on as the audio plays: the words are
   * weighed by length, and the four newest are kept, each fainter than the
   * last. It stops when the sentence does.
   */
  startWordHighlightLoop(): void {
    if (this.wordRafId) window.cancelAnimationFrame(this.wordRafId);
    const tick = (): void => {
      const st = this.previewWordState;
      const session = this.session;
      if (!st || !session || !session.current || session.current.id !== st.trackId) {
        this.wordRafId = 0;
        return;
      }
      const track = session.current;
      const dur = track.duration || Math.max(0.4, st.totalWeight * 0.055);
      const elapsed = this.audio && track.startAt !== undefined ? Math.max(0, this.audio.currentTime - track.startAt) : 0;
      const frac = Math.max(0, Math.min(0.9999, elapsed / dur));
      let target = frac * st.totalWeight;
      let wi = 0;
      for (let i = 0; i < st.words.length; i++) {
        target -= st.words[i].weight;
        if (target <= 0) {
          wi = i;
          break;
        }
        wi = i;
      }
      const hl = st.win.CSS.highlights;
      for (let age = 0; age < 4; age++) {
        const idx = wi - age;
        const name = 'readaloud-word-' + age;
        if (idx >= 0) hl.set(name, new st.win.Highlight(st.words[idx].range));
        else hl.delete(name);
      }
      this.wordRafId = window.requestAnimationFrame(tick);
    };
    this.wordRafId = window.requestAnimationFrame(tick);
  }

  clearPreviewHighlight(): void {
    if (this.wordRafId) {
      window.cancelAnimationFrame(this.wordRafId);
      this.wordRafId = 0;
    }
    this.previewWordState = null;
    try {
      const hl = this.previewWin?.CSS.highlights;
      if (hl) {
        hl.delete('readaloud-current');
        for (let age = 0; age < 4; age++) hl.delete('readaloud-word-' + age);
      }
    } catch { /* closed */ }
    this.previewWin = null;
  }

  /**
   * The controls in the status bar: a label, then previous sentence, pause,
   * next sentence and stop buttons. They are built once and only updated,
   * each button with its own tooltip, so a tooltip always points at the
   * button under the mouse.
   */
  buildStatus(): void {
    this.status = this.addStatusBarItem();
    this.status.addClass('readaloud-status');
    this.statusLabel = this.status.createSpan({ cls: 'readaloud-status-label' });
    const button = (icon: string | null, tooltip: string | null, onClick: () => void): HTMLElement => {
      const el = this.status.createDiv({ cls: 'readaloud-status-button clickable-icon' });
      el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
      if (icon) setIcon(el, icon);
      if (tooltip) setTooltip(el, tooltip, { placement: 'top' });
      return el;
    };
    button('chevron-left', 'Previous sentence', () => this.skip(-1, 'sentence'));
    this.pauseButton = button(null, null, () => this.togglePause());
    button('chevron-right', 'Next sentence', () => this.skip(1, 'sentence'));
    button('square', 'Stop', () => this.stop());
  }

  updateStatus(): void {
    this.updateHeaderControls();
    this.updateMediaSession();
    const s = this.session;
    // Clicks in the reading view being read start the reading there.
    const nextEl = s && s.view.getMode() === 'preview' ? s.view.previewMode.containerEl : null;
    if (this.activePreviewEl && this.activePreviewEl !== nextEl) {
      this.activePreviewEl.classList.remove('readaloud-active-preview');
    }
    this.activePreviewEl = nextEl;
    this.activePreviewEl?.classList.add('readaloud-active-preview');
    if (!s) {
      this.status.hide();
      return;
    }
    this.status.show();
    this.statusLabel.setText(s.loading ? 'Starting…' : (s.paused ? 'Paused' : 'Reading'));
    const icon = s.paused ? 'play' : 'pause';
    if (this.pauseButton.dataset.icon !== icon) {
      this.pauseButton.dataset.icon = icon;
      setIcon(this.pauseButton, icon);
      setTooltip(this.pauseButton, s.paused ? 'Resume' : 'Pause', { placement: 'top' });
    }
  }

  /**
   * The controls in the note's header, before its own: play (or pause and
   * resume), stop, and the speed. They show while reading, except play, which
   * starts it; the note's own buttons stay where they are.
   */
  updateHeaderControls(): void {
    const s = this.session;
    if (!s) this.closeSpeedPopover();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view as MarkdownView;
      const actions = view.containerEl.querySelector<HTMLElement>('.view-actions');
      if (!actions) continue;
      let wrap = actions.querySelector<HTMLElement>('.readaloud-header-controls');
      if (!wrap) {
        const created = actions.createDiv({ cls: 'readaloud-header-controls' });
        const mk = (cls: string, onClick: () => void): HTMLButtonElement => {
          const btn = created.createEl('button', { cls: 'clickable-icon view-action ' + cls });
          btn.type = 'button';
          // Pressing a button must not take the focus from the note.
          btn.addEventListener('mousedown', (e) => e.preventDefault());
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            onClick();
          });
          return btn;
        };
        mk('readaloud-hdr-toggle', () => {
          if (!this.session) void this.startInView(view, 'auto');
          else this.togglePause();
        });
        mk('readaloud-hdr-stop', () => this.stop());
        const speedBtn = mk('readaloud-hdr-speed', () => this.toggleSpeedPopover(speedBtn));
        actions.insertBefore(created, actions.firstChild);
        wrap = created;
      }
      const toggleBtn = wrap.querySelector<HTMLButtonElement>('.readaloud-hdr-toggle');
      const stopBtn = wrap.querySelector<HTMLButtonElement>('.readaloud-hdr-stop');
      const speedBtn = wrap.querySelector<HTMLButtonElement>('.readaloud-hdr-speed');
      if (!toggleBtn || !stopBtn) continue;
      const toggleIcon = !s || s.paused ? 'play' : 'pause';
      const toggleTip = !s ? 'Read aloud (selection or note)' : s.paused ? 'Resume' : 'Pause';
      if (toggleBtn.dataset.icon !== toggleIcon) {
        toggleBtn.dataset.icon = toggleIcon;
        setIcon(toggleBtn, toggleIcon);
      }
      toggleBtn.setAttribute('aria-label', toggleTip);
      if (!stopBtn.dataset.icon) {
        stopBtn.dataset.icon = 'square';
        setIcon(stopBtn, 'square');
        stopBtn.setAttribute('aria-label', 'Stop');
      }
      stopBtn.setCssProps({ display: s ? '' : 'none' });
      if (speedBtn) {
        speedBtn.setText(`${Number(this.settings.speed.toFixed(2))}×`);
        speedBtn.setAttribute('aria-label', 'Reading speed');
        speedBtn.setCssProps({ display: s ? '' : 'none' });
      }
    }
  }

  /** Opens the speed slider under the header's speed button, or closes it. */
  toggleSpeedPopover(anchorBtn: HTMLElement): void {
    if (this.speedPopover) {
      this.closeSpeedPopover();
      return;
    }
    const doc = anchorBtn.ownerDocument;
    const pop = doc.body.createDiv({ cls: 'readaloud-speed-popover' });
    const row = pop.createDiv({ cls: 'readaloud-speed-row' });
    row.createSpan({ text: 'Speed' });
    const val = row.createSpan({ cls: 'readaloud-speed-val', text: `${Number(this.settings.speed.toFixed(2))}×` });
    const slider = pop.createEl('input');
    slider.type = 'range';
    slider.min = '0.7';
    slider.max = '2.0';
    slider.step = '0.05';
    slider.value = String(this.settings.speed);
    slider.addEventListener('input', () => {
      const next = parseFloat(slider.value);
      this.settings.speed = next;
      const txt = `${Number(next.toFixed(2))}×`;
      val.setText(txt);
      for (const b of doc.querySelectorAll<HTMLElement>('.readaloud-hdr-speed')) b.setText(txt);
      // What was prepared at the old speed is spoken again.
      if (this.session) this.session.next = null;
    });
    slider.addEventListener('change', () => { void this.saveSettings(); });
    const rect = anchorBtn.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.min(Math.max(8, rect.right - popRect.width), doc.documentElement.clientWidth - popRect.width - 8);
    pop.setCssProps({ top: `${rect.bottom + 6}px`, left: `${left}px` });
    const onDown = (ev: PointerEvent): void => {
      const t = ev.target;
      if (t instanceof Node && (pop.contains(t) || anchorBtn.contains(t))) return;
      this.closeSpeedPopover();
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') this.closeSpeedPopover();
    };
    doc.addEventListener('pointerdown', onDown, true);
    doc.addEventListener('keydown', onKey, true);
    this.speedPopover = { pop, doc, onDown, onKey };
  }

  closeSpeedPopover(): void {
    const sp = this.speedPopover;
    if (!sp) return;
    sp.doc.removeEventListener('pointerdown', sp.onDown, true);
    sp.doc.removeEventListener('keydown', sp.onKey, true);
    sp.pop.remove();
    this.speedPopover = null;
  }

  /**
   * The media controls of the system (MPRIS, the buttons of Bluetooth
   * earbuds) follow an <audio> element, so a silent one plays while reading,
   * and its pause, stop and next do what the status bar does.
   */
  updateMediaSession(): void {
    const s = this.session;
    if (s && !s.paused) {
      const el = this.ensureMediaEl();
      if (el.paused) void el.play().catch(() => { /* the system may refuse */ });
    } else if (this.mediaEl) {
      if (!this.mediaEl.paused) this.mediaEl.pause();
      if (!s) this.mediaEl.currentTime = 0;
    }
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!s) {
      ms.playbackState = 'none';
      ms.metadata = null;
      for (const act of ['play', 'pause', 'stop', 'previoustrack', 'nexttrack'] as const) {
        try { ms.setActionHandler(act, null); } catch { /* not supported */ }
      }
      return;
    }
    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({
        title: s.file?.basename ?? 'Read Aloud',
        artist: 'Obsidian Read Aloud',
      });
    }
    ms.playbackState = s.paused ? 'paused' : 'playing';
    const handlers: [MediaSessionAction, () => void][] = [
      ['play', () => { if (this.session?.paused) this.togglePause(); }],
      ['pause', () => { if (this.session && !this.session.paused) this.togglePause(); }],
      ['stop', () => this.stop()],
      ['previoustrack', () => this.skip(-1, 'sentence')],
      ['nexttrack', () => this.skip(1, 'sentence')],
    ];
    for (const [act, fn] of handlers) {
      try { ms.setActionHandler(act, fn); } catch { /* not supported */ }
    }
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<ReadAloudSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
    // Version 0.1 saved the Linux paths it assumed; now they are found.
    if (this.settings.calibreDebug === '/opt/calibre/calibre-debug') this.settings.calibreDebug = '';
    if (this.settings.voicesDir === path.join(os.homedir(), '.cache', 'calibre', 'piper-voices')) {
      this.settings.voicesDir = '';
    }
    if (this.settings.engine !== 'edge') this.settings.engine = 'piper';
  }

  /** The engine changed: stop reading, and free calibre's memory if it is no longer used. */
  engineChanged(): void {
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    if (this.usingEdge()) this.piper.stop();
  }

  /** The voice setting changed: read on with it from the next piece. */
  async voiceChanged(): Promise<void> {
    if (!this.session || this.session.loading) return;
    try {
      const model = await this.voiceModel();
      if (model && this.session) this.session.model = model;
    } catch { /* keep the voice it had */ }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

/**
 * The settings, declared for Obsidian 1.13's settings API, so they show up
 * in the settings search too. What depends on calibre (its status, the
 * installed voices, the voices to download) comes from the speech server,
 * which is asked each time the tab is shown; `update()` redraws the tab
 * with the answer.
 */
class ReadAloudSettingTab extends PluginSettingTab {
  plugin: ReadAloudPlugin;
  // What the speech server told, plus the download section's choices.
  engine: EngineState = { status: 'checking' };
  needsCheck = true;     // look again when the tab is next shown
  edgeState: EdgeVoicesState = { status: 'checking' };
  edgeNeedsCheck = true;
  downloadLang: string | null = null;
  downloadKey: string | null = null;
  downloading: { key: string; text: string } | null = null;
  progressEl: HTMLElement | null = null;

  constructor(app: App, plugin: ReadAloudPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /**
   * Asks the speech server about calibre and the voices, then redraws. What
   * was known stays on screen meanwhile, unless `fresh`.
   */
  async check(fresh = false): Promise<void> {
    if (fresh || this.engine.status !== 'ok') {
      this.engine = { status: 'checking' };
      this.update();
    }
    let engine: EngineState;
    try {
      const { voices: list, dir } = await this.plugin.catalog();
      const info = this.plugin.piper.info ?? { calibre: '', voicesDir: dir };
      engine = { status: 'ok', info, voices: list, dir };
    } catch (err) {
      engine = { status: 'error', error: errorText(err) };
    }
    this.engine = engine;
    this.update();
  }

  /** Loads the list of Edge voices (once per session, unless `fresh`), then redraws. */
  async checkEdge(fresh = false): Promise<void> {
    if (!fresh && this.plugin.edgeVoices) {
      this.edgeState = { status: 'ok', voices: this.plugin.edgeVoices };
      this.update();
      return;
    }
    this.edgeState = { status: 'checking' };
    this.update();
    try {
      this.edgeState = { status: 'ok', voices: await this.plugin.loadEdgeVoices(fresh) };
    } catch (err) {
      this.edgeState = { status: 'error', error: errorText(err) };
    }
    this.update();
  }

  hide(): void {
    this.plugin.stopTest();
    this.needsCheck = true;
    this.edgeNeedsCheck = true;
    super.hide();
  }

  /** Starts the speech server anew, e.g. after calibre was installed. */
  restartEngine(): void {
    this.plugin.stop();
    this.plugin.piper.stop();
    this.plugin.forgetCalibre();
    void this.check(true);
  }

  getControlValue(key: string): unknown {
    if (key === 'voice' && this.engine.status === 'ok') {
      return voices.chooseVoice(this.engine.voices, this.plugin.settings.voice, userLocales()) ?? '';
    }
    if (key === 'edgeVoice') return this.plugin.edgeVoice();
    return super.getControlValue(key);
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.plugin.settings as unknown as Record<string, unknown>;
    settings[key] = typeof value === 'string' ? value.trim() : value;
    await this.plugin.saveSettings();
    if (key === 'voice' || key === 'edgeVoice') void this.plugin.voiceChanged();
    if (key === 'calibreDebug') this.plugin.forgetCalibre();
    if (key === 'engine') {
      this.plugin.engineChanged();
      this.update();   // the voices and downloads differ by engine
    }
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: 'User guide',
        desc: 'Setting up calibre and voices on Windows, macOS and Linux, and how to use the plugin.',
        aliases: ['help', 'install'],
        render: (setting) => {
          setting.addButton((b) => b
            .setButtonText('Open help')
            .onClick(() => new HelpModal(this.app, this.plugin).open()));
        },
      },
      {
        type: 'group',
        heading: 'Speech engine',
        items: [
          {
            name: 'Speech engine',
            desc: 'Piper runs on this computer, through calibre: your notes never leave it. Microsoft Edge\'s '
              + 'neural voices sound clearer in some languages (Hungarian, for one), but work only online: '
              + 'every sentence read is sent to Microsoft\'s servers. They are reached through an unofficial '
              + 'interface (the one Edge\'s own "Read aloud" uses), which may stop working at any time.',
            aliases: ['engine', 'piper', 'edge', 'microsoft', 'online', 'offline'],
            control: {
              type: 'dropdown', key: 'engine', defaultValue: 'piper',
              options: {
                piper: 'Piper on this computer (offline, needs calibre)',
                edge: 'Microsoft Edge voices (online)',
              },
            },
          },
          this.plugin.settings.engine === 'edge' ? {
            name: 'Microsoft Edge voices',
            desc: 'Reads with the voices of Microsoft Edge\'s online speech service. No calibre needed.',
            aliases: ['edge', 'microsoft', 'online', 'status'],
            render: (setting: Setting) => this.renderEdge(setting),
          } : {
            name: 'calibre with Piper',
            desc: 'Read Aloud speaks with the Piper built into calibre 8.8 or newer.',
            aliases: ['calibre', 'engine', 'status'],
            render: (setting: Setting) => this.renderEngine(setting),
          },
        ],
      },
      {
        type: 'group',
        heading: 'Voice',
        items: this.plugin.settings.engine === 'edge' ? this.edgeVoiceItems() : this.voiceItems(),
      },
      ...(this.plugin.settings.engine === 'edge' ? [] : [this.downloadGroup()]),
      {
        type: 'group',
        heading: 'Reading',
        items: [
          {
            name: 'Longest piece spoken at once (characters)',
            desc: 'Notes are read sentence by sentence; a sentence longer than this is cut at commas.',
            control: { type: 'slider', key: 'maxLength', min: 120, max: 800, step: 20, defaultValue: 300 },
          },
          {
            name: 'Pause between paragraphs (seconds)',
            control: {
              type: 'slider', key: 'paragraphPause', min: 0, max: 2, step: 0.1, defaultValue: 0.5,
              displayFormat: (v) => `${v.toFixed(1)} s`,
            },
          },
          {
            name: 'Scroll along',
            desc: 'Keep the sentence being read in view.',
            control: { type: 'toggle', key: 'follow', defaultValue: true },
          },
        ],
      },
      {
        type: 'group',
        heading: 'Filters',
        items: [
          {
            name: 'Skip tables',
            desc: 'Skip Markdown tables when reading.',
            control: { type: 'toggle', key: 'skipTables', defaultValue: true },
          },
          {
            name: 'Skip footnotes',
            desc: 'Skip footnote definitions ([^id]: ...).',
            control: { type: 'toggle', key: 'skipFootnotes', defaultValue: true },
          },
          {
            name: 'Skip headings',
            desc: 'Skip Markdown headings (# ...).',
            control: { type: 'toggle', key: 'skipHeadings', defaultValue: false },
          },
          {
            name: 'Skip blockquotes',
            desc: 'Skip quoted blocks (> ...).',
            control: { type: 'toggle', key: 'skipBlockquotes', defaultValue: false },
          },
          {
            name: 'Skip callouts',
            desc: 'Skip Obsidian callout blocks (> [!note] ...).',
            control: { type: 'toggle', key: 'skipCallouts', defaultValue: false },
          },
          {
            name: 'Skip inline code',
            desc: 'Skip `inline code` spans.',
            control: { type: 'toggle', key: 'skipInlineCode', defaultValue: false },
          },
          {
            name: 'Skip inline math',
            desc: 'Skip $inline math$ expressions.',
            control: { type: 'toggle', key: 'skipInlineMath', defaultValue: false },
          },
          {
            name: 'Skip tags',
            desc: 'Skip #tags when reading.',
            control: { type: 'toggle', key: 'skipTags', defaultValue: true },
          },
        ],
      },
      {
        type: 'group',
        heading: 'Advanced',
        items: [
          {
            name: 'Path of calibre-debug',
            desc: 'Leave empty to find calibre automatically. Needed only for calibre in an unusual place, '
              + 'such as the portable version on Windows. A folder (Calibre2, calibre.app) is fine too.',
            control: {
              type: 'text', key: 'calibreDebug', placeholder: 'Found automatically',
              validate: (value) => validCalibrePath(value),
            },
          },
          {
            name: 'Voices folder',
            desc: 'Leave empty to share the voices with calibre\'s e-book viewer. Voices from elsewhere '
              + '(an .onnx file with its .onnx.json) can be put in this folder too. Click "Check again" '
              + 'above after changing it.',
            control: { type: 'text', key: 'voicesDir', placeholder: 'calibre\'s voices folder' },
          },
        ],
      },
    ];
  }

  /** Voices to download from the Piper project: only for Piper. */
  downloadGroup(): SettingDefinitionItem {
    return {
      type: 'group',
      heading: 'Download voices',
      items: this.engine.status !== 'ok' ? [this.waitingItem('Voice to download')] : [
        {
          name: 'Language',
          desc: 'Voices in 58 languages, from the Piper project (huggingface.co/rhasspy/piper-voices).',
          aliases: ['download', 'voices'],
          render: (setting) => this.renderLanguage(setting),
        },
        {
          name: 'Voice to download',
          desc: 'Most voices are 20–120 MB. "medium" is a good balance of quality and speed.',
          aliases: ['download'],
          render: (setting) => this.renderDownload(setting),
        },
      ],
    };
  }

  renderEdge(setting: Setting): void {
    // Rendered only while the tab is shown: the moment to load the list.
    if (this.edgeNeedsCheck) {
      this.edgeNeedsCheck = false;
      window.setTimeout(() => { void this.checkEdge(); }, 0);
    }
    const e = this.edgeState;
    const warning = 'Every sentence read is sent to Microsoft\'s servers. This is an unofficial interface, '
      + 'which may stop working at any time; Piper keeps working offline.';
    if (e.status === 'checking') {
      setting.setDesc('Loading the list of voices…');
    } else if (e.status === 'ok') {
      const languages = new Set(e.voices.map((v) => v.locale.split('-')[0])).size;
      setting.setDesc(createFragment((f) => {
        f.appendText(`✓ ${e.voices.length} voices in ${languages} languages.`);
        f.createEl('br');
        f.appendText(warning);
      }));
    } else {
      setting.setDesc(createFragment((f) => {
        f.createSpan({ cls: 'readaloud-error', text: `✗ ${e.error}` });
        f.createEl('br');
        f.appendText('The Hungarian and English voices can still be chosen; reading needs an internet connection. ');
        f.appendText(warning);
      }));
    }
    setting.addButton((b) => b
      .setButtonText('Check again')
      .setDisabled(e.status === 'checking')
      .onClick(() => { void this.checkEdge(true); }));
  }

  /** The Edge voices for the dropdown: those in the user's languages first, then by language. */
  edgeVoiceOptions(): Record<string, string> {
    const list = this.edgeState.status === 'ok' ? [...this.edgeState.voices] : [...BUILT_IN_VOICES];
    const chosen = this.plugin.edgeVoice();
    if (!list.some((v) => v.name === chosen)) {
      list.push({ name: chosen, locale: localeOfVoice(chosen), gender: '' });
    }
    const mine = new Set(userLocales().map((l) => l.split(/[-_]/)[0].toLowerCase()));
    const label = (v: EdgeVoice) => `${voices.languageName(v.locale)} – ${edgeVoiceName(v)}`
      + (v.gender ? ` (${v.gender.toLowerCase()})` : '');
    const rank = (v: EdgeVoice) => (mine.has(v.locale.split('-')[0].toLowerCase()) ? 0 : 1);
    list.sort((a, b) => rank(a) - rank(b) || label(a).localeCompare(label(b)));
    const options: Record<string, string> = {};
    for (const v of list) options[v.name] = label(v);
    return options;
  }

  edgeVoiceItems(): SettingGroupItem[] {
    return [
      {
        name: 'Voice',
        desc: 'The Microsoft Edge voice that reads your notes. Choose one in the language of your notes.',
        aliases: ['edge', 'microsoft'],
        control: { type: 'dropdown', key: 'edgeVoice', options: this.edgeVoiceOptions() },
      },
      {
        name: 'Listen to this voice',
        desc: 'Reads a sample sentence with the voice chosen above (online).',
        aliases: ['test', 'sample', 'try'],
        action: () => this.plugin.testEdgeVoice(this.plugin.edgeVoice()),
      },
      {
        name: 'Speed',
        desc: 'At 1, the voice keeps its own pace. A change is heard from the next sentence.',
        control: {
          type: 'slider', key: 'speed', min: 0.6, max: 2, step: 0.05, defaultValue: 1,
          displayFormat: (v: number) => `${v.toFixed(2)}×`,
        },
      },
    ];
  }

  renderEngine(setting: Setting): void {
    // Rendered only while the tab is shown: the moment to look again.
    if (this.needsCheck) {
      this.needsCheck = false;
      window.setTimeout(() => { void this.check(); }, 0);
    }
    const e = this.engine;
    if (e.status === 'checking') {
      setting.setDesc('Looking for calibre…');
    } else if (e.status === 'ok') {
      const where = this.plugin.calibre();
      setting.setDesc(createFragment((f) => {
        f.appendText(`✓ calibre ${e.info.calibre} found: ${where ? where.label : ''}`);
        f.createEl('br');
        f.appendText(`Voices folder: ${e.dir}`);
      }));
    } else {
      setting.setDesc(createFragment((f) => {
        f.createSpan({ cls: 'readaloud-error', text: `✗ ${e.error}` });
        f.createEl('br');
        f.appendText('Install calibre 8.8 or newer from ');
        f.createEl('a', { text: 'calibre-ebook.com', href: 'https://calibre-ebook.com/download' });
        f.appendText(', then click Check again. The help tells how, for each system.');
      }));
    }
    setting.addButton((b) => b
      .setButtonText('Check again')
      .setDisabled(e.status === 'checking')
      .onClick(() => this.restartEngine()));
  }

  /** A row standing in for what needs calibre, until it is found. */
  waitingItem(name: string): SettingGroupItem {
    return {
      name,
      desc: this.engine.status === 'checking' ? 'Looking for calibre…' : 'Available once calibre is found.',
      aliases: ['voice', 'download'],
    };
  }

  voiceItems(): SettingGroupItem[] {
    const speed: SettingGroupItem = {
      name: 'Speed',
      desc: 'At 1, the voice keeps its own pace. Changing the speed reloads the voice (a few seconds).',
      control: {
        type: 'slider', key: 'speed', min: 0.6, max: 2, step: 0.05, defaultValue: 1,
        displayFormat: (v: number) => `${v.toFixed(2)}×`,
      },
    };
    if (this.engine.status !== 'ok') return [this.waitingItem('Voice'), speed];
    const installed = this.engine.voices.filter((v) => v.installed).sort(voices.byLanguageThenName);
    if (!installed.length) {
      return [{ name: 'Voice', desc: 'No voice is installed yet. Download one below.' }, speed];
    }
    const options: Record<string, string> = {};
    for (const v of installed) options[v.key] = voices.voiceLabel(v);
    return [
      {
        name: 'Voice',
        desc: 'The voice that reads your notes.',
        control: { type: 'dropdown', key: 'voice', options },
      },
      {
        name: 'Listen to this voice',
        desc: 'Reads a sample sentence with the voice chosen above.',
        aliases: ['test', 'sample', 'try'],
        action: () => {
          const key = this.getControlValue('voice');
          const voice = installed.find((v) => v.key === key);
          if (voice) this.plugin.testVoice(voice).catch((err: unknown) => new Notice('Read Aloud: ' + errorText(err)));
        },
      },
      speed,
    ];
  }

  /** The voices of the language chosen for download, and that language. */
  downloadChoices(): { langs: { lang: string; label: string }[]; inLang: Voice[] } {
    const all = this.engine.status === 'ok' ? this.engine.voices.filter((v) => v.lang) : [];
    const langs = voices.languages(all);
    if (!this.downloadLang || !langs.some((l) => l.lang === this.downloadLang)) {
      this.downloadLang = voices.preferredLanguage(all, userLocales());
    }
    const inLang = all.filter((v) => v.lang === this.downloadLang).sort(voices.byLanguageThenName);
    if (!inLang.some((v) => v.key === this.downloadKey)) {
      this.downloadKey = (inLang.find((v) => !v.installed) ?? inLang[0])?.key ?? null;
    }
    return { langs, inLang };
  }

  renderLanguage(setting: Setting): void {
    const { langs } = this.downloadChoices();
    setting.addDropdown((dd) => {
      for (const l of langs) dd.addOption(l.lang, l.label);
      if (this.downloadLang) dd.setValue(this.downloadLang);
      dd.onChange((value) => {
        this.downloadLang = value;
        this.downloadKey = null;
        this.update();
      });
    });
  }

  renderDownload(setting: Setting): void {
    const { inLang } = this.downloadChoices();
    const chosen = inLang.find((v) => v.key === this.downloadKey);
    const busy = this.downloading;
    if (busy) setting.setDesc(busy.text);
    else if (chosen && chosen.installed) setting.setDesc('This voice is installed.');
    this.progressEl = busy ? setting.descEl : null;
    setting.addDropdown((dd) => {
      for (const v of inLang) dd.addOption(v.key, voices.voiceName(v) + (v.installed ? ' ✓' : ''));
      if (this.downloadKey) dd.setValue(this.downloadKey);
      dd.onChange((value) => {
        this.downloadKey = value;
        this.update();
      });
    });
    setting.addButton((b) => {
      b.setButtonText(chosen && chosen.installed ? 'Download again' : 'Download')
        .setDisabled(!chosen || !!busy)
        .onClick(() => { if (chosen) void this.download(chosen); });
      if (chosen && !chosen.installed) b.setCta();
    });
  }

  async download(voice: Voice): Promise<void> {
    const settings = this.plugin.settings;
    const mb = (n: number) => (n / 1048576).toFixed(0);
    const downloading = { key: voice.key, text: 'Starting the download…' };
    this.downloading = downloading;
    this.update();
    try {
      await this.plugin.startPiper();    // it stops after 10 idle minutes
      await this.plugin.piper.download(voice.key, settings.voicesDir, (done, total) => {
        downloading.text = total
          ? `Downloading… ${Math.floor((100 * done) / total)}% of ${mb(total)} MB`
          : `Downloading… ${mb(done)} MB`;
        if (this.progressEl && this.progressEl.isConnected) this.progressEl.setText(downloading.text);
      });
      settings.voice = voice.key;   // a voice just downloaded is the one wanted
      await this.plugin.saveSettings();
      void this.plugin.voiceChanged();
      new Notice(`Read Aloud: ${voices.voiceLabel(voice)} is installed and selected.`);
    } catch (err) {
      new Notice(`Read Aloud: could not download ${voice.key}: ${errorText(err)}`, 10000);
    }
    this.downloading = null;
    await this.check();
  }
}

/** For the calibre-debug setting: an error message, or nothing if it is fine. */
function validCalibrePath(value: string): string | undefined {
  if (!value.trim() || process.env.FLATPAK_ID) return undefined;
  const found = findCalibre(value);
  if (found && !fs.existsSync(found.file)) return `There is no ${found.file}.`;
  return undefined;
}

class HelpModal extends Modal {
  plugin: ReadAloudPlugin;
  component: Component | null = null;

  constructor(app: App, plugin: ReadAloudPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    this.modalEl.addClass('readaloud-help');
    this.contentEl.empty();
    const component = new Component();
    component.load();
    this.component = component;
    void MarkdownRenderer.render(this.app, HELP, this.contentEl, '', component);
  }

  onClose(): void {
    this.component?.unload();
    this.component = null;
    this.contentEl.empty();
  }
}

export default ReadAloudPlugin;
export { ReadAloudSettingTab, DEFAULT_SETTINGS, preparePiperText };
