"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  DEFAULT_SETTINGS: () => DEFAULT_SETTINGS,
  ReadAloudSettingTab: () => ReadAloudSettingTab,
  default: () => main_default,
  preparePiperText: () => preparePiperText
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var fs3 = __toESM(require("fs"));
var os2 = __toESM(require("os"));
var path3 = __toESM(require("path"));

// src/segmenter.ts
var FENCE = /^\s*(```+|~~~+)/;
var MATH_FENCE = /^\s*\$\$\s*$/;
var COMMENT_FENCE = /^\s*%%\s*$/;
var HEADING = /^(\s{0,3}#{1,6}\s+)/;
var LIST_ITEM = /^(\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?)/;
var QUOTE = /^(\s*(?:>\s?)+)/;
var CALLOUT = /^\s*(?:>\s?)+\[!\w[\w-]*\][+-]?\s*/;
var TABLE_ROW = /^\s*\|/;
var TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
var RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
function lines(text) {
  const result = [];
  let start = 0;
  while (start <= text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    result.push({ start, end, text: text.slice(start, end) });
    start = end + 1;
  }
  return result;
}
function frontMatterEnd(text) {
  const m = /^---\r?\n[\s\S]*?\r?\n(---|\.\.\.)[ \t]*(\r?\n|$)/.exec(text);
  return m ? m[0].length : 0;
}
function blocks(text) {
  const result = [];
  const state = { current: null };
  let skipUntil = null;
  const close = () => {
    if (state.current) result.push(state.current);
    state.current = null;
  };
  const open = (from, to, kind) => {
    close();
    state.current = { from, to, kind };
  };
  const bodyStart = frontMatterEnd(text);
  for (const line of lines(text)) {
    if (line.end < bodyStart) continue;
    const t = line.text;
    if (skipUntil) {
      if (skipUntil.test(t)) skipUntil = null;
      continue;
    }
    const fence = FENCE.exec(t);
    if (fence) {
      close();
      skipUntil = new RegExp("^\\s*" + fence[1][0].replace(/[$^*+?.()|[\]{}\\]/g, "\\$&") + "{" + fence[1].length + ",}\\s*$");
      continue;
    }
    if (MATH_FENCE.test(t)) {
      close();
      skipUntil = MATH_FENCE;
      continue;
    }
    if (COMMENT_FENCE.test(t)) {
      close();
      skipUntil = COMMENT_FENCE;
      continue;
    }
    if (!t.trim() || RULE.test(t) || /^\s*(?:>\s?)+$/.test(t)) {
      close();
      continue;
    }
    let m;
    if (m = HEADING.exec(t)) {
      open(line.start + m[1].length, line.end, "heading");
      close();
    } else if (TABLE_ROW.test(t)) {
      close();
      if (!TABLE_SEPARATOR.test(t)) result.push({ from: line.start, to: line.end, kind: "table" });
    } else if (m = CALLOUT.exec(t)) {
      open(line.start + m[0].length, line.end, "callout");
      close();
    } else if (m = QUOTE.exec(t)) {
      const rest = t.slice(m[1].length);
      const item = LIST_ITEM.exec(rest);
      const prefix = m[1].length + (item ? item[1].length : 0);
      if (state.current && state.current.kind === "quote" && !item) state.current.to = line.end;
      else open(line.start + prefix, line.end, "quote");
    } else if (/^\s*\[\^[^\]]+\]:/.test(t)) {
      open(line.start, line.end, "footnote");
    } else if (m = LIST_ITEM.exec(t)) {
      open(line.start + m[1].length, line.end, "item");
    } else if (state.current && state.current.kind !== "quote") {
      state.current.to = line.end;
    } else {
      open(line.start + (t.length - t.trimStart().length), line.end, "paragraph");
    }
  }
  close();
  return result;
}
var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026" };
function speakable(source, filters = {}) {
  let s = source;
  s = s.replace(/^\[\^[^\]]*\]:\s*/, "");
  s = s.replace(/\s+#+\s*$/, "");
  s = s.replace(/%%[\s\S]*?%%/g, " ");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/!\[\[[^\]]*\]\]/g, " ");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  s = s.replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2");
  s = s.replace(/\[\[([^\]]*)\]\]/g, (_, target) => (
    // [[note#heading]]
    target.replace(/#\^.*$/, "").replace(/#/g, " ").split("/").pop() ?? ""
  ));
  s = s.replace(/\[\^[^\]]*\]/g, "");
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/<https?:[^>]*>/g, " ");
  s = s.replace(/\bhttps?:\/\/\S+/g, " ");
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  s = s.replace(/`([^`]*)`/g, filters.skipInlineCode ? " " : "$1");
  s = s.replace(/\$([^$\n]+)\$/g, filters.skipInlineMath ? " " : "$1");
  s = s.replace(/(^|\s)\^[\w-]+\s*$/gm, "$1");
  s = s.replace(/^[ \t]*(?:>[ \t]?)+/gm, "");
  s = s.replace(/\n[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/g, "\n");
  s = s.replace(/(\*\*|__|~~|==)/g, "");
  s = s.replace(/(^|[^\w*])\*(?=\S)|(\S)\*(?=[^\w*]|$)/g, "$1$2");
  s = s.replace(/(^|[^\p{L}\p{N}_])_(?=\S)|(\S)_(?=[^\p{L}\p{N}_]|$)/gu, "$1$2");
  s = s.replace(/(^|\s)#([\p{L}\p{N}_/-]+)/gu, filters.skipTags ? "$1" : "$1$2");
  s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] || m;
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    try {
      return String.fromCodePoint(code);
    } catch {
      return " ";
    }
  });
  s = s.replace(/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u{FE0F}|\u{200D}/gu, " ");
  if (/^\s*\|/.test(s)) {
    s = s.split("|").map((c) => c.trim()).filter(Boolean).join(", ");
  }
  s = s.replace(/\s+/g, " ").trim();
  return /[\p{L}\p{N}]/u.test(s) ? s : "";
}
var UNCUTTABLE = [
  /%%[\s\S]*?%%/g,
  /<!--[\s\S]*?-->/g,
  /!?\[\[[^\]]*\]\]/g,
  /!?\[[^\]]*\]\([^)]*\)/g,
  /`[^`]*`/g,
  /\$[^$\n]+\$/g,
  /<[^>\n]*>/g,
  /\bhttps?:\/\/\S+/g
];
function mask(text) {
  let masked = text;
  for (const re of UNCUTTABLE) masked = masked.replace(re, (m) => "X".repeat(m.length));
  return masked;
}
function endsInNumber(text) {
  let i = text.length;
  while (i > 0 && text.charCodeAt(i - 1) >= 48 && text.charCodeAt(i - 1) <= 57) i--;
  return i < text.length && (i === 0 || /\s/.test(text[i - 1]));
}
function sentenceStarts(text) {
  const starts = [];
  const re = /[.!?…]+["'”’»)\]]*\s+|[。！？．]+["'”’」』)]*\s*/g;
  let m;
  while (m = re.exec(text)) {
    const next = m.index + m[0].length;
    if (next >= text.length) break;
    if (/^[.!?…]/.test(m[0])) {
      if (m[0][0] === "." && endsInNumber(text.slice(Math.max(0, m.index - 40), m.index))) continue;
      if (/^\p{Ll}/u.test(text.slice(next, next + 2))) continue;
    }
    starts.push(next);
  }
  return starts;
}
function clauseStarts(text) {
  const starts = [];
  const re = /(?:[,;:]|\s[–—-])\s+|—\s*|[，、；：]\s*/g;
  let m;
  while (m = re.exec(text)) {
    const next = m.index + m[0].length;
    if (next < text.length) starts.push(next);
  }
  return starts;
}
function wordStarts(text) {
  const starts = [];
  const re = /\s+/g;
  let m;
  while (m = re.exec(text)) {
    const next = m.index + m[0].length;
    if (next < text.length && m.index > 0) starts.push(next);
  }
  return starts;
}
function hardStarts(text, max) {
  const starts = [];
  for (let i = max; i < text.length; i += max) starts.push(i);
  return starts;
}
function cut(text, max, masked = mask(text)) {
  if (text.length <= max) return [[0, text.length]];
  const finders = [sentenceStarts, clauseStarts, wordStarts, (t) => hardStarts(t, max)];
  for (const finder of finders) {
    const points = finder(masked).filter((i) => masked[i - 1] !== "X" || masked[i] !== "X" || finder !== finders[3]);
    if (!points.length) continue;
    const bounds = [0, ...points, text.length];
    const pieces = [];
    let start = 0;
    for (let i = 1; i < bounds.length; i++) {
      if (bounds[i] - start > max && bounds[i - 1] > start) {
        pieces.push([start, bounds[i - 1]]);
        start = bounds[i - 1];
      }
    }
    pieces.push([start, text.length]);
    const result = [];
    for (const [a, b] of pieces) {
      if (b - a > max && finder !== finders[3]) {
        for (const [c, d] of cut(text.slice(a, b), max, masked.slice(a, b))) result.push([a + c, a + d]);
      } else {
        result.push([a, b]);
      }
    }
    return result;
  }
  return [[0, text.length]];
}
function segment(source, { maxLength = 300, filters = {} } = {}) {
  const result = [];
  for (const b of blocks(source)) {
    if (b.kind === "table" && filters.skipTables) continue;
    if (b.kind === "footnote" && filters.skipFootnotes) continue;
    if (b.kind === "heading" && filters.skipHeadings) continue;
    if (b.kind === "quote" && filters.skipBlockquotes) continue;
    if (b.kind === "callout" && filters.skipCallouts) continue;
    const body = source.slice(b.from, b.to);
    const masked = mask(body);
    const block = { from: b.from, to: b.from + body.trimEnd().length };
    const bounds = [0, ...sentenceStarts(masked), body.length];
    for (let i = 1; i < bounds.length; i++) {
      const start = bounds[i - 1];
      for (const [x, y] of cut(body.slice(start, bounds[i]), maxLength, masked.slice(start, bounds[i]))) {
        const piece = body.slice(start + x, start + y);
        const text = speakable(piece, filters);
        if (!text) continue;
        const lead = piece.length - piece.trimStart().length;
        const trail = piece.length - piece.trimEnd().length;
        result.push({ from: b.from + start + x + lead, to: b.from + start + y - trail, text, block });
      }
    }
  }
  return result;
}

// src/text-match.ts
function matchText(pieces, text, hint = 0) {
  let hay = "";
  const where = [];
  pieces.forEach((piece2, p) => {
    let i = 0;
    for (const ch of piece2) {
      if (isKey(ch)) {
        hay += foldCase(ch);
        where.push([p, i]);
      }
      i += ch.length;
    }
  });
  let needle = "";
  for (const ch of text) if (isKey(ch)) needle += foldCase(ch);
  if (!needle) return null;
  const hayPoints = [...hay];
  const needlePoints = [...needle];
  const joinedAt = (i) => hayPoints.slice(i, i + needlePoints.length).join("");
  hint = Math.min(hint, hayPoints.length);
  let best = -1;
  for (let at = 0; at + needlePoints.length <= hayPoints.length; at++) {
    if (hayPoints[at] !== needlePoints[0] || joinedAt(at) !== needle) continue;
    if (best === -1 || Math.abs(at - hint) < Math.abs(best - hint)) best = at;
  }
  if (best === -1) return null;
  const [endPiece, endOffset] = where[best + needlePoints.length - 1];
  const piece = pieces[endPiece];
  let end = endOffset + ((piece.codePointAt(endOffset) ?? 0) > 65535 ? 2 : 1);
  while (end < piece.length && /[.!?…,;:"'”’»)\]。！？，、；：」』）]/.test(piece[end])) end++;
  return { start: where[best], end: [endPiece, end] };
}
function isKey(ch) {
  return /[\p{L}\p{N}]/u.test(ch);
}
function foldCase(ch) {
  const lower = ch.toLowerCase();
  return [...lower].length === 1 ? lower : ch;
}
function keyLength(text) {
  let n = 0;
  for (const ch of text) if (/[\p{L}\p{N}]/u.test(ch)) n++;
  return n;
}

// src/piper-client.ts
var import_child_process = require("child_process");
var fs = __toESM(require("fs"));
var path = __toESM(require("path"));
var PiperClient = class {
  constructor({
    serverSource,
    scriptDir,
    onAudio,
    onError,
    isBusy,
    timers = window,
    idleMinutes = 10,
    startSeconds = 90
  }) {
    this.startReject = null;
    this.timers = timers;
    this.serverSource = serverSource;
    this.scriptDir = scriptDir;
    this.info = null;
    this.catalogWaiters = [];
    this.downloads = /* @__PURE__ */ new Map();
    this.onAudio = onAudio;
    this.onError = onError;
    this.isBusy = isBusy || (() => false);
    this.idleMs = idleMinutes * 60 * 1e3;
    this.startMs = startSeconds * 1e3;
    this.proc = null;
    this.ready = null;
    this.voiceKey = null;
    this.idleTimer = void 0;
  }
  scriptPath(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "piper_server.py");
    let current = null;
    try {
      current = fs.readFileSync(file, "utf8");
    } catch {
    }
    if (current !== this.serverSource) fs.writeFileSync(file, this.serverSource);
    return file;
  }
  /**
   * Starts the server if needed with `calibre` (from findCalibre); resolves
   * with its "ready" message once Piper is initialized.
   */
  start(calibre) {
    if (this.ready) return this.ready;
    const ready = new Promise((resolve, reject) => {
      if (!calibre) {
        reject(new Error("calibre was not found. Install calibre 8.8 or newer, or set the path of calibre-debug in the settings."));
        return;
      }
      let command = calibre.command;
      let args = [...calibre.args, "-e", this.scriptPath(calibre.scriptDir || this.scriptDir)];
      if (process.env.FLATPAK_ID) {
        args = ["--host", command, ...args];
        command = "flatpak-spawn";
      }
      const proc = (0, import_child_process.spawn)(command, args, {
        stdio: ["pipe", "pipe", "pipe"],
        env: Object.assign({}, process.env, { PYTHONUNBUFFERED: "1" }),
        windowsHide: true
      });
      this.proc = proc;
      this.touch();
      this.voiceKey = null;
      let buffer = Buffer.alloc(0);
      let header = null;
      let stderr = "";
      let started = false;
      this.startReject = (err) => {
        if (!started) reject(err);
      };
      proc.stdin.on("error", () => {
      });
      const timeout = this.timers.setTimeout(() => {
        if (started) return;
        reject(new Error(`Piper did not start in ${this.startMs / 1e3} seconds.
${stderr.trim()}`));
        this.stop();
      }, this.startMs);
      proc.stdout.on("data", (data) => {
        if (this.proc !== proc) return;
        buffer = buffer.length ? Buffer.concat([buffer, data]) : data;
        for (; ; ) {
          if (!header) {
            const nl = buffer.indexOf(10);
            if (nl === -1) return;
            const line = buffer.subarray(0, nl).toString("utf8");
            buffer = buffer.subarray(nl + 1);
            const brace = line.indexOf('{"');
            if (brace === -1) continue;
            header = parseHeader(line.slice(brace));
            if (!header) continue;
          }
          if (buffer.length < header.bytes) return;
          const pcm = buffer.subarray(0, header.bytes);
          buffer = buffer.subarray(header.bytes);
          const h = header;
          header = null;
          if (h.ready) {
            started = true;
            this.timers.clearTimeout(timeout);
            this.info = { calibre: h.calibre ?? "", voicesDir: h.voicesDir ?? "" };
            resolve(this.info);
            continue;
          }
          if (h.voiceFailed) this.voiceKey = null;
          if (h.fatal) {
            reject(new Error(h.error ?? "Piper failed to start."));
            continue;
          }
          if (h.catalog) {
            this.gotCatalog(h);
            continue;
          }
          if (h.download !== void 0) {
            this.gotDownload({ ...h, download: h.download });
            continue;
          }
          if (h.error) {
            this.onError(new Error(h.error), h);
            continue;
          }
          if (h.id === void 0) continue;
          this.onAudio(h.id, toFloat32(pcm), h.rate ?? 22050, h.last === true);
        }
      });
      proc.stderr.on("data", (d) => {
        stderr = (stderr + d.toString()).slice(-4e3);
      });
      proc.on("error", (err) => {
        this.timers.clearTimeout(timeout);
        if (!started) reject(err);
        this.forget(proc, err);
      });
      proc.on("exit", (code, signal) => {
        this.timers.clearTimeout(timeout);
        const how = signal ? `signal ${signal}` : `exit code ${code}`;
        const gone = new Error(`Piper stopped (${how}).
${stderr.trim()}`);
        this.forget(proc, gone);
        if (!started) {
          reject(new Error(`Piper did not start (${how}).
${stderr.trim()}`));
        } else if (!proc.killedByUs) {
          this.onError(gone, { crashed: true });
        }
      });
    });
    this.ready = ready;
    ready.catch(() => {
      if (this.ready === ready) this.ready = null;
    });
    return ready;
  }
  /**
   * Lets go of a server that stopped or is being stopped, failing what was
   * still waiting for its answer. A server started since is left alone.
   */
  forget(proc, why) {
    if (this.proc !== proc) return;
    this.proc = null;
    this.ready = null;
    this.voiceKey = null;
    this.info = null;
    const err = why || new Error("Piper was stopped.");
    if (this.startReject) this.startReject(err);
    this.startReject = null;
    for (const w of this.catalogWaiters.splice(0)) w.reject(err);
    for (const d of this.downloads.values()) d.reject(err);
    this.downloads.clear();
  }
  /**
   * The voices calibre knows, with `installed` set for those in `dir`. Fails
   * after 30 seconds without an answer; a late answer still goes to this
   * request (answers come in order), just to nobody waiting.
   */
  catalog(dir = "") {
    this.touch();
    return new Promise((resolve, reject) => {
      if (!this.proc) {
        reject(new Error("Piper is not running."));
        return;
      }
      let settled = false;
      const timer = this.timers.setTimeout(() => {
        settled = true;
        reject(new Error("Piper did not answer with the list of voices."));
      }, 3e4);
      const settle = (fn) => {
        if (settled) return;
        settled = true;
        this.timers.clearTimeout(timer);
        fn();
      };
      this.catalogWaiters.push({
        resolve: (value) => settle(() => resolve(value)),
        reject: (err) => settle(() => reject(err))
      });
      this.send({ cmd: "catalog", dir: dir || void 0 });
    });
  }
  gotCatalog(h) {
    const w = this.catalogWaiters.shift();
    if (!w) return;
    if (h.catalogError) w.reject(new Error(h.catalogError));
    else w.resolve({ voices: h.catalog ?? [], dir: h.dir ?? "" });
  }
  /** Downloads a voice from calibre's list into `dir`. */
  download(key, dir, onProgress) {
    if (!this.proc) return Promise.reject(new Error("Piper is not running."));
    const running = this.downloads.get(key);
    if (running) return running.promise;
    let settle;
    const promise = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    if (!settle) throw new Error("unreachable");
    const entry = { ...settle, promise, onProgress };
    this.downloads.set(key, entry);
    this.touch();
    this.send({ cmd: "download", key, dir: dir || void 0 });
    return entry.promise;
  }
  gotDownload(h) {
    const entry = this.downloads.get(h.download);
    if (!entry) return;
    this.touch();
    if (h.error) {
      this.downloads.delete(h.download);
      entry.reject(new Error(h.error));
    } else if (h.finished) {
      this.downloads.delete(h.download);
      entry.resolve();
    } else if (entry.onProgress) {
      entry.onProgress(h.done ?? 0, h.total ?? 0);
    }
  }
  send(obj) {
    if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(JSON.stringify(obj) + "\n");
  }
  /** Loads a voice (a Piper .onnx model) at a speed, unless already loaded. */
  setVoice(model, speed) {
    const key = model + "@" + speed;
    if (key === this.voiceKey) return;
    this.voiceKey = key;
    this.send({ cmd: "voice", model, speed });
  }
  speak(id, text) {
    this.touch();
    this.send({ cmd: "speak", id, text });
  }
  cancel() {
    this.send({ cmd: "cancel" });
  }
  touch() {
    this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = this.timers.setTimeout(
      () => this.isBusy() || this.downloads.size ? this.touch() : this.stop(),
      this.idleMs
    );
  }
  stop() {
    this.timers.clearTimeout(this.idleTimer);
    const proc = this.proc;
    if (!proc) return;
    proc.killedByUs = true;
    this.forget(proc);
    try {
      proc.stdin.end();
    } catch {
    }
    this.timers.setTimeout(() => {
      if (proc.exitCode === null) proc.kill();
    }, 1e3);
  }
};
function parseHeader(line) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const bytes = value.bytes;
  if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0) return null;
  return value;
}
function toFloat32(pcm) {
  const samples = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
  return samples;
}

// src/edge-client.ts
var crypto = __toESM(require("crypto"));
var http = __toESM(require("http"));
var https = __toESM(require("https"));
var zlib = __toESM(require("zlib"));

// src/edge-token.ts
var TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
var WIN_EPOCH = 11644473600;
var SHA256_INITIAL = [
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
];
var SHA256_STATE = [
  4255104674,
  2435071207,
  3192492180,
  3442351626,
  1811967817,
  79508907,
  4272990180,
  66059218
];
var SHA256_SCHEDULE = [
  3945054110,
  358115615,
  2696978146,
  217723578,
  2787307148,
  3520959633,
  3235718560,
  4192668342,
  4039316851,
  1884868174,
  1904797190,
  15051571,
  3529027680,
  1920361828
];
var K = [
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
];
var SHA256_ADJUSTMENT = 3386640039;
var K_FIRST_BLOCK = [...K.slice(0, 14), SHA256_ADJUSTMENT, ...K.slice(15)];
var SIGMA0_ADJUSTMENT = 94112640;
var SIGMA1_ADJUSTMENT = 758464;
var CS64_COEFFICIENTS = [
  [3895366065, 3005677776],
  [1155409094, 2296378653],
  [1005282748, 693190712],
  [3365689651, 3005795295],
  [2367603217, 3557143765],
  [827258325, 652566332],
  [3911487921, 1618477510],
  [4037392853, 2192753147],
  [101076211, 4199654362],
  [3665427040, 545047652],
  [3201434976, 1010595059],
  [2314848760, 3536931681],
  [905590982, 3137643201],
  [3410617286, 3311559015]
];
var CS64_FACTOR = 2190031155;
var CS64_ADJUSTMENT0 = 4076407578;
var CS64_ADJUSTMENT1 = 186253312;
var u32 = (x) => x >>> 0;
var mul = (a, b) => Math.imul(a, b) >>> 0;
var rotr = (x, n) => (x >>> n | x << 32 - n) >>> 0;
var rol16 = (x) => (x << 16 | x >>> 16) >>> 0;
var sigma0 = (x) => u32(rotr(x, 7) ^ rotr(x, 18) ^ x >>> 3);
var sigma1 = (x) => u32(rotr(x, 17) ^ rotr(x, 19) ^ x >>> 10);
function rounds(state, w, firstRound = 0) {
  const k = firstRound === 14 ? K_FIRST_BLOCK : K;
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = firstRound; i < 64; i++) {
    const t1 = h + u32(rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + u32(g ^ e & (f ^ g)) + k[i] + w[i];
    const t2 = u32(rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + u32(a & b | c & (a | b));
    h = g;
    g = f;
    f = e;
    e = u32(d + t1);
    d = c;
    c = b;
    b = a;
    a = u32(t1 + t2);
  }
  return [a, b, c, d, e, f, g, h];
}
function expand(w, firstWord = 16) {
  for (let i = firstWord; i < 64; i++) w.push(u32(sigma1(w[i - 2]) + w[i - 7] + sigma0(w[i - 15]) + w[i - 16]));
}
function initialState(data) {
  const w = new Array(14).fill(0);
  w.push(data[0] << 16 | data[1] << 8 | data[2]);
  w.push(u32(data[3] << 24 | data[4] << 16 | data[5] << 8 | data[6]));
  for (let i = 16; i < 30; i++) {
    let value = SHA256_SCHEDULE[i - 16];
    if (i - 2 >= 14) value += i === 16 ? u32(sigma1(w[i - 2]) ^ SIGMA1_ADJUSTMENT) : sigma1(w[i - 2]);
    if (i - 7 >= 14) value += w[i - 7];
    if (i - 15 >= 14) value += i === 29 ? u32(sigma0(w[i - 15]) ^ SIGMA0_ADJUSTMENT) : sigma0(w[i - 15]);
    w.push(u32(value));
  }
  w.push(u32(sigma1(w[28]) + w[23] + sigma0(w[15]) + w[14] + SHA256_ADJUSTMENT - K[14]));
  expand(w, 31);
  const working = rounds(SHA256_STATE, w, 14);
  return SHA256_INITIAL.map((x, i) => u32(x + working[i]));
}
function sha256Digest(data) {
  if (data.length < 7) throw new Error("The token salt must have at least seven bytes.");
  const length = 57 + data.length;
  const zeros = ((55 - length) % 64 + 64) % 64;
  const padded = new Uint8Array(data.length - 7 + 1 + zeros + 8);
  padded.set(data.subarray(7));
  padded[data.length - 7] = 128;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padded.length - 8, BigInt(length * 8));
  let state = initialState(data);
  for (let offset = 0; offset < padded.length; offset += 64) {
    const w = [];
    for (let i = 0; i < 16; i++) w.push(view.getUint32(offset + i * 4));
    expand(w);
    const working = rounds(state, w);
    state = state.map((x, i) => u32(x + working[i]));
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  state.forEach((x, i) => outView.setUint32(i * 4, x));
  return out;
}
function wordsLe4Even(data) {
  const padded = new Uint8Array(Math.ceil(data.length / 4) * 4);
  padded.set(data);
  const view = new DataView(padded.buffer);
  const words = [];
  for (let i = 0; i < padded.length; i += 4) words.push(view.getUint32(i, true));
  if (words.length % 2) words.push(0);
  return words;
}
function cs64Digest(data, digest) {
  const dv = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const keyA = u32(dv.getUint32(0, true) | 1);
  const keyB = u32(dv.getUint32(4, true) | 1);
  const factors = [mul(keyA, CS64_FACTOR), mul(keyB, CS64_FACTOR)];
  const terms = CS64_COEFFICIENTS.map(([coefficient], i) => mul(coefficient, factors[i % 2]));
  const offsets = CS64_COEFFICIENTS.map(([, offset]) => offset);
  const prefixed = new Uint8Array(data.length + 1);
  prefixed.set(data, 1);
  wordsLe4Even(prefixed).forEach((word, i) => {
    let term = mul(word, i % 2 === 0 ? keyA : keyB);
    let offset = mul(rol16(word), i % 2 === 0 ? 4010109435 : 3273069531);
    if (i === 0) {
      term += mul(CS64_ADJUSTMENT0, factors[0]);
      offset += CS64_ADJUSTMENT1;
    }
    terms.push(u32(term));
    offsets.push(u32(offset));
  });
  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i];
    const y = terms[i + 1];
    let t = rol16(u32(offsets[i] + x));
    let q = mul(t, 1995771700);
    swapAcc += u32(mul(rol16(q), 3287280279) + q);
    t = rol16(u32(offsets[i + 1] + y));
    q = mul(t, 411160124);
    swapLast = u32(mul(rol16(q), 901586633) + q);
    swapAcc = u32(swapAcc + swapLast);
    state = u32(mul(state, keyA) + x);
    state = mul(rol16(state), 3482890513);
    state = mul(rol16(state), 2265471903);
    state = mul(rol16(state), 315537773);
    state = mul(rol16(state), 629022083);
    acc += state;
    t = u32(mul(state, keyB) + y);
    t = mul(rol16(t), 2725517045);
    t = mul(rol16(t), 3548616447);
    state = mul(rol16(mul(rol16(t), 2090019721)), 3215236969);
    acc = u32(acc + state);
  }
  return [u32(swapLast ^ state), u32(swapAcc ^ acc)];
}
var hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
var cached = null;
function secMsGec(unixSeconds) {
  let seconds = Math.floor(unixSeconds) + WIN_EPOCH;
  seconds -= seconds % 300;
  const ticks = (BigInt(seconds) * 10000000n).toString();
  if (cached && cached.ticks === ticks) return cached.token;
  const data = new TextEncoder().encode(ticks + TRUSTED_CLIENT_TOKEN);
  const digest = sha256Digest(data);
  const [first, second] = cs64Digest(data, digest);
  const cs64 = new Uint8Array(8);
  const view = new DataView(cs64.buffer);
  view.setUint32(0, first, true);
  view.setUint32(4, second, true);
  const token = `${hex(cs64)}-${hex(digest)}`;
  cached = { ticks, token };
  return token;
}

// src/edge-client.ts
var BASE_URL = "speech.platform.bing.com/consumer/speech/synthesize/readaloud";
var WSS_URL = `wss://${BASE_URL}/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}`;
var VOICE_LIST_URL = `https://${BASE_URL}/voices/list?trustedclienttoken=${TRUSTED_CLIENT_TOKEN}`;
var CHROMIUM_FULL_VERSION = "143.0.3650.75";
var CHROMIUM_MAJOR_VERSION = CHROMIUM_FULL_VERSION.split(".")[0];
var SEC_MS_GEC_VERSION = `2-${CHROMIUM_FULL_VERSION}`;
var BASE_HEADERS = {
  "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROMIUM_MAJOR_VERSION}.0.0.0 Safari/537.36 Edg/${CHROMIUM_MAJOR_VERSION}.0.0.0`,
  "Accept-Encoding": "gzip, deflate, br",
  "Accept-Language": "en-US,en;q=0.9"
};
var WSS_HEADERS = {
  "Pragma": "no-cache",
  "Cache-Control": "no-cache",
  "Origin": "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
  ...BASE_HEADERS
};
var VOICE_HEADERS = {
  "Authority": "speech.platform.bing.com",
  "Sec-CH-UA": `" Not;A Brand";v="99", "Microsoft Edge";v="${CHROMIUM_MAJOR_VERSION}", "Chromium";v="${CHROMIUM_MAJOR_VERSION}"`,
  "Sec-CH-UA-Mobile": "?0",
  "Accept": "*/*",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Dest": "empty",
  ...BASE_HEADERS
};
var HUNGARIAN_VOICE = "hu-HU-NoemiNeural";
var FALLBACK_VOICE = "en-US-EmmaMultilingualNeural";
var BUILT_IN_VOICES = [
  { name: "hu-HU-NoemiNeural", locale: "hu-HU", gender: "Female" },
  { name: "hu-HU-TamasNeural", locale: "hu-HU", gender: "Male" },
  { name: "en-US-EmmaMultilingualNeural", locale: "en-US", gender: "Female" },
  { name: "en-US-AndrewMultilingualNeural", locale: "en-US", gender: "Male" },
  { name: "en-GB-SoniaNeural", locale: "en-GB", gender: "Female" }
];
var PREFERRED = {
  hu: HUNGARIAN_VOICE,
  en: FALLBACK_VOICE
};
function edgeVoiceName(v) {
  let name = v.name.startsWith(v.locale + "-") ? v.name.slice(v.locale.length + 1) : v.name;
  name = name.replace(/Neural$/, "");
  const words = name.split(/(?<=[a-z])(?=[A-Z])/);
  return [words[0], ...words.slice(1).map((w) => w.toLowerCase())].join(" ");
}
function chooseEdgeVoice(list, chosen, locales) {
  if (chosen) return chosen;
  for (const locale of locales) {
    const [language, country] = locale.split(/[-_]/);
    const preferred = PREFERRED[language.toLowerCase()];
    if (preferred) return preferred;
    const exact = country && list.find((v) => v.locale.toLowerCase() === `${language}-${country}`.toLowerCase());
    if (exact) return exact.name;
    const same = list.find((v) => v.locale.split("-")[0].toLowerCase() === language.toLowerCase());
    if (same) return same.name;
  }
  return FALLBACK_VOICE;
}
function localeOfVoice(name) {
  const m = /^([a-z]{2,3}-[A-Za-z]{2,4}(?:-[A-Za-z]+)?)-[A-Z]/.exec(name);
  return m ? m[1] : "";
}
function cleanText(text) {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
}
function escapeXml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function prosodyRate(speed) {
  const percent = Math.round((speed - 1) * 100);
  return (percent < 0 ? "-" : "+") + Math.abs(percent) + "%";
}
function dateString(date) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const two = (n) => String(n).padStart(2, "0");
  return `${days[date.getUTCDay()]} ${months[date.getUTCMonth()]} ${two(date.getUTCDate())} ${date.getUTCFullYear()} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
}
function configMessage(date) {
  return `X-Timestamp:${dateString(date)}\r
Content-Type:application/json; charset=utf-8\r
Path:speech.config\r
\r
{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r
`;
}
function ssmlMessage(requestId, date, voice, speed, text) {
  return `X-RequestId:${requestId}\r
Content-Type:application/ssml+xml\r
X-Timestamp:${dateString(date)}Z\r
Path:ssml\r
\r
<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${escapeXml(voice)}'><prosody pitch='+0Hz' rate='${prosodyRate(speed)}' volume='+0%'>` + escapeXml(cleanText(text)) + "</prosody></voice></speak>";
}
function parseHeaders(text) {
  const headers = /* @__PURE__ */ new Map();
  for (const line of text.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) headers.set(line.slice(0, colon), line.slice(colon + 1));
  }
  return headers;
}
var ServiceError = class extends Error {
  constructor(message, status, date) {
    super(message);
    this.status = status;
    this.date = date;
  }
};
var WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
function frame(opcode, payload) {
  const mask2 = crypto.randomBytes(4);
  const n = payload.length;
  const head = n < 126 ? 2 : n < 65536 ? 4 : 10;
  const out = Buffer.alloc(head + 4 + n);
  out[0] = 128 | opcode;
  if (n < 126) {
    out[1] = 128 | n;
  } else if (n < 65536) {
    out[1] = 128 | 126;
    out.writeUInt16BE(n, 2);
  } else {
    out[1] = 128 | 127;
    out.writeBigUInt64BE(BigInt(n), 2);
  }
  mask2.copy(out, head);
  for (let i = 0; i < n; i++) out[head + 4 + i] = payload[i] ^ mask2[i & 3];
  return out;
}
function openSocket(url, headers, h) {
  const u = new URL(url);
  const secure = u.protocol === "wss:";
  const key = crypto.randomBytes(16).toString("base64");
  let socket = null;
  let ended = false;
  const end = (err) => {
    if (ended) return;
    ended = true;
    if (socket) socket.destroy();
    h.onEnd(err);
  };
  const options = {
    hostname: u.hostname,
    port: u.port || (secure ? 443 : 80),
    path: u.pathname + u.search,
    method: "GET",
    headers: {
      ...headers,
      "Connection": "Upgrade",
      "Upgrade": "websocket",
      "Sec-WebSocket-Key": key,
      "Sec-WebSocket-Version": "13"
    }
  };
  const req = secure ? https.request(options) : http.request(options);
  req.on("error", (err) => end(new ServiceError(err.message)));
  req.on("response", (res) => {
    res.resume();
    const date = typeof res.headers.date === "string" ? res.headers.date : void 0;
    end(new ServiceError(`The speech service refused the connection (HTTP ${res.statusCode}).`, res.statusCode, date));
  });
  req.on("upgrade", (res, sock, head) => {
    socket = sock;
    const expected = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
    if (res.headers["sec-websocket-accept"] !== expected) {
      end(new ServiceError("The speech service answered with an invalid WebSocket handshake."));
      return;
    }
    sock.setNoDelay(true);
    let buffer = head.length ? Buffer.from(head) : Buffer.alloc(0);
    let fragments = [];
    let fragmentOpcode = 0;
    const parse = () => {
      for (; ; ) {
        if (buffer.length < 2) return;
        const fin = (buffer[0] & 128) !== 0;
        const opcode = buffer[0] & 15;
        const masked = (buffer[1] & 128) !== 0;
        let length = buffer[1] & 127;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        const maskAt = offset;
        if (masked) offset += 4;
        if (buffer.length < offset + length) return;
        let payload = buffer.subarray(offset, offset + length);
        if (masked) {
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= buffer[maskAt + (i & 3)];
        }
        buffer = buffer.subarray(offset + length);
        if (opcode === 8) {
          end();
          return;
        } else if (opcode === 9) {
          if (!ended) sock.write(frame(10, payload));
        } else if (opcode === 0 || opcode === 1 || opcode === 2) {
          if (opcode !== 0) {
            fragmentOpcode = opcode;
            fragments = [];
          }
          fragments.push(payload);
          if (fin) {
            const data = fragments.length === 1 ? fragments[0] : Buffer.concat(fragments);
            fragments = [];
            if (fragmentOpcode === 1) h.onText(data.toString("utf8"));
            else h.onBinary(Buffer.from(data));
            if (ended) return;
          }
        }
      }
    };
    sock.on("data", (data) => {
      buffer = buffer.length ? Buffer.concat([buffer, data]) : data;
      parse();
    });
    sock.on("error", (err) => end(new ServiceError(err.message)));
    sock.on("close", () => end());
    h.onOpen();
    if (buffer.length) parse();
  });
  req.end();
  return {
    send(text) {
      if (socket && !ended) socket.write(frame(1, Buffer.from(text, "utf8")));
    },
    close() {
      if (ended) return;
      if (socket) {
        try {
          socket.write(frame(8, Buffer.from([3, 232])));
        } catch {
        }
      } else {
        req.destroy();
      }
      end();
    }
  };
}
function trimEnd(samples, rate, keep = 0.3, threshold = 0.01) {
  let last = samples.length - 1;
  while (last >= 0 && Math.abs(samples[last]) < threshold) last--;
  if (last < 0) return samples;
  const end = Math.min(samples.length, last + 1 + Math.round(keep * rate));
  return end < samples.length ? samples.subarray(0, end) : samples;
}
var clockSkew = 0;
function muidCookie() {
  return `muid=${crypto.randomBytes(16).toString("hex").toUpperCase()};`;
}
function now() {
  return Date.now() / 1e3 + clockSkew;
}
function adjustClock(err) {
  if (err.status !== 403 || !err.date) return false;
  const server = Date.parse(err.date);
  if (Number.isNaN(server)) return false;
  clockSkew += server / 1e3 - now();
  return true;
}
var EdgeClient = class {
  constructor({ decode, onAudio, onError, timers = window, timeoutSeconds = 15, url = WSS_URL }) {
    this.voice = HUNGARIAN_VOICE;
    this.speed = 1;
    this.jobs = /* @__PURE__ */ new Map();
    this.decode = decode;
    this.onAudio = onAudio;
    this.onError = onError;
    this.timers = timers;
    this.timeoutMs = timeoutSeconds * 1e3;
    this.url = url;
  }
  /** The voice and speed of the sentences asked for from now on. */
  setVoice(voice, speed) {
    this.voice = voice;
    this.speed = speed;
  }
  /** Asks for a sentence; its audio comes to `onAudio`, a failure to `onError` with { id }. */
  speak(id, text) {
    const job = { id, socket: null, timer: void 0, done: false };
    this.jobs.set(id, job);
    job.timer = this.timers.setTimeout(() => {
      this.fail(job, new Error(`Microsoft's speech service did not answer in ${this.timeoutMs / 1e3} seconds.`));
    }, this.timeoutMs);
    this.connect(job, text, this.voice, this.speed, false);
  }
  connect(job, text, voice, speed, retried) {
    const audio = [];
    let finished = false;
    const url = `${this.url}&ConnectionId=${crypto.randomUUID().replace(/-/g, "")}&Sec-MS-GEC=${secMsGec(now())}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
    job.socket = openSocket(url, { ...WSS_HEADERS, Cookie: muidCookie() }, {
      onOpen: () => {
        const date = new Date(now() * 1e3);
        job.socket?.send(configMessage(date));
        job.socket?.send(ssmlMessage(crypto.randomUUID().replace(/-/g, ""), date, voice, speed, text));
      },
      onText: (message) => {
        const split = message.indexOf("\r\n\r\n");
        const path4 = parseHeaders(split === -1 ? message : message.slice(0, split)).get("Path");
        if (path4 !== "turn.end") return;
        finished = true;
        job.socket?.close();
        void this.deliver(job, audio);
      },
      onBinary: (data) => {
        if (data.length < 2) return;
        const headerLength = data.readUInt16BE(0);
        if (headerLength + 2 > data.length) return;
        const headers = parseHeaders(data.subarray(2, 2 + headerLength).toString("utf8"));
        if (headers.get("Path") !== "audio" || headers.get("Content-Type") !== "audio/mpeg") return;
        const body = data.subarray(2 + headerLength);
        if (body.length) audio.push(body);
      },
      onEnd: (err) => {
        if (finished || job.done) return;
        if (err && !retried && adjustClock(err)) {
          this.connect(job, text, voice, speed, true);
          return;
        }
        this.fail(job, new Error(err ? `Could not reach Microsoft's speech service: ${err.message}` : "Microsoft's speech service closed the connection before the sentence was finished."));
      }
    });
  }
  async deliver(job, audio) {
    if (job.done) return;
    const mp3 = Buffer.concat(audio);
    let decoded = { samples: new Float32Array(0), rate: 24e3 };
    if (mp3.length) {
      try {
        const copy = mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.length);
        decoded = await this.decode(copy);
      } catch (err) {
        this.fail(job, new Error(`Could not decode the audio: ${err instanceof Error ? err.message : String(err)}`));
        return;
      }
    }
    if (job.done) return;
    this.finish(job);
    this.onAudio(job.id, trimEnd(decoded.samples, decoded.rate), decoded.rate, true);
  }
  finish(job) {
    job.done = true;
    this.timers.clearTimeout(job.timer);
    if (this.jobs.get(job.id) === job) this.jobs.delete(job.id);
  }
  fail(job, err) {
    if (job.done) return;
    this.finish(job);
    job.socket?.close();
    this.onError(err, { id: job.id });
  }
  /** Drops every sentence asked for and not yet delivered. */
  cancel() {
    for (const job of [...this.jobs.values()]) {
      this.finish(job);
      job.socket?.close();
    }
  }
  stop() {
    this.cancel();
  }
};
function fetchEdgeVoices(retried = false) {
  const url = `${VOICE_LIST_URL}&Sec-MS-GEC=${secMsGec(now())}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`;
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { ...VOICE_HEADERS, Cookie: muidCookie() } }, (res) => {
      const date = typeof res.headers.date === "string" ? res.headers.date : void 0;
      if (res.statusCode !== 200) {
        res.resume();
        const err = new ServiceError(`The voice list could not be loaded (HTTP ${res.statusCode}).`, res.statusCode, date);
        if (!retried && adjustClock(err)) fetchEdgeVoices(true).then(resolve, reject);
        else reject(err);
        return;
      }
      const encoding = String(res.headers["content-encoding"] || "");
      const stream = encoding === "gzip" ? res.pipe(zlib.createGunzip()) : encoding === "deflate" ? res.pipe(zlib.createInflate()) : encoding === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
      const parts = [];
      stream.on("data", (d) => parts.push(d));
      stream.on("error", (err) => reject(err));
      stream.on("end", () => {
        try {
          const list = JSON.parse(Buffer.concat(parts).toString("utf8"));
          if (!Array.isArray(list)) throw new Error("The voice list is not a list.");
          const voices = [];
          for (const entry of list) {
            if (typeof entry.ShortName !== "string" || typeof entry.Locale !== "string") continue;
            voices.push({
              name: entry.ShortName,
              locale: entry.Locale,
              gender: typeof entry.Gender === "string" ? entry.Gender : ""
            });
          }
          if (!voices.length) throw new Error("The voice list is empty.");
          resolve(voices);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
    req.on("error", (err) => reject(new Error(`Could not reach Microsoft's speech service: ${err.message}`)));
    req.setTimeout(15e3, () => req.destroy(new Error("no answer in 15 seconds")));
  });
}

// src/calibre.ts
var fs2 = __toESM(require("fs"));
var os = __toESM(require("os"));
var path2 = __toESM(require("path"));
var import_child_process2 = require("child_process");
var FLATPAK_ID = "com.calibre_ebook.calibre";
function candidates({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const direct = (file) => ({ file, command: file, args: [], label: file });
  const list = [];
  if (platform === "win32") {
    for (const base of [
      env.ProgramFiles,
      env["ProgramFiles(x86)"],
      env.ProgramW6432,
      env.LOCALAPPDATA && path2.win32.join(env.LOCALAPPDATA, "Programs")
    ]) {
      if (base) list.push(direct(path2.win32.join(base, "Calibre2", "calibre-debug.exe")));
    }
    list.push(direct("C:\\Program Files\\Calibre2\\calibre-debug.exe"));
  } else if (platform === "darwin") {
    list.push(direct("/Applications/calibre.app/Contents/MacOS/calibre-debug"));
    list.push(direct(path2.join(home, "Applications", "calibre.app", "Contents", "MacOS", "calibre-debug")));
  } else {
    list.push(direct("/opt/calibre/calibre-debug"));
    list.push(direct(path2.join(home, "calibre-bin", "calibre", "calibre-debug")));
    list.push(direct("/usr/bin/calibre-debug"));
    list.push(direct("/usr/local/bin/calibre-debug"));
    for (const root of [path2.join(home, ".local", "share", "flatpak"), "/var/lib/flatpak"]) {
      list.push({
        file: path2.join(root, "app", FLATPAK_ID),
        command: "flatpak",
        args: ["run", "--command=calibre-debug", FLATPAK_ID],
        scriptDir: path2.join(home, ".var", "app", FLATPAK_ID, "data", "obsidian-read-aloud"),
        label: `Flatpak (${FLATPAK_ID})`
      });
    }
  }
  const seen = /* @__PURE__ */ new Set();
  return list.filter((c) => !seen.has(c.file) && seen.add(c.file));
}
function defaultExists(file) {
  if (!process.env.FLATPAK_ID) return fs2.existsSync(file);
  try {
    return (0, import_child_process2.spawnSync)("flatpak-spawn", ["--host", "test", "-e", file], { timeout: 5e3 }).status === 0;
  } catch {
    return false;
  }
}
function configuredPath(typed, platform = process.platform, isDir = defaultIsDir) {
  let file = typed.trim().replace(/^["']+|["']+$/g, "").trim();
  const join4 = (...parts) => platform === "win32" ? path2.win32.join(...parts) : path2.posix.join(...parts);
  if (platform === "darwin" && /\.app\/?$/.test(file)) {
    file = join4(file, "Contents", "MacOS", "calibre-debug");
  } else if (isDir(file)) {
    file = join4(file, platform === "win32" ? "calibre-debug.exe" : "calibre-debug");
  }
  return file;
}
function defaultIsDir(file) {
  try {
    return fs2.statSync(file).isDirectory();
  } catch {
    return false;
  }
}
function findCalibre(configured, opts = {}) {
  const exists = opts.exists ?? defaultExists;
  if (configured && configured.trim()) {
    const file = configuredPath(configured, opts.platform, opts.isDir);
    return { file, command: file, args: [], label: file };
  }
  return candidates(opts).find((c) => exists(c.file)) || null;
}

// src/voices.ts
var QUALITY_ORDER = ["medium", "high", "low", "x_low", ""];
var languageNames = /* @__PURE__ */ new Map();
function languageName(lang) {
  if (!lang) return "Other";
  if (!languageNames.has(lang)) {
    let name = lang;
    try {
      name = new Intl.DisplayNames(["en"], { type: "language" }).of(lang.replace("_", "-")) || lang;
    } catch {
    }
    languageNames.set(lang, name);
  }
  return languageNames.get(lang) ?? lang;
}
function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}
function voiceName(v) {
  const name = capitalize(v.name.replace(/_/g, " "));
  return v.quality ? `${name} (${v.quality.replace("_", " ")})` : name;
}
function voiceLabel(v) {
  return `${languageName(v.lang)} \u2013 ${voiceName(v)}`;
}
function byLanguageThenName(a, b) {
  return languageName(a.lang).localeCompare(languageName(b.lang)) || a.name.localeCompare(b.name) || QUALITY_ORDER.indexOf(a.quality) - QUALITY_ORDER.indexOf(b.quality);
}
function languages(voices) {
  const langs = [...new Set(voices.map((v) => v.lang))];
  return langs.map((lang) => ({ lang, label: languageName(lang) })).sort((a, b) => a.label.localeCompare(b.label));
}
function preferredLanguage(voices, locales) {
  const langs = voices.map((v) => v.lang);
  for (const locale of locales) {
    const [language, country] = locale.split(/[-_]/);
    const exact = country !== void 0 && langs.find((l) => l === `${language}_${country.toUpperCase()}`);
    if (exact) return exact;
    const same = langs.find((l) => l.split("_")[0] === language);
    if (same) return same;
  }
  return langs.find((l) => l === "en_US") || langs[0] || null;
}
function chooseVoice(voices, chosen, locales) {
  const installed = voices.filter((v) => v.installed);
  if (installed.some((v) => v.key === chosen)) return chosen;
  if (!installed.length) return null;
  const lang = preferredLanguage(installed, locales);
  const fitting = installed.filter((v) => v.lang === lang).sort(byLanguageThenName);
  return (fitting[0] || installed[0]).key;
}
var SAMPLES = {
  ar: "\u0645\u0631\u062D\u0628\u0627\u060C \u0647\u0630\u0627 \u0647\u0648 \u0635\u0648\u062A\u064A.",
  ca: "Hola, aix\xED sona aquesta veu.",
  cs: "Dobr\xFD den, takto zn\xED tento hlas.",
  cy: "Helo, dyma sut mae'r llais hwn yn swnio.",
  da: "Hej, s\xE5dan lyder denne stemme.",
  de: "Hallo, so klingt diese Stimme.",
  el: "\u0393\u03B5\u03B9\u03B1 \u03C3\u03B1\u03C2, \u03AD\u03C4\u03C3\u03B9 \u03B1\u03BA\u03BF\u03CD\u03B3\u03B5\u03C4\u03B1\u03B9 \u03B1\u03C5\u03C4\u03AE \u03B7 \u03C6\u03C9\u03BD\u03AE.",
  en: "Hello, this is how this voice sounds.",
  es: "Hola, as\xED suena esta voz.",
  fi: "Hei, t\xE4lt\xE4 t\xE4m\xE4 \xE4\xE4ni kuulostaa.",
  fr: "Bonjour, voici comment sonne cette voix.",
  hu: "J\xF3 napot, \xEDgy sz\xF3l ez a hang.",
  is: "Hall\xF3, svona hlj\xF3mar \xFEessi r\xF6dd.",
  it: "Ciao, ecco come suona questa voce.",
  nl: "Hallo, zo klinkt deze stem.",
  no: "Hei, slik h\xF8res denne stemmen ut.",
  pl: "Dzie\u0144 dobry, tak brzmi ten g\u0142os.",
  pt: "Ol\xE1, \xE9 assim que esta voz soa.",
  ro: "Bun\u0103 ziua, a\u0219a sun\u0103 aceast\u0103 voce.",
  ru: "\u0417\u0434\u0440\u0430\u0432\u0441\u0442\u0432\u0443\u0439\u0442\u0435, \u0442\u0430\u043A \u0437\u0432\u0443\u0447\u0438\u0442 \u044D\u0442\u043E\u0442 \u0433\u043E\u043B\u043E\u0441.",
  sk: "Dobr\xFD de\u0148, takto znie tento hlas.",
  sl: "Pozdravljeni, tako zveni ta glas.",
  sr: "\u0417\u0434\u0440\u0430\u0432\u043E, \u043E\u0432\u0430\u043A\u043E \u0437\u0432\u0443\u0447\u0438 \u043E\u0432\u0430\u0458 \u0433\u043B\u0430\u0441.",
  sv: "Hej, s\xE5 h\xE4r l\xE5ter den h\xE4r r\xF6sten.",
  tr: "Merhaba, bu ses b\xF6yle duyuluyor.",
  uk: "\u0414\u043E\u0431\u0440\u0438\u0439 \u0434\u0435\u043D\u044C, \u0442\u0430\u043A \u0437\u0432\u0443\u0447\u0438\u0442\u044C \u0446\u0435\u0439 \u0433\u043E\u043B\u043E\u0441.",
  vi: "Xin ch\xE0o, \u0111\xE2y l\xE0 gi\u1ECDng n\xF3i n\xE0y.",
  zh: "\u4F60\u597D\uFF0C\u8FD9\u662F\u8FD9\u4E2A\u58F0\u97F3\u7684\u6548\u679C\u3002"
};
function sampleText(v) {
  const language = (v.lang || "").split("_")[0];
  return SAMPLES[language] || `${capitalize(v.name)}.`;
}

// src/highlight.ts
var import_state = require("@codemirror/state");
var import_view = require("@codemirror/view");
var setReading = import_state.StateEffect.define();
function decorations() {
  return import_view.Decoration.none;
}
function mapRange(changes, r) {
  const from = changes.mapPos(r.from, 1);
  return { from, to: Math.max(from, changes.mapPos(r.to, -1)) };
}
var readingField = import_state.StateField.define({
  create: () => ({ range: null, deco: import_view.Decoration.none }),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setReading)) {
        const r = e.value;
        if (!r) return { range: null, deco: import_view.Decoration.none };
        const range2 = { from: r.from, to: r.to, block: { from: r.block.from, to: r.block.to } };
        return { range: range2, deco: decorations() };
      }
    }
    if (!value.range || !tr.docChanged) return value;
    const range = { ...mapRange(tr.changes, value.range), block: mapRange(tr.changes, value.range.block) };
    return { range, deco: decorations() };
  },
  provide: (f) => import_view.EditorView.decorations.from(f, (v) => v.deco)
});
function showReading(view, range, scroll) {
  const effects = [setReading.of(range)];
  if (range && scroll) effects.push(import_view.EditorView.scrollIntoView(range.from, { y: "nearest", yMargin: 80 }));
  view.dispatch({ effects });
}
function readingRange(view) {
  const value = view.state.field(readingField, false);
  return value ? value.range : null;
}

// HELP.md
var HELP_default = "# Read Aloud \u2013 user guide\n\nRead Aloud reads the open note aloud, sentence by sentence, and softly\nhighlights the sentence being read. The voice is **Piper**, a neural text-to-speech\nengine that runs on your own computer: no internet connection is needed\nwhile reading, and your notes never leave your computer.\n\nInstead of Piper, Read Aloud can also read with **Microsoft Edge's online\nvoices**, which sound clearer in some languages (Hungarian, for one). They\nneed no calibre, but they work only online and **send the text being read\nto Microsoft's servers**; see *Microsoft Edge voices (online)* below.\n\nRead Aloud works on **Windows, macOS and Linux** desktops (not on phones or\ntablets), with **Obsidian 1.13.1 or newer** (Settings \u2192 About shows your\nversion; update it there if needed). Setting it up takes three steps:\n\n1. Install calibre, which brings Piper with it.\n2. Install the plugin in your vault.\n3. Download a voice in the plugin's settings.\n\n## Why calibre?\n\nPiper exists for Windows, macOS and Linux as a program of its own too, but\nRead Aloud uses the Piper built into **calibre**, the free e-book manager\n(calibre-ebook.com). calibre has a one-click installer on every system,\nkeeps Piper up to date, and knows where to download voices from, in 58\nlanguages. You don't have to use calibre itself for anything; it only has\nto be installed. If you already listen to books with calibre's e-book\nviewer, Read Aloud uses the same voices.\n\n**calibre 8.8 or newer** is needed (from August 2025); the newest version is\nbest.\n\n## 1. Install calibre\n\n### Windows\n\n1. Go to calibre-ebook.com/download_windows and download the installer\n   (*calibre 64bit*).\n2. Run it and click through with the default settings. calibre goes to\n   `C:\\Program Files\\Calibre2`, where Read Aloud finds it by itself.\n\n**Portable calibre** (e.g. on a USB drive or without admin rights) works\ntoo, but Read Aloud cannot find it by itself: enter the full path of its\n`calibre-debug.exe` in the settings, under *Advanced \u2192 Path of\ncalibre-debug*, e.g. `D:\\Calibre Portable\\Calibre\\calibre-debug.exe`.\n\n### macOS\n\n1. Go to calibre-ebook.com/download_osx and download the `.dmg` file.\n2. Open it and drag **calibre** into **Applications**.\n3. Start calibre once from Applications, so macOS lets it run. After that\n   you can close it.\n\nRead Aloud finds calibre in `/Applications` (or in `Applications` in your\nhome folder).\n\n### Linux\n\nMost distributions' own calibre packages are **too old** (Debian 13 and\nUbuntu 24.04, for example, have calibre versions without the built-in\nPiper). Check with `calibre --version` in a terminal: if it says 8.8 or\nmore, you are done. Otherwise use one of these:\n\n**Official installer (recommended).** In a terminal:\n\n```bash\nsudo -v && wget -nv -O- https://download.calibre-ebook.com/linux-installer.sh | sudo sh /dev/stdin\n```\n\nThis puts calibre in `/opt/calibre`, and running it again later updates it.\nIf it complains about missing libraries, install them first; on\nDebian/Ubuntu:\n\n```bash\nsudo apt install wget xz-utils xdg-utils libegl1 libopengl0 libxcb-cursor0\n```\n\nWithout admin rights, calibre can go into your home folder instead:\n\n```bash\nwget -nv -O- https://download.calibre-ebook.com/linux-installer.sh | sh /dev/stdin install_dir=~/calibre-bin isolated=y\n```\n\n**Flatpak** (from Flathub):\n\n```bash\nflatpak install flathub com.calibre_ebook.calibre\n```\n\nRead Aloud finds calibre in any of these places by itself.\n\n**If Obsidian itself is a Flatpak:** Obsidian's sandbox cannot start\nprograms outside it unless you allow it. Allow it once with:\n\n```bash\nflatpak override --user --talk-name=org.freedesktop.Flatpak md.obsidian.Obsidian\n```\n\nThen restart Obsidian. (The AppImage or `.deb` version of Obsidian needs\nnone of this.)\n\n## 2. Install the plugin\n\nRead Aloud is not in Obsidian's community plugin list, so it is installed\nby hand:\n\n1. In your vault, open the hidden `.obsidian` folder, then `plugins` in it\n   (create `plugins` if it is not there). Hidden folders are shown with\n   Ctrl+H in most Linux file managers and Cmd+Shift+. in the macOS Finder;\n   on Windows, `.obsidian` is visible as it is.\n2. In it, create a folder named `read-aloud`.\n3. Put these three files from the plugin's GitHub page\n   (github.com/laszlorepassy/obsidian-read-aloud) into that folder:\n   `main.js`, `manifest.json` and `styles.css`.\n4. In Obsidian: **Settings \u2192 Community plugins**. If community plugins are\n   off, turn them on (\"Turn on community plugins\"). Click the refresh\n   button next to *Installed plugins*, then turn on **Read Aloud**.\n\nTo update the plugin later, replace the three files, then turn Read Aloud\noff and on again (or restart Obsidian).\n\n## 3. Download a voice\n\nOpen **Settings \u2192 Read Aloud**.\n\n1. Under **Speech engine**, a \u2713 with calibre's version shows that calibre\n   was found. If it shows \u2717, see Troubleshooting.\n2. Under **Download voices**, choose a **language**. Read Aloud offers the\n   language of your system first.\n3. Choose a **voice to download** and click **Download**. Voices are\n   20\u2013120 MB; the progress is shown under the voice.\n   - Quality: *medium* is a good balance of sound and speed; *high* sounds\n     a bit better but is slower; *low* and *x low* are the smallest.\n   - A \u2713 after a name means that voice is already installed.\n4. The voice just downloaded becomes the one that reads. Click **Listen\n   to this voice** to hear it.\n\nYou can download as many voices as you like and switch between them under\n**Voice**. The voices are stored in calibre's own folder, so calibre's\ne-book viewer can use them too, and they need downloading only once per\ncomputer.\n\n## Microsoft Edge voices (online)\n\nUnder **Settings \u2192 Read Aloud \u2192 Speech engine**, choose **Microsoft Edge\nvoices (online)**. Nothing needs installing (calibre is not needed for\nthem), and the voices are ready at once: some 300, in about 75 languages,\namong them two Hungarian ones, **No\xE9mi** (`hu-HU-NoemiNeural`, a clear\nfemale voice, chosen by itself for Hungarian systems) and **Tam\xE1s**\n(`hu-HU-TamasNeural`). Choose the voice under **Voice**, and click\n**Listen to this voice** to hear it.\n\nBefore choosing them, know this:\n\n- **Your text goes to Microsoft.** Every sentence read is sent to\n  Microsoft's speech service (speech.platform.bing.com) to be turned into\n  speech. Don't use these voices for notes that must stay on your computer;\n  Piper is there for them.\n- **It is not an official interface.** Read Aloud speaks to the service the\n  way Microsoft Edge's own *Read aloud* does (as the open-source edge-tts\n  project does). Microsoft does not offer it for other programs, and may\n  change or close it at any time; Read Aloud then says it could not reach\n  the service, and Piper still works.\n- **An internet connection is needed** while reading. Each sentence takes\n  about a second to arrive; the next sentence is fetched while the current\n  one is read, so normally there is no wait between them.\n\nEverything else (the highlight, pause, skipping, the pause between\nparagraphs, the speed) works the same as with Piper. The speed takes\neffect from the next sentence.\n\n## Reading\n\n### Starting\n\n- **Speaker icon** in the left ribbon: starts at the cursor.\n- **Right-click** in the text \u2192 **Read aloud from here**: starts at the\n  sentence you clicked.\n- **Command palette** (Ctrl+P, Cmd+P on a Mac):\n  - *Read Aloud: Read from the cursor*\n  - *Read Aloud: Read note from the start*\n\nIn reading view, reading starts at the top of the screen.\n\nThe first start takes a few seconds while calibre starts and the voice\nloads; meanwhile the status bar shows \"Starting\u2026\". After that, reading\nstarts almost immediately, and the next sentence is prepared while the\ncurrent one is read, so there are no waits between them.\n\n### Controls while reading\n\nWhile reading, the controls appear in the status bar at the bottom right:\n\n| Button | What it does |\n|---|---|\n| \u2039 | Back one sentence (or, more than two seconds into a sentence, to its start) |\n| \u23F8 / \u25B6 | Pause / resume |\n| \u203A | Forward one sentence |\n| \u23F9 | Stop |\n\nThe speaker icon in the ribbon also pauses and resumes.\n\nThese are commands too, and you can give them hotkeys under\n**Settings \u2192 Hotkeys** (search for \"Read Aloud\"):\n\n- *Pause / resume*\n- *Stop reading*\n- *Next sentence* / *Previous sentence*\n- *Next paragraph* / *Previous paragraph* \u2013 skips to the start of the next\n  paragraph, or back to the start of the previous one\n\nTip: Ctrl+Alt+Space for pause/resume, Ctrl+Alt+\u2192 / Ctrl+Alt+\u2190 for next and\nprevious sentence, and Ctrl+Alt+\u2193 / Ctrl+Alt+\u2191 for next and previous\nparagraph work well.\n\n### What is read, and what is not\n\nParagraphs, headings, list items, quotes and table rows are read, sentence\nby sentence. An unusually long sentence is cut at commas (at 300\ncharacters by default), so reading never slows down.\n\nLeft out:\n\n- the properties at the top of the note (front matter),\n- code blocks, math and `%% comments %%`,\n- embedded images and notes,\n- link addresses (the link text is read),\n- Markdown syntax (`**`, `#`, `-` and so on).\n\n### Editing while reading\n\nYou can keep typing in the note while it is read: the highlight and the\nreading position move along with your edits.\n\nIn reading view, the sentence is highlighted in the rendered text too. Opening another note in the\nsame tab stops reading.\n\n## Settings\n\nAll of these can also be found with the search box at the top of\nObsidian's settings.\n\n**Speech engine**\n\n- **Speech engine** \u2013 *Piper on this computer* (offline, needs calibre;\n  the default) or *Microsoft Edge voices (online)*, which send the text\n  being read to Microsoft (see *Microsoft Edge voices (online)*).\n- **calibre with Piper** (with Piper) \u2013 whether calibre was found, and\n  which version. *Check again* looks again, e.g. after installing or\n  updating calibre.\n- **Microsoft Edge voices** (with Edge) \u2013 whether the list of voices could\n  be loaded. Without it, the Hungarian and a few English voices can still\n  be chosen.\n\n**Voice**\n\n- **Voice** \u2013 the voice that reads: an installed Piper voice, or an Edge\n  voice (those in your system's language come first).\n- **Listen to this voice** \u2013 click it to hear a sample sentence.\n- **Speed** \u2013 1 is the voice's own pace. With Piper, changing it while\n  reading reloads the voice, which causes a short pause.\n\n**Download voices** (only with Piper) \u2013 see step 3.\n\n**Reading**\n\n- **Longest piece spoken at once** \u2013 a sentence longer than this many\n  characters is cut at commas.\n- **Pause between paragraphs** \u2013 in seconds; sentences within a paragraph\n  follow each other with Piper's own short pause.\n- **Scroll along** \u2013 keeps the sentence being read on screen.\n\n**Advanced** \u2013 both can be left empty:\n\n- **Path of calibre-debug** \u2013 for calibre in an unusual place, such as the\n  portable version on Windows.\n- **Voices folder** \u2013 where the voices are kept; empty means calibre's own\n  folder, which is shown under *Speech engine*. Piper voices from\n  anywhere else (an `.onnx` file together with its `.onnx.json`) can be\n  copied into this folder too; they then appear under **Voice**.\n\n## Troubleshooting\n\n**\"calibre was not found\"** \u2013 calibre is not installed, or not in its usual\nplace. Install it as in step 1, then click *Check\nagain* in the settings. For portable or unusual installs, enter the path of\n`calibre-debug` (`calibre-debug.exe` on Windows) under *Advanced*.\n\n**\"calibre \u2026 has no built-in Piper; Read Aloud needs calibre 8.8 or\nnewer\"** \u2013 update calibre. On Linux, a distribution package is usually the\ncause: use the official installer or Flatpak instead (see\nLinux).\n\n**\"No voice is installed yet\"** \u2013 download one under *Download voices*.\n\n**The download fails** \u2013 it needs an internet connection to\nhuggingface.co. A firewall or proxy may block it. You can also download a\nvoice by hand from huggingface.co/rhasspy/piper-voices (both the `.onnx`\nand the `.onnx.json` file) and copy them into the voices folder.\n\n**\"Piper did not start\"** or **\"Piper stopped\"** \u2013 the message shows\ncalibre's own error below. Try *Check again*; if it persists, reinstalling\nor updating calibre usually helps. On Linux with Obsidian as a Flatpak, see\nthe note at the end of Linux.\n\n**\"Could not reach Microsoft's speech service\"** or **\"Microsoft's speech\nservice did not answer\"** (Edge voices) \u2013 check the internet connection; a\nfirewall or proxy may block speech.platform.bing.com. If it keeps failing\nwhile the internet works, Microsoft may have changed the service: switch\nthe speech engine to Piper, and look for a newer Read Aloud.\n\n**No sound** \u2013 check that the system volume is not muted and that the right\noutput device is selected; try *Listen to this voice* in the settings.\n\n**The first paragraph takes long** \u2013 only the very first start after\nopening Obsidian (or after 10 idle minutes, when Read Aloud frees the\nmemory it used) needs a few seconds to load the voice.\n";

// src/piper_server.py
var piper_server_default = `# -*- coding: utf-8 -*-
"""
Speech server for the Read Aloud plugin, run inside calibre's Python
(calibre-debug -e piper_server.py), which has Piper built in since calibre
8.8, on Windows, macOS and Linux alike.

It keeps the voice loaded, so a paragraph only costs its synthesis time
(about a quarter of its spoken length), not the seconds of loading the model.

Requests arrive on stdin, one JSON object per line:
    {"cmd": "voice", "model": "/path/voice.onnx", "speed": 1.0}
    {"cmd": "speak", "id": 7, "text": "..."}
    {"cmd": "cancel"}                   drop everything queued or being spoken
    {"cmd": "catalog", "dir": "..."}    the voices calibre knows, and which
                                        of them are in \`dir\` (default: calibre's)
    {"cmd": "download", "key": "hu_HU-anna-medium", "dir": "..."}

Everything goes back on stdout as one JSON header line followed by exactly
"bytes" bytes of payload, which is only ever 16-bit mono PCM of a sentence:
    {"id": 7, "rate": 22050, "bytes": 51200, "last": false}\\n<pcm>
The other messages have no payload: {"ready": ...}, {"voice": ...},
{"catalog": [...]}, {"download": key, ...} and {"error": ..., "id"?: ...}.
"""

import json
import os
import queue
import re
import sys
import threading

# About this share of Piper's speech does not follow its length scale, so
# the length scale is stretched to make the whole come out at the asked speed.
FIXED_SHARE = 0.3
SENTENCE_PAUSE = 0.25
QUALITIES = ("x_low", "low", "medium", "high")


def private_stdout():
    """
    The frames get stdout to themselves: anything else printed there (by
    calibre, Piper, espeak or onnxruntime, from Python or C) would land
    between a header and its audio and garble both. fd 1 is duplicated for
    the frames, and fd 1 itself then goes to stderr.
    """
    fd = os.dup(1)
    if sys.platform == "win32":
        import msvcrt
        msvcrt.setmode(fd, os.O_BINARY)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return os.fdopen(fd, "wb")


out = private_stdout()
out_lock = threading.Lock()
requests = queue.Queue()
generation = 0          # bumped by every cancel; older speak requests are dropped


def send(header, pcm=b""):
    header["bytes"] = len(pcm)
    with out_lock:
        out.write(json.dumps(header).encode("utf-8") + b"\\n")
        out.write(pcm)
        out.flush()


def read_stdin():
    global generation
    try:
        for line in sys.stdin.buffer:
            try:
                req = json.loads(line)
                cmd = req.get("cmd")
                if cmd == "cancel":
                    generation += 1
                elif cmd == "catalog":
                    send_catalog(req.get("dir"))
                    continue
                elif cmd == "download":
                    threading.Thread(target=download,
                                     args=(req["key"], req.get("dir")),
                                     daemon=True).start()
                    continue
                req["generation"] = generation
                requests.put(req)
            except Exception as e:
                send({"error": "Bad request: %s" % e})
    finally:
        requests.put(None)  # Obsidian went away, or reading failed


def length_multiplier(speed):
    scale = (1 / speed - FIXED_SHARE) / (1 - FIXED_SHARE)
    return max(-1.0, min(0.9, 1 - scale))


# ------------------------------------------------------------------ voices

def default_voices_dir():
    try:
        from calibre.gui2.tts.piper import piper_cache_dir
        return piper_cache_dir()
    except Exception:
        from calibre.constants import cache_dir
        return os.path.join(cache_dir(), "piper-voices")


def known_voices():
    """{key: {lang, name, quality, model_url, config_url}} from calibre's list."""
    from calibre.utils.resources import get_path
    with open(get_path("piper-voices.json"), "rb") as f:
        lang_map = json.load(f)["lang_map"]
    voices = {}
    for lang, names in lang_map.items():
        for name, qualities in names.items():
            for quality, urls in qualities.items():
                key = "%s-%s-%s" % (lang, name, quality)
                voices[key] = {"lang": lang, "name": name, "quality": quality,
                               "model_url": urls["model"],
                               "config_url": urls["config"]}
    return voices


def send_catalog(folder):
    """Always answers, so a request never waits forever: on failure, with
    an empty list and "catalogError"."""
    try:
        catalog, folder = make_catalog(folder)
        send({"catalog": catalog, "dir": folder})
    except Exception as e:
        send({"catalog": [], "dir": folder or "",
              "catalogError": "Could not list the voices: %s" % e})


def make_catalog(folder):
    folder = folder or default_voices_dir()
    try:
        voices = known_voices()
    except Exception as e:
        raise RuntimeError("could not read calibre's list of voices: %s" % e)
    try:
        files = set(os.listdir(folder))
    except OSError:
        files = set()
    catalog = []
    for key, v in voices.items():
        catalog.append({"key": key, "lang": v["lang"], "name": v["name"],
                        "quality": v["quality"],
                        "installed": key + ".onnx" in files
                        and key + ".onnx.json" in files})
    # Voices put in the folder by hand, from anywhere.
    for f in sorted(files):
        key = f[:-5]
        if f.endswith(".onnx") and key not in voices and key + ".onnx.json" in files:
            m = re.match(r"^([a-z]{2,3}_[A-Z]{2})-(.+?)(?:-(%s))?$"
                         % "|".join(QUALITIES), key)
            catalog.append({"key": key, "lang": m.group(1) if m else "",
                            "name": m.group(2) if m else key,
                            "quality": (m.group(3) or "") if m else "",
                            "installed": True})
    return catalog, folder


def open_url(url):
    try:
        # calibre's browser brings its own certificates on every platform.
        from calibre import browser
        return browser().open(url, timeout=60)
    except ImportError:
        import urllib.request
        return urllib.request.urlopen(url, timeout=60)


def fetch(url, path, report):
    part = path + ".part"
    r = open_url(url)
    try:
        total = int(r.info().get("Content-Length") or 0)
        done = 0
        with open(part, "wb") as f:
            while True:
                data = r.read(256 * 1024)
                if not data:
                    break
                f.write(data)
                done += len(data)
                report(done, total)
    finally:
        r.close()
    os.replace(part, path)


def download(key, folder):
    folder = folder or default_voices_dir()
    try:
        voice = known_voices().get(key)
        if not voice:
            raise ValueError("calibre does not know the voice %s" % key)
        os.makedirs(folder, exist_ok=True)
        model = os.path.join(folder, key + ".onnx")
        fetch(voice["config_url"], model + ".json", lambda d, t: None)
        last = [-1]

        def report(done, total):
            # Every percent, or every megabyte when the size is not known.
            step = int(100 * done / total) if total else done // (1 << 20)
            if step != last[0]:
                last[0] = step
                send({"download": key, "done": done, "total": total})
        fetch(voice["model_url"], model, report)
        send({"download": key, "finished": True})
    except Exception as e:
        send({"download": key, "error": str(e)})


# ------------------------------------------------------------------ speech

def main():
    try:
        from calibre.utils.tts import piper
        import calibre_extensions.piper as engine
    except ImportError:
        from calibre.constants import __version__
        send({"error": "calibre %s has no built-in Piper; Read Aloud needs "
                       "calibre 8.8 or newer." % __version__, "fatal": True})
        return
    from calibre.constants import __version__

    engine.initialize(piper.espeak_data_dir())
    threading.Thread(target=read_stdin, daemon=True).start()
    send({"ready": True, "calibre": __version__,
          "voicesDir": default_voices_dir()})

    loaded = None
    while True:
        req = requests.get()
        if req is None:
            return
        cmd = req.get("cmd")
        if cmd == "voice":
            wanted = (req["model"], float(req.get("speed", 1.0)))
            if wanted == loaded:
                continue
            try:
                speed = max(0.5, min(3.0, wanted[1]))
                piper.set_voice(wanted[0] + ".json", wanted[0],
                                length_multiplier(speed),
                                SENTENCE_PAUSE / speed)
                loaded = wanted
                send({"voice": os.path.basename(wanted[0])})
            except Exception as e:
                loaded = None
                send({"error": "Could not load the voice %s: %s"
                      % (wanted[0], e), "voiceFailed": True,
                      "model": wanted[0]})
        elif cmd == "speak":
            speak(engine, req, loaded)


def speak(engine, req, loaded):
    rid = req["id"]
    if req["generation"] != generation:
        return
    if loaded is None:
        send({"id": rid, "error": "No voice is loaded."})
        return
    try:
        engine.start(req["text"])
        while True:
            data, _, rate, last = engine.next(True)
            if req["generation"] != generation:
                # Cancelled: finish the utterance quietly so the engine is
                # ready for the next one, but send nothing more.
                while not last:
                    _, _, _, last = engine.next(True)
                return
            send({"id": rid, "rate": rate, "last": bool(last)}, data)
            if last:
                return
    except Exception as e:
        send({"id": rid, "error": str(e)})


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
`;

// src/main.ts
function errorText(err) {
  return err instanceof Error ? err.message : String(err);
}
function editorView(view) {
  const editor = view.editor;
  return editor?.cm ?? null;
}
function preparePiperText(text) {
  return text.replace(/(?<!\d):\s+/g, "; ").replace(/(?<!\d):$/g, ".").replace(/\s*\(\s*/g, ", ").replace(/\s*\)(?=[.,;:!?])/g, "").replace(/\s*\)\s*/g, ", ").replace(/\s*—(?=[.,;:!?])/g, "").replace(/\s*—\s*/g, ", ").replace(/\s+–\s+/g, ", ").replace(/([.;:!?])\s*,+/g, "$1").replace(/\s*,\s*,+/g, ", ").replace(/^,\s*/, "").replace(/,\s*$/, "").trim();
}
var DEFAULT_SETTINGS = {
  engine: "piper",
  // offline; Edge sends the text to Microsoft, so only if chosen
  edgeVoice: "",
  // empty: a voice in the user's language (Noémi for Hungarian)
  calibreDebug: "",
  // empty: found automatically
  voicesDir: "",
  // empty: calibre's own folder of Piper voices
  voice: "",
  // empty: an installed voice in the user's language
  speed: 1,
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
  skipTags: true
};
function userLocales() {
  const list = [...navigator.languages || [], navigator.language || ""];
  list.push((0, import_obsidian.getLanguage)());
  return list.filter(Boolean);
}
var ReadAloudPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.settings = { ...DEFAULT_SETTINGS };
    this.session = null;
    this.audio = null;
    this.nextTrackId = 1;
    this.playhead = 0;
    this.edgeVoices = null;
    this.test = null;
    this.foundCalibre = void 0;
    this.lastCatalog = null;
    this.sentenceCache = null;
    this.previewWin = null;
    /** The words of the sentence being read in reading view, fading one by one. */
    this.previewWordState = null;
    this.wordRafId = 0;
    /** Until then, the user scrolls: the page is not scrolled along. */
    this.manualScrollUntil = 0;
    /** The reading view being read, marked so clicks in it read from there. */
    this.activePreviewEl = null;
    /** A silent looping sound that keeps the note in the media controls (MPRIS, earbuds). */
    this.mediaEl = null;
    this.mediaElUrl = null;
    this.speedPopover = null;
  }
  async onload() {
    await this.loadSettings();
    this.session = null;
    this.audio = null;
    this.nextTrackId = 1;
    this.piper = new PiperClient({
      serverSource: piper_server_default,
      scriptDir: this.pluginDir(),
      onAudio: (id, samples, rate, last) => this.onAudio(id, samples, rate, last),
      onError: (err, info) => this.onSpeechError(err, info),
      isBusy: () => !!this.session
    });
    this.edge = new EdgeClient({
      decode: async (mp3) => {
        const buffer = await this.audioContext().decodeAudioData(mp3);
        return { samples: buffer.getChannelData(0), rate: buffer.sampleRate };
      },
      onAudio: (id, samples, rate, last) => this.onAudio(id, samples, rate, last),
      onError: (err, info) => this.onSpeechError(err, info)
    });
    this.registerEditorExtension(readingField);
    this.ribbon = this.addRibbonIcon("volume-2", "Read aloud / pause", () => this.toggle());
    this.buildStatus();
    this.updateStatus();
    this.addCommand({
      id: "read-from-cursor",
      name: "Read from the cursor",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(import_obsidian.MarkdownView);
        if (!view) return false;
        if (!checking) void this.startInView(view, "cursor");
        return true;
      }
    });
    this.addCommand({
      id: "read-note",
      name: "Read note from the start",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(import_obsidian.MarkdownView);
        if (!view) return false;
        if (!checking) void this.startInView(view, "start");
        return true;
      }
    });
    this.addCommand({
      id: "read-selection",
      name: "Read selection aloud",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(import_obsidian.MarkdownView);
        const cm = view ? editorView(view) : null;
        if (!view || !cm || !this.getSelectedText(view, cm)) return false;
        if (!checking) void this.startInView(view, "selection");
        return true;
      }
    });
    this.addCommand({
      id: "pause-resume",
      name: "Pause / resume",
      checkCallback: (checking) => {
        if (!this.session) return false;
        if (!checking) this.togglePause();
        return true;
      }
    });
    this.addCommand({
      id: "stop",
      name: "Stop reading",
      checkCallback: (checking) => {
        if (!this.session) return false;
        if (!checking) this.stop();
        return true;
      }
    });
    const skipCommand = (id, name, direction, by) => this.addCommand({
      id,
      name,
      checkCallback: (checking) => {
        if (!this.session) return false;
        if (!checking) this.skip(direction, by);
        return true;
      }
    });
    skipCommand("next-sentence", "Next sentence", 1, "sentence");
    skipCommand("previous-sentence", "Previous sentence", -1, "sentence");
    skipCommand("next", "Next paragraph", 1, "paragraph");
    skipCommand("previous", "Previous paragraph", -1, "paragraph");
    this.addCommand({
      id: "help",
      name: "Help",
      callback: () => new HelpModal(this.app, this).open()
    });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, _editor, info) => {
      if (!(info instanceof import_obsidian.MarkdownView)) return;
      const cm = editorView(info);
      if (cm && this.getSelectedText(info, cm)) {
        menu.addItem((item) => item.setTitle("Read selection aloud").setIcon("volume-2").onClick(() => {
          void this.startInView(info, "selection");
        }));
      }
      menu.addItem((item) => item.setTitle("Read aloud from here").setIcon("volume-2").onClick(() => {
        void this.startInView(info, "cursor");
      }));
    }));
    this.registerDomEvent(document, "contextmenu", (e) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      const view = this.app.workspace.getActiveViewOfType(import_obsidian.MarkdownView);
      if (!view || view.getMode() !== "preview") return;
      const previewEl = view.previewMode.containerEl;
      if (!previewEl.contains(target)) return;
      const cm = editorView(view);
      const sel = cm ? this.getSelectedText(view, cm) : "";
      if (!sel) return;
      const ev = e;
      if (e.defaultPrevented && !ev.__readingMenu) return;
      const menu = ev.__readingMenu ?? new import_obsidian.Menu();
      menu.addItem((item) => item.setTitle("Read selection aloud").setIcon("volume-2").onClick(() => {
        void this.startInView(view, "selection");
      }));
      if (!ev.__readingMenu) {
        e.preventDefault();
        ev.__readingMenu = menu;
        menu.addItem((item) => item.setTitle("Copy").setIcon("lucide-copy").setSection("clipboard").onClick(() => {
          void navigator.clipboard.writeText(sel);
        }));
        queueMicrotask(() => menu.showAtMouseEvent(e));
      }
    });
    this.registerDomEvent(document, "click", (e) => this.onPreviewClick(e), true);
    this.registerDomEvent(document, "wheel", (e) => {
      if (!this.session || !(e.target instanceof Node)) return;
      const previewEl = this.session.view.previewMode.containerEl;
      if (previewEl.contains(e.target)) this.manualScrollUntil = Date.now() + 8e3;
    }, { passive: true });
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      this.checkView();
      this.updateHeaderControls();
    }));
    this.registerEvent(this.app.workspace.on("file-open", () => {
      this.checkView();
      this.updateHeaderControls();
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.updateHeaderControls()));
    this.registerEvent(this.app.workspace.on("css-change", () => this.syncThemeAccent()));
    this.syncThemeAccent();
    this.updateHeaderControls();
    this.addSettingTab(new ReadAloudSettingTab(this.app, this));
  }
  onunload() {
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
    this.activePreviewEl?.classList.remove("readaloud-active-preview");
    this.activePreviewEl = null;
    if (this.audio) void this.audio.close();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      leaf.view.containerEl.querySelector(".readaloud-header-controls")?.remove();
    }
  }
  pluginDir() {
    const adapter = this.app.vault.adapter;
    const base = adapter instanceof import_obsidian.FileSystemAdapter ? adapter.getBasePath() : "";
    return path3.join(base, this.manifest.dir ?? "");
  }
  /** The audio output, made on first use (and again if it was closed). */
  audioContext() {
    if (!this.audio || this.audio.state === "closed") this.audio = new AudioContext();
    return this.audio;
  }
  /**
   * A silent sound that loops for ten seconds, for the media controls: the
   * operating system (MPRIS on Linux, the buttons of Bluetooth earbuds) shows
   * and controls what an <audio> element plays, not what an AudioContext does.
   * The real sound keeps going straight to the speakers.
   */
  ensureMediaEl() {
    if (this.mediaEl) return this.mediaEl;
    const dataLen = 8e4;
    const buf = new ArrayBuffer(44 + dataLen);
    const dv = new DataView(buf);
    const ws = (o, str) => {
      for (let i = 0; i < str.length; i++) dv.setUint8(o + i, str.charCodeAt(i));
    };
    ws(0, "RIFF");
    dv.setUint32(4, 36 + dataLen, true);
    ws(8, "WAVEfmt ");
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 1, true);
    dv.setUint32(24, 8e3, true);
    dv.setUint32(28, 8e3, true);
    dv.setUint16(32, 1, true);
    dv.setUint16(34, 8, true);
    ws(36, "data");
    dv.setUint32(40, dataLen, true);
    new Uint8Array(buf, 44).fill(128);
    this.mediaElUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    this.mediaEl = document.body.createEl("audio");
    this.mediaEl.setCssProps({ display: "none" });
    this.mediaEl.src = this.mediaElUrl;
    this.mediaEl.loop = true;
    return this.mediaEl;
  }
  // ------------------------------------------------------------ speech engine
  /**
   * How to run calibre, looked up once: in a Flatpak sandbox every look asks
   * the host. `forgetCalibre` makes the next start look again.
   */
  calibre() {
    if (this.foundCalibre === void 0) this.foundCalibre = findCalibre(this.settings.calibreDebug);
    return this.foundCalibre;
  }
  forgetCalibre() {
    this.foundCalibre = void 0;
  }
  /** Starts the speech server if needed; resolves with its "ready" message. */
  startPiper() {
    return this.piper.ready || this.piper.start(this.calibre());
  }
  /** The voices calibre knows, marked installed or not; starts the server. */
  async catalog() {
    await this.startPiper();
    this.lastCatalog = await this.piper.catalog(this.settings.voicesDir);
    return this.lastCatalog;
  }
  usingEdge() {
    return this.settings.engine === "edge";
  }
  /** The client that speaks with the engine chosen in the settings. */
  speaker() {
    return this.usingEdge() ? this.edge : this.piper;
  }
  /** Drops what either engine is still preparing. */
  cancelSpeech() {
    this.piper.cancel();
    this.edge.cancel();
  }
  /** The Edge voice to read with: the chosen one, else one in the user's language. */
  edgeVoice() {
    return chooseEdgeVoice(this.edgeVoices ?? BUILT_IN_VOICES, this.settings.edgeVoice, userLocales());
  }
  /** The Edge voices: the service's list, loaded once per Obsidian session. */
  async loadEdgeVoices(fresh = false) {
    if (!this.edgeVoices || fresh) this.edgeVoices = await fetchEdgeVoices();
    return this.edgeVoices;
  }
  /**
   * What to read with: the Edge voice, or the .onnx file of the Piper voice
   * (null if none is installed).
   */
  async voiceModel() {
    if (this.usingEdge()) return this.edgeVoice();
    const { voices: list, dir } = await this.catalog();
    const key = chooseVoice(list, this.settings.voice, userLocales());
    return key ? path3.join(dir, key + ".onnx") : null;
  }
  /** Reads a sample sentence with a voice, for the settings. */
  async testVoice(voice) {
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    const { dir } = await this.catalog();
    void this.audioContext().resume();
    const model = path3.join(dir, voice.key + ".onnx");
    this.test = { id: this.nextTrackId++, head: 0, sources: [], model };
    this.piper.setVoice(model, this.settings.speed);
    this.piper.speak(this.test.id, sampleText(voice));
  }
  /** Reads a sample sentence with an Edge voice, for the settings. */
  testEdgeVoice(name) {
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    void this.audioContext().resume();
    const lang = localeOfVoice(name).replace("-", "_");
    this.test = { id: this.nextTrackId++, head: 0, sources: [], model: name };
    this.edge.setVoice(name, this.settings.speed);
    this.edge.speak(this.test.id, sampleText({ key: name, lang, name, quality: "", installed: true }));
  }
  stopTest() {
    if (!this.test) return;
    for (const s of this.test.sources) {
      try {
        s.stop();
      } catch {
      }
    }
    this.test = null;
    this.cancelSpeech();
  }
  openSettings() {
    try {
      const setting = this.app.setting;
      setting?.open();
      setting?.openTabById(this.manifest.id);
    } catch {
    }
  }
  // ------------------------------------------------------------ starting
  toggle() {
    if (this.session) {
      this.togglePause();
      return;
    }
    const view = this.app.workspace.getActiveViewOfType(import_obsidian.MarkdownView);
    if (!view) {
      new import_obsidian.Notice("Open a note to read it aloud.");
      return;
    }
    void this.startInView(view, "cursor");
  }
  /** Which parts of the Markdown are left out of what is read, from the settings. */
  currentFilters() {
    return {
      skipTables: this.settings.skipTables,
      skipFootnotes: this.settings.skipFootnotes,
      skipHeadings: this.settings.skipHeadings,
      skipBlockquotes: this.settings.skipBlockquotes,
      skipCallouts: this.settings.skipCallouts,
      skipInlineCode: this.settings.skipInlineCode,
      skipInlineMath: this.settings.skipInlineMath,
      skipTags: this.settings.skipTags
    };
  }
  /** What is selected in the view, in editing or in reading view, trimmed; '' if nothing is. */
  getSelectedText(view, cm) {
    if (view.getMode() === "preview") {
      const sel = view.containerEl.ownerDocument.defaultView?.getSelection();
      const previewEl = view.previewMode.containerEl;
      if (!sel || sel.isCollapsed) return "";
      const anchor = sel.anchorNode;
      if (!anchor || !previewEl.contains(anchor)) return "";
      return sel.toString().trim();
    }
    const { from, to } = cm.state.selection.main;
    if (from === to) return "";
    return cm.state.sliceDoc(from, to).trim();
  }
  async startInView(view, where, retried = false) {
    const cm = editorView(view);
    if (!cm) {
      new import_obsidian.Notice("This view cannot be read aloud.");
      return;
    }
    const selText = where === "selection" || where === "auto" ? this.getSelectedText(view, cm) : "";
    const mode = where === "auto" ? selText ? "selection" : "start" : where;
    let offset = 0;
    if (mode === "cursor") {
      offset = view.getMode() === "preview" ? this.previewTopOffset(view, cm) : cm.state.selection.main.head;
    }
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    const filters = this.currentFilters();
    let customSentences = null;
    let seg = null;
    if (mode === "selection") {
      if (!selText) {
        new import_obsidian.Notice("Select some text to read aloud.");
        return;
      }
      customSentences = segment(selText, { maxLength: this.settings.maxLength, filters });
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
      if (!seg && mode === "cursor") seg = sentences[0] ?? null;
    }
    if (!seg) {
      new import_obsidian.Notice("There is nothing to read in this note.");
      return;
    }
    const session = {
      view,
      cm,
      file: view.file,
      customSentences,
      current: null,
      next: null,
      paused: false,
      loading: true,
      model: null
    };
    this.session = session;
    this.updateStatus();
    void this.audioContext().resume();
    this.playhead = 0;
    try {
      session.model = await this.voiceModel();
    } catch (err) {
      if (this.session === session) this.stop();
      if (!this.usingEdge()) this.piper.stop();
      new import_obsidian.Notice("Read Aloud could not start: " + errorText(err) + "\n\nSee Settings \u2192 Read Aloud and the help there.", 15e3);
      console.error("Read Aloud:", err);
      return;
    }
    if (this.session !== session) return;
    if (!session.model) {
      this.stop();
      new import_obsidian.Notice("No voice is installed yet. Download one in the settings, which open now.", 1e4);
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
  watchStart(session, view, where, retried) {
    window.setTimeout(() => {
      if (this.session !== session || !session.loading || session.paused) return;
      this.stop();
      this.piper.stop();
      if (retried) {
        new import_obsidian.Notice(this.usingEdge() ? "Read Aloud: Microsoft's speech service did not answer. Check the internet connection." : "Read Aloud could not get the speech server to answer. Check calibre in the settings.", 1e4);
        return;
      }
      void this.startInView(view, where, true);
    }, 2e4);
  }
  /** In reading view, the note offset of the first section on screen. */
  previewTopOffset(view, cm) {
    try {
      const { renderer } = view.previewMode;
      const top = view.previewMode.containerEl.getBoundingClientRect().top;
      for (const s of renderer.sections) {
        if (s.el.isConnected && s.el.getBoundingClientRect().bottom > top + 10) {
          return cm.state.doc.line(Math.min(s.lineStart + 1, cm.state.doc.lines)).from;
        }
      }
    } catch {
    }
    return 0;
  }
  // ------------------------------------------------------------ sentences
  request(session, seg) {
    const track = {
      id: this.nextTrackId++,
      seg,
      playing: false,
      done: false,
      pending: 0,
      queued: [],
      sources: []
    };
    const speaker = this.speaker();
    if (session.model) speaker.setVoice(session.model, this.settings.speed);
    const spoken = this.usingEdge() ? seg.text : preparePiperText(seg.text);
    speaker.speak(track.id, spoken || seg.text);
    return track;
  }
  /** Starts reading the sentence `seg`, using its audio if it was prepared. */
  play(session, seg) {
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
  sentences(session) {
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
  sentenceAfter(session, offset) {
    return this.sentences(session).find((p) => p.from >= offset) ?? null;
  }
  onAudio(id, samples, rate, last) {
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
  playChunk({ samples, rate }, at) {
    const ctx = this.audioContext();
    const buffer = ctx.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(Math.max(ctx.currentTime + 0.03, at));
    return source;
  }
  schedule(track, chunk) {
    if (!chunk.samples.length) return;
    const at = Math.max(this.audioContext().currentTime + 0.03, this.playhead);
    const source = this.playChunk(chunk, at);
    this.playhead = at + chunk.samples.length / chunk.rate;
    track.duration = (track.duration ?? 0) + chunk.samples.length / chunk.rate;
    if (track.startAt === void 0) track.startAt = at;
    track.pending++;
    track.sources.push(source);
    source.onended = () => {
      track.pending--;
      this.checkFinished(track);
    };
  }
  playTest(test, samples, rate) {
    if (!samples.length) return;
    const at = Math.max(this.audioContext().currentTime + 0.03, test.head);
    test.sources.push(this.playChunk({ samples, rate }, at));
    test.head = at + samples.length / rate;
  }
  checkFinished(track) {
    const session = this.session;
    if (!session || session.current !== track || !track.done || track.pending > 0) return;
    if (track.finished) return;
    track.finished = true;
    this.advance(session, track);
  }
  advance(session, track) {
    if (!this.viewAlive()) {
      this.stop();
      return;
    }
    let seg = null;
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
    this.playhead = this.audioContext().currentTime + (newBlock ? this.settings.paragraphPause / this.settings.speed : 0);
    this.play(session, seg);
  }
  /**
   * Jumps to the next (+1) or previous (-1) sentence or paragraph. Going back
   * a sentence more than a couple of seconds into one starts it again, like
   * the back button of a player; pressed right after, it goes one further.
   */
  skip(direction, by = "sentence") {
    const session = this.session;
    const track = session?.current;
    if (!session || !track) return;
    const range = readingRange(session.cm) ?? track.seg;
    const sentences = this.sentences(session);
    let target;
    if (by === "paragraph") {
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
      const heard = track.startAt === void 0 ? 0 : this.audioContext().currentTime - track.startAt;
      const before = sentences.filter((p) => p.to <= range.from);
      target = heard > 2 || !before.length ? sentences.find((p) => p.to > range.from) : before[before.length - 1];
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
  togglePause() {
    const session = this.session;
    if (!session || !session.current) return;
    session.paused = !session.paused;
    if (session.paused) void this.audioContext().suspend();
    else void this.audioContext().resume();
    this.updateStatus();
  }
  /** Stops the sounds already handed to the speakers. */
  silence(session) {
    for (const track of [session.current, session.next]) {
      if (!track) continue;
      track.finished = true;
      for (const s of track.sources) {
        s.onended = null;
        try {
          s.stop();
        } catch {
        }
      }
    }
  }
  stop() {
    const session = this.session;
    if (!session) return;
    this.silence(session);
    this.session = null;
    this.cancelSpeech();
    if (this.audio && session.paused) void this.audio.resume();
    try {
      showReading(session.cm, null, false);
    } catch {
    }
    this.clearPreviewHighlight();
    this.updateStatus();
  }
  /**
   * An error from the speech server or Edge. Reading stops only for what breaks it:
   * the server crashing, the sentence being read failing, or the voice it
   * reads with failing to load. A voice tried in the settings says so.
   */
  onSpeechError(err, info = {}) {
    console.error("Read Aloud:", err);
    const test = this.test;
    if (test && (info.id !== void 0 && info.id === test.id || info.voiceFailed && info.model === test.model || info.crashed)) {
      this.test = null;
      new import_obsidian.Notice("Read Aloud: " + err.message, 1e4);
    }
    const session = this.session;
    if (!session) return;
    let fatal = info.crashed === true;
    if (info.id !== void 0) {
      if (session.next && session.next.id === info.id) session.next = null;
      fatal = session.current !== null && session.current.id === info.id;
    } else if (info.voiceFailed) {
      fatal = info.model === session.model;
    }
    if (!fatal) return;
    new import_obsidian.Notice("Read Aloud error: " + err.message, 8e3);
    this.stop();
  }
  viewAlive() {
    const s = this.session;
    if (!s) this.closeSpeedPopover();
    return !!s && s.cm.dom.isConnected && s.view.file === s.file;
  }
  checkView() {
    const session = this.session;
    if (!session) return;
    if (!this.viewAlive()) this.stop();
    else if (session.current) this.highlightPreview(session, session.current.seg, false);
  }
  // ------------------------------------------------------------ showing it
  highlight(session, seg) {
    showReading(session.cm, { from: seg.from, to: seg.to, block: seg.block }, false);
    this.highlightPreview(session, seg, this.settings.follow);
  }
  /**
   * In reading view, the editor's highlight is not visible: the sentence is
   * found in the rendered text and its words are marked with CSS custom
   * highlights, which leave the rendered page itself untouched. The word being
   * spoken is the brightest, the ones just before it fade out.
   */
  highlightPreview(session, seg, scroll) {
    this.clearPreviewHighlight();
    if (session.view.getMode() !== "preview") return;
    try {
      const doc = session.cm.state.doc;
      const preview = session.view.previewMode;
      const { renderer } = preview;
      const connected = renderer.sections.filter((s) => s.el.isConnected);
      if (!connected.length) return;
      const page = connected[0].el.ownerDocument;
      const win = page.defaultView;
      if (!win || !("highlights" in win.CSS)) return;
      const collectNodes = (secs) => {
        const list = [];
        for (const s of secs) {
          if (s.el.classList.contains("mod-frontmatter") || s.el.querySelector(".metadata-container")) continue;
          const walker = page.createTreeWalker(s.el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (n.parentElement?.closest(".metadata-container, .frontmatter")) continue;
            list.push(n);
          }
        }
        return list;
      };
      const findInSections = (secs, hint) => {
        const nodes = collectNodes(secs);
        const found = matchText(nodes.map((n) => n.data), seg.text, hint);
        return found ? { nodes, found } : null;
      };
      let res = null;
      let matchedConn = [];
      if (!session.customSentences) {
        const range = readingRange(session.cm) ?? seg;
        const first = doc.lineAt(Math.min(range.block.from, doc.length)).number - 1;
        const last = doc.lineAt(Math.min(range.to, doc.length)).number - 1;
        const matched = renderer.sections.filter((s) => s.lineEnd >= first && s.lineStart <= last);
        if (matched.length && scroll && !matched[0].el.isConnected) preview.applyScroll(first);
        matchedConn = matched.filter((s) => s.el.isConnected);
        if (matchedConn.length) {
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
      let words = [];
      let totalWeight = 0;
      let scrollEl = null;
      if (res) {
        const { nodes, found } = res;
        let full = "";
        const pos = [];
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
          const w = Math.max(2, m[0].length) + (/[.,;:!?)]$/.test(m[0]) ? 3 : 0);
          totalWeight += w;
          words.push({ range: r, weight: w });
        }
        scrollEl = nodes[found.start[0]]?.parentElement ?? null;
      } else {
        const fuzzy = (matchedConn.length ? this.matchWordsFuzzy(page, collectNodes(matchedConn), seg.text) : null) ?? this.matchWordsFuzzy(page, collectNodes(connected), seg.text);
        if (!fuzzy || !fuzzy.length) return;
        words = fuzzy;
        for (const w of words) totalWeight += w.weight;
        scrollEl = words[0].range.startContainer.parentElement;
      }
      this.previewWin = win;
      if (words.length) {
        win.CSS.highlights.set("readaloud-word-0", new win.Highlight(words[0].range));
        this.previewWordState = { win, words, totalWeight, trackId: session.current?.id };
        this.startWordHighlightLoop();
      }
      if (scroll && scrollEl && Date.now() >= this.manualScrollUntil) {
        const cRect = preview.containerEl.getBoundingClientRect();
        const eRect = scrollEl.getBoundingClientRect();
        const topLimit = cRect.top + cRect.height * 0.2;
        const bottomLimit = cRect.top + cRect.height * 0.72;
        if (eRect.top < topLimit || eRect.bottom > bottomLimit) {
          scrollEl.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      }
    } catch (err) {
      console.warn("Read Aloud highlight:", err);
    }
  }
  /**
   * The words of `segText` in the page's words, ignoring anything that is not
   * a letter or a digit: the best run of matches, with the words between them
   * that the page has and the sentence does not. Null if too little matches.
   */
  matchWordsFuzzy(page, nodes, segText) {
    const norm = (str) => {
      let out = "";
      for (const ch of str) if (isKey(ch)) out += foldCase(ch);
      return out;
    };
    const needles = (segText.match(/\S+/g) ?? []).map(norm).filter(Boolean);
    if (!needles.length) return null;
    const domWords = [];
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
    let bestSpan = null;
    for (let start = 0; start < domWords.length; start++) {
      if (domWords[start].key !== needles[0]) continue;
      let di = start;
      let ni = 0;
      let hits = 0;
      const picked = [];
      while (di < domWords.length && ni < needles.length) {
        if (domWords[di].key === needles[ni]) {
          picked.push(domWords[di]);
          hits++;
          di++;
          ni++;
        } else {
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
  onPreviewClick(e) {
    const session = this.session;
    if (!session || session.view.getMode() !== "preview") return;
    const raw = e.target;
    const target = raw instanceof Element ? raw : raw instanceof Node ? raw.parentElement : null;
    if (!target) return;
    const previewEl = session.view.previewMode.containerEl;
    if (!previewEl.contains(target)) return;
    if (target.closest("a, button, input, .clickable-icon, .readaloud-header-controls")) return;
    const win = previewEl.ownerDocument.defaultView;
    const sel = win?.getSelection();
    if (sel && !sel.isCollapsed) return;
    try {
      const { renderer } = session.view.previewMode;
      const sec = renderer.sections.find((s) => s.el.isConnected && s.el.contains(target));
      const doc = session.cm.state.doc;
      const all = segment(doc.toString(), { maxLength: this.settings.maxLength, filters: this.currentFilters() });
      if (!all.length) return;
      let best = null;
      const page = previewEl.ownerDocument;
      const pickInContainer = (el, candidates2, secFrom) => {
        if (!el || !candidates2.length) return null;
        let chosen = candidates2[0];
        let word = null;
        const caret = page.caretPositionFromPoint?.(e.clientX, e.clientY);
        if (!caret || !el.contains(caret.offsetNode)) return { seg: chosen, word };
        const caretNode = caret.offsetNode;
        const caretOffset = caret.offset;
        const nodes = [];
        const walker = page.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
        let clickChars = 0;
        for (const n of nodes) {
          if (n === caretNode) {
            clickChars += caretOffset;
            break;
          }
          clickChars += n.data.length;
        }
        let bestDist = Infinity;
        for (const seg of candidates2) {
          const hint = secFrom !== null && seg.from > secFrom ? keyLength(speakable(doc.sliceString(secFrom, seg.from), this.currentFilters())) : 0;
          const found = matchText(nodes.map((n) => n.data), seg.text, hint);
          if (!found) continue;
          let startChars = 0;
          let endChars = 0;
          let domSlice = "";
          for (let i = 0; i < nodes.length; i++) {
            if (i < found.start[0]) startChars += nodes[i].data.length;
            else if (i === found.start[0]) startChars += found.start[1];
            if (i < found.end[0]) endChars += nodes[i].data.length;
            else if (i === found.end[0]) {
              endChars += nodes[i].data.length ? found.end[1] : 0;
              break;
            }
          }
          if (clickChars >= startChars && clickChars <= endChars) {
            chosen = seg;
            for (let ni = found.start[0]; ni <= found.end[0]; ni++) {
              const from = ni === found.start[0] ? found.start[1] : 0;
              const to = ni === found.end[0] ? found.end[1] : nodes[ni].data.length;
              domSlice += nodes[ni].data.slice(from, to);
            }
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
      if (sec && Number.isFinite(sec.lineStart) && Number.isFinite(sec.lineEnd)) {
        const secFrom = doc.line(Math.min(Math.max(1, sec.lineStart + 1), doc.lines)).from;
        const secTo = doc.line(Math.min(Math.max(1, sec.lineEnd + 1), doc.lines)).to;
        const candidates2 = all.filter((s) => s.to > secFrom && s.from <= secTo);
        best = pickInContainer(sec.el, candidates2, secFrom);
      }
      if (!best) {
        const blockEl = target.closest("p, li, h1, h2, h3, h4, h5, h6, blockquote") ?? sec?.el ?? null;
        const blockText = blockEl?.textContent?.trim();
        if (blockText) {
          best = pickInContainer(blockEl, all.filter((s) => matchText([blockText], s.text, 0)), null);
        }
      }
      if (!best) return;
      const targetSeg = best.word ? { ...best.seg, text: best.word } : best.seg;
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
      console.warn("Read Aloud click-to-jump:", err);
    }
  }
  /** The word highlights take the theme's accent color, so they match it. */
  syncThemeAccent() {
    try {
      const probe = document.body.createSpan();
      probe.setCssProps({ color: "var(--color-green, var(--interactive-accent))", display: "none" });
      const col = getComputedStyle(probe).color;
      probe.remove();
      const m = col.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) document.documentElement.setCssProps({ "--readaloud-accent-rgb": `${m[1]}, ${m[2]}, ${m[3]}` });
    } catch {
    }
  }
  /**
   * Moves the reading view's highlight on as the audio plays: the words are
   * weighed by length, and the four newest are kept, each fainter than the
   * last. It stops when the sentence does.
   */
  startWordHighlightLoop() {
    if (this.wordRafId) window.cancelAnimationFrame(this.wordRafId);
    const tick = () => {
      const st = this.previewWordState;
      const session = this.session;
      if (!st || !session || !session.current || session.current.id !== st.trackId) {
        this.wordRafId = 0;
        return;
      }
      const track = session.current;
      const dur = track.duration || Math.max(0.4, st.totalWeight * 0.055);
      const elapsed = this.audio && track.startAt !== void 0 ? Math.max(0, this.audio.currentTime - track.startAt) : 0;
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
        const name = "readaloud-word-" + age;
        if (idx >= 0) hl.set(name, new st.win.Highlight(st.words[idx].range));
        else hl.delete(name);
      }
      this.wordRafId = window.requestAnimationFrame(tick);
    };
    this.wordRafId = window.requestAnimationFrame(tick);
  }
  clearPreviewHighlight() {
    if (this.wordRafId) {
      window.cancelAnimationFrame(this.wordRafId);
      this.wordRafId = 0;
    }
    this.previewWordState = null;
    try {
      const hl = this.previewWin?.CSS.highlights;
      if (hl) {
        hl.delete("readaloud-current");
        for (let age = 0; age < 4; age++) hl.delete("readaloud-word-" + age);
      }
    } catch {
    }
    this.previewWin = null;
  }
  /**
   * The controls in the status bar: a label, then previous sentence, pause,
   * next sentence and stop buttons. They are built once and only updated,
   * each button with its own tooltip, so a tooltip always points at the
   * button under the mouse.
   */
  buildStatus() {
    this.status = this.addStatusBarItem();
    this.status.addClass("readaloud-status");
    this.statusLabel = this.status.createSpan({ cls: "readaloud-status-label" });
    const button = (icon, tooltip, onClick) => {
      const el = this.status.createDiv({ cls: "readaloud-status-button clickable-icon" });
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
      });
      if (icon) (0, import_obsidian.setIcon)(el, icon);
      if (tooltip) (0, import_obsidian.setTooltip)(el, tooltip, { placement: "top" });
      return el;
    };
    button("chevron-left", "Previous sentence", () => this.skip(-1, "sentence"));
    this.pauseButton = button(null, null, () => this.togglePause());
    button("chevron-right", "Next sentence", () => this.skip(1, "sentence"));
    button("square", "Stop", () => this.stop());
  }
  updateStatus() {
    this.updateHeaderControls();
    this.updateMediaSession();
    const s = this.session;
    const nextEl = s && s.view.getMode() === "preview" ? s.view.previewMode.containerEl : null;
    if (this.activePreviewEl && this.activePreviewEl !== nextEl) {
      this.activePreviewEl.classList.remove("readaloud-active-preview");
    }
    this.activePreviewEl = nextEl;
    this.activePreviewEl?.classList.add("readaloud-active-preview");
    if (!s) {
      this.status.hide();
      return;
    }
    this.status.show();
    this.statusLabel.setText(s.loading ? "Starting\u2026" : s.paused ? "Paused" : "Reading");
    const icon = s.paused ? "play" : "pause";
    if (this.pauseButton.dataset.icon !== icon) {
      this.pauseButton.dataset.icon = icon;
      (0, import_obsidian.setIcon)(this.pauseButton, icon);
      (0, import_obsidian.setTooltip)(this.pauseButton, s.paused ? "Resume" : "Pause", { placement: "top" });
    }
  }
  /**
   * The controls in the note's header, before its own: play (or pause and
   * resume), stop, and the speed. They show while reading, except play, which
   * starts it; the note's own buttons stay where they are.
   */
  updateHeaderControls() {
    const s = this.session;
    if (!s) this.closeSpeedPopover();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      const actions = view.containerEl.querySelector(".view-actions");
      if (!actions) continue;
      let wrap = actions.querySelector(".readaloud-header-controls");
      if (!wrap) {
        const created = actions.createDiv({ cls: "readaloud-header-controls" });
        const mk = (cls, onClick) => {
          const btn = created.createEl("button", { cls: "clickable-icon view-action " + cls });
          btn.type = "button";
          btn.addEventListener("mousedown", (e) => e.preventDefault());
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            onClick();
          });
          return btn;
        };
        mk("readaloud-hdr-toggle", () => {
          if (!this.session) void this.startInView(view, "auto");
          else this.togglePause();
        });
        mk("readaloud-hdr-stop", () => this.stop());
        const speedBtn2 = mk("readaloud-hdr-speed", () => this.toggleSpeedPopover(speedBtn2));
        actions.insertBefore(created, actions.firstChild);
        wrap = created;
      }
      const toggleBtn = wrap.querySelector(".readaloud-hdr-toggle");
      const stopBtn = wrap.querySelector(".readaloud-hdr-stop");
      const speedBtn = wrap.querySelector(".readaloud-hdr-speed");
      if (!toggleBtn || !stopBtn) continue;
      const toggleIcon = !s || s.paused ? "play" : "pause";
      const toggleTip = !s ? "Read aloud (selection or note)" : s.paused ? "Resume" : "Pause";
      if (toggleBtn.dataset.icon !== toggleIcon) {
        toggleBtn.dataset.icon = toggleIcon;
        (0, import_obsidian.setIcon)(toggleBtn, toggleIcon);
      }
      toggleBtn.setAttribute("aria-label", toggleTip);
      if (!stopBtn.dataset.icon) {
        stopBtn.dataset.icon = "square";
        (0, import_obsidian.setIcon)(stopBtn, "square");
        stopBtn.setAttribute("aria-label", "Stop");
      }
      stopBtn.setCssProps({ display: s ? "" : "none" });
      if (speedBtn) {
        speedBtn.setText(`${Number(this.settings.speed.toFixed(2))}\xD7`);
        speedBtn.setAttribute("aria-label", "Reading speed");
        speedBtn.setCssProps({ display: s ? "" : "none" });
      }
    }
  }
  /** Opens the speed slider under the header's speed button, or closes it. */
  toggleSpeedPopover(anchorBtn) {
    if (this.speedPopover) {
      this.closeSpeedPopover();
      return;
    }
    const doc = anchorBtn.ownerDocument;
    const pop = doc.body.createDiv({ cls: "readaloud-speed-popover" });
    const row = pop.createDiv({ cls: "readaloud-speed-row" });
    row.createSpan({ text: "Speed" });
    const val = row.createSpan({ cls: "readaloud-speed-val", text: `${Number(this.settings.speed.toFixed(2))}\xD7` });
    const slider = pop.createEl("input");
    slider.type = "range";
    slider.min = "0.7";
    slider.max = "2.0";
    slider.step = "0.05";
    slider.value = String(this.settings.speed);
    slider.addEventListener("input", () => {
      const next = parseFloat(slider.value);
      this.settings.speed = next;
      const txt = `${Number(next.toFixed(2))}\xD7`;
      val.setText(txt);
      for (const b of doc.querySelectorAll(".readaloud-hdr-speed")) b.setText(txt);
      if (this.session) this.session.next = null;
    });
    slider.addEventListener("change", () => {
      void this.saveSettings();
    });
    const rect = anchorBtn.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const left = Math.min(Math.max(8, rect.right - popRect.width), doc.documentElement.clientWidth - popRect.width - 8);
    pop.setCssProps({ top: `${rect.bottom + 6}px`, left: `${left}px` });
    const onDown = (ev) => {
      const t = ev.target;
      if (t instanceof Node && (pop.contains(t) || anchorBtn.contains(t))) return;
      this.closeSpeedPopover();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") this.closeSpeedPopover();
    };
    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("keydown", onKey, true);
    this.speedPopover = { pop, doc, onDown, onKey };
  }
  closeSpeedPopover() {
    const sp = this.speedPopover;
    if (!sp) return;
    sp.doc.removeEventListener("pointerdown", sp.onDown, true);
    sp.doc.removeEventListener("keydown", sp.onKey, true);
    sp.pop.remove();
    this.speedPopover = null;
  }
  /**
   * The media controls of the system (MPRIS, the buttons of Bluetooth
   * earbuds) follow an <audio> element, so a silent one plays while reading,
   * and its pause, stop and next do what the status bar does.
   */
  updateMediaSession() {
    const s = this.session;
    if (s && !s.paused) {
      const el = this.ensureMediaEl();
      if (el.paused) void el.play().catch(() => {
      });
    } else if (this.mediaEl) {
      if (!this.mediaEl.paused) this.mediaEl.pause();
      if (!s) this.mediaEl.currentTime = 0;
    }
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    if (!s) {
      ms.playbackState = "none";
      ms.metadata = null;
      for (const act of ["play", "pause", "stop", "previoustrack", "nexttrack"]) {
        try {
          ms.setActionHandler(act, null);
        } catch {
        }
      }
      return;
    }
    if (typeof MediaMetadata !== "undefined") {
      ms.metadata = new MediaMetadata({
        title: s.file?.basename ?? "Read Aloud",
        artist: "Obsidian Read Aloud"
      });
    }
    ms.playbackState = s.paused ? "paused" : "playing";
    const handlers = [
      ["play", () => {
        if (this.session?.paused) this.togglePause();
      }],
      ["pause", () => {
        if (this.session && !this.session.paused) this.togglePause();
      }],
      ["stop", () => this.stop()],
      ["previoustrack", () => this.skip(-1, "sentence")],
      ["nexttrack", () => this.skip(1, "sentence")]
    ];
    for (const [act, fn] of handlers) {
      try {
        ms.setActionHandler(act, fn);
      } catch {
      }
    }
  }
  async loadSettings() {
    const saved = await this.loadData();
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
    if (this.settings.calibreDebug === "/opt/calibre/calibre-debug") this.settings.calibreDebug = "";
    if (this.settings.voicesDir === path3.join(os2.homedir(), ".cache", "calibre", "piper-voices")) {
      this.settings.voicesDir = "";
    }
    if (this.settings.engine !== "edge") this.settings.engine = "piper";
  }
  /** The engine changed: stop reading, and free calibre's memory if it is no longer used. */
  engineChanged() {
    this.stop();
    this.stopTest();
    this.manualScrollUntil = 0;
    if (this.usingEdge()) this.piper.stop();
  }
  /** The voice setting changed: read on with it from the next piece. */
  async voiceChanged() {
    if (!this.session || this.session.loading) return;
    try {
      const model = await this.voiceModel();
      if (model && this.session) this.session.model = model;
    } catch {
    }
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var ReadAloudSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    // What the speech server told, plus the download section's choices.
    this.engine = { status: "checking" };
    this.needsCheck = true;
    // look again when the tab is next shown
    this.edgeState = { status: "checking" };
    this.edgeNeedsCheck = true;
    this.downloadLang = null;
    this.downloadKey = null;
    this.downloading = null;
    this.progressEl = null;
    this.plugin = plugin;
  }
  /**
   * Asks the speech server about calibre and the voices, then redraws. What
   * was known stays on screen meanwhile, unless `fresh`.
   */
  async check(fresh = false) {
    if (fresh || this.engine.status !== "ok") {
      this.engine = { status: "checking" };
      this.update();
    }
    let engine;
    try {
      const { voices: list, dir } = await this.plugin.catalog();
      const info = this.plugin.piper.info ?? { calibre: "", voicesDir: dir };
      engine = { status: "ok", info, voices: list, dir };
    } catch (err) {
      engine = { status: "error", error: errorText(err) };
    }
    this.engine = engine;
    this.update();
  }
  /** Loads the list of Edge voices (once per session, unless `fresh`), then redraws. */
  async checkEdge(fresh = false) {
    if (!fresh && this.plugin.edgeVoices) {
      this.edgeState = { status: "ok", voices: this.plugin.edgeVoices };
      this.update();
      return;
    }
    this.edgeState = { status: "checking" };
    this.update();
    try {
      this.edgeState = { status: "ok", voices: await this.plugin.loadEdgeVoices(fresh) };
    } catch (err) {
      this.edgeState = { status: "error", error: errorText(err) };
    }
    this.update();
  }
  hide() {
    this.plugin.stopTest();
    this.needsCheck = true;
    this.edgeNeedsCheck = true;
    super.hide();
  }
  /** Starts the speech server anew, e.g. after calibre was installed. */
  restartEngine() {
    this.plugin.stop();
    this.plugin.piper.stop();
    this.plugin.forgetCalibre();
    void this.check(true);
  }
  getControlValue(key) {
    if (key === "voice" && this.engine.status === "ok") {
      return chooseVoice(this.engine.voices, this.plugin.settings.voice, userLocales()) ?? "";
    }
    if (key === "edgeVoice") return this.plugin.edgeVoice();
    return super.getControlValue(key);
  }
  async setControlValue(key, value) {
    const settings = this.plugin.settings;
    settings[key] = typeof value === "string" ? value.trim() : value;
    await this.plugin.saveSettings();
    if (key === "voice" || key === "edgeVoice") void this.plugin.voiceChanged();
    if (key === "calibreDebug") this.plugin.forgetCalibre();
    if (key === "engine") {
      this.plugin.engineChanged();
      this.update();
    }
  }
  getSettingDefinitions() {
    return [
      {
        name: "User guide",
        desc: "Setting up calibre and voices on Windows, macOS and Linux, and how to use the plugin.",
        aliases: ["help", "install"],
        render: (setting) => {
          setting.addButton((b) => b.setButtonText("Open help").onClick(() => new HelpModal(this.app, this.plugin).open()));
        }
      },
      {
        type: "group",
        heading: "Speech engine",
        items: [
          {
            name: "Speech engine",
            desc: `Piper runs on this computer, through calibre: your notes never leave it. Microsoft Edge's neural voices sound clearer in some languages (Hungarian, for one), but work only online: every sentence read is sent to Microsoft's servers. They are reached through an unofficial interface (the one Edge's own "Read aloud" uses), which may stop working at any time.`,
            aliases: ["engine", "piper", "edge", "microsoft", "online", "offline"],
            control: {
              type: "dropdown",
              key: "engine",
              defaultValue: "piper",
              options: {
                piper: "Piper on this computer (offline, needs calibre)",
                edge: "Microsoft Edge voices (online)"
              }
            }
          },
          this.plugin.settings.engine === "edge" ? {
            name: "Microsoft Edge voices",
            desc: "Reads with the voices of Microsoft Edge's online speech service. No calibre needed.",
            aliases: ["edge", "microsoft", "online", "status"],
            render: (setting) => this.renderEdge(setting)
          } : {
            name: "calibre with Piper",
            desc: "Read Aloud speaks with the Piper built into calibre 8.8 or newer.",
            aliases: ["calibre", "engine", "status"],
            render: (setting) => this.renderEngine(setting)
          }
        ]
      },
      {
        type: "group",
        heading: "Voice",
        items: this.plugin.settings.engine === "edge" ? this.edgeVoiceItems() : this.voiceItems()
      },
      ...this.plugin.settings.engine === "edge" ? [] : [this.downloadGroup()],
      {
        type: "group",
        heading: "Reading",
        items: [
          {
            name: "Longest piece spoken at once (characters)",
            desc: "Notes are read sentence by sentence; a sentence longer than this is cut at commas.",
            control: { type: "slider", key: "maxLength", min: 120, max: 800, step: 20, defaultValue: 300 }
          },
          {
            name: "Pause between paragraphs (seconds)",
            control: {
              type: "slider",
              key: "paragraphPause",
              min: 0,
              max: 2,
              step: 0.1,
              defaultValue: 0.5,
              displayFormat: (v) => `${v.toFixed(1)} s`
            }
          },
          {
            name: "Scroll along",
            desc: "Keep the sentence being read in view.",
            control: { type: "toggle", key: "follow", defaultValue: true }
          }
        ]
      },
      {
        type: "group",
        heading: "Filters",
        items: [
          {
            name: "Skip tables",
            desc: "Skip Markdown tables when reading.",
            control: { type: "toggle", key: "skipTables", defaultValue: true }
          },
          {
            name: "Skip footnotes",
            desc: "Skip footnote definitions ([^id]: ...).",
            control: { type: "toggle", key: "skipFootnotes", defaultValue: true }
          },
          {
            name: "Skip headings",
            desc: "Skip Markdown headings (# ...).",
            control: { type: "toggle", key: "skipHeadings", defaultValue: false }
          },
          {
            name: "Skip blockquotes",
            desc: "Skip quoted blocks (> ...).",
            control: { type: "toggle", key: "skipBlockquotes", defaultValue: false }
          },
          {
            name: "Skip callouts",
            desc: "Skip Obsidian callout blocks (> [!note] ...).",
            control: { type: "toggle", key: "skipCallouts", defaultValue: false }
          },
          {
            name: "Skip inline code",
            desc: "Skip `inline code` spans.",
            control: { type: "toggle", key: "skipInlineCode", defaultValue: false }
          },
          {
            name: "Skip inline math",
            desc: "Skip $inline math$ expressions.",
            control: { type: "toggle", key: "skipInlineMath", defaultValue: false }
          },
          {
            name: "Skip tags",
            desc: "Skip #tags when reading.",
            control: { type: "toggle", key: "skipTags", defaultValue: true }
          }
        ]
      },
      {
        type: "group",
        heading: "Advanced",
        items: [
          {
            name: "Path of calibre-debug",
            desc: "Leave empty to find calibre automatically. Needed only for calibre in an unusual place, such as the portable version on Windows. A folder (Calibre2, calibre.app) is fine too.",
            control: {
              type: "text",
              key: "calibreDebug",
              placeholder: "Found automatically",
              validate: (value) => validCalibrePath(value)
            }
          },
          {
            name: "Voices folder",
            desc: `Leave empty to share the voices with calibre's e-book viewer. Voices from elsewhere (an .onnx file with its .onnx.json) can be put in this folder too. Click "Check again" above after changing it.`,
            control: { type: "text", key: "voicesDir", placeholder: "calibre's voices folder" }
          }
        ]
      }
    ];
  }
  /** Voices to download from the Piper project: only for Piper. */
  downloadGroup() {
    return {
      type: "group",
      heading: "Download voices",
      items: this.engine.status !== "ok" ? [this.waitingItem("Voice to download")] : [
        {
          name: "Language",
          desc: "Voices in 58 languages, from the Piper project (huggingface.co/rhasspy/piper-voices).",
          aliases: ["download", "voices"],
          render: (setting) => this.renderLanguage(setting)
        },
        {
          name: "Voice to download",
          desc: 'Most voices are 20\u2013120 MB. "medium" is a good balance of quality and speed.',
          aliases: ["download"],
          render: (setting) => this.renderDownload(setting)
        }
      ]
    };
  }
  renderEdge(setting) {
    if (this.edgeNeedsCheck) {
      this.edgeNeedsCheck = false;
      window.setTimeout(() => {
        void this.checkEdge();
      }, 0);
    }
    const e = this.edgeState;
    const warning = "Every sentence read is sent to Microsoft's servers. This is an unofficial interface, which may stop working at any time; Piper keeps working offline.";
    if (e.status === "checking") {
      setting.setDesc("Loading the list of voices\u2026");
    } else if (e.status === "ok") {
      const languages2 = new Set(e.voices.map((v) => v.locale.split("-")[0])).size;
      setting.setDesc(createFragment((f) => {
        f.appendText(`\u2713 ${e.voices.length} voices in ${languages2} languages.`);
        f.createEl("br");
        f.appendText(warning);
      }));
    } else {
      setting.setDesc(createFragment((f) => {
        f.createSpan({ cls: "readaloud-error", text: `\u2717 ${e.error}` });
        f.createEl("br");
        f.appendText("The Hungarian and English voices can still be chosen; reading needs an internet connection. ");
        f.appendText(warning);
      }));
    }
    setting.addButton((b) => b.setButtonText("Check again").setDisabled(e.status === "checking").onClick(() => {
      void this.checkEdge(true);
    }));
  }
  /** The Edge voices for the dropdown: those in the user's languages first, then by language. */
  edgeVoiceOptions() {
    const list = this.edgeState.status === "ok" ? [...this.edgeState.voices] : [...BUILT_IN_VOICES];
    const chosen = this.plugin.edgeVoice();
    if (!list.some((v) => v.name === chosen)) {
      list.push({ name: chosen, locale: localeOfVoice(chosen), gender: "" });
    }
    const mine = new Set(userLocales().map((l) => l.split(/[-_]/)[0].toLowerCase()));
    const label = (v) => `${languageName(v.locale)} \u2013 ${edgeVoiceName(v)}` + (v.gender ? ` (${v.gender.toLowerCase()})` : "");
    const rank = (v) => mine.has(v.locale.split("-")[0].toLowerCase()) ? 0 : 1;
    list.sort((a, b) => rank(a) - rank(b) || label(a).localeCompare(label(b)));
    const options = {};
    for (const v of list) options[v.name] = label(v);
    return options;
  }
  edgeVoiceItems() {
    return [
      {
        name: "Voice",
        desc: "The Microsoft Edge voice that reads your notes. Choose one in the language of your notes.",
        aliases: ["edge", "microsoft"],
        control: { type: "dropdown", key: "edgeVoice", options: this.edgeVoiceOptions() }
      },
      {
        name: "Listen to this voice",
        desc: "Reads a sample sentence with the voice chosen above (online).",
        aliases: ["test", "sample", "try"],
        action: () => this.plugin.testEdgeVoice(this.plugin.edgeVoice())
      },
      {
        name: "Speed",
        desc: "At 1, the voice keeps its own pace. A change is heard from the next sentence.",
        control: {
          type: "slider",
          key: "speed",
          min: 0.6,
          max: 2,
          step: 0.05,
          defaultValue: 1,
          displayFormat: (v) => `${v.toFixed(2)}\xD7`
        }
      }
    ];
  }
  renderEngine(setting) {
    if (this.needsCheck) {
      this.needsCheck = false;
      window.setTimeout(() => {
        void this.check();
      }, 0);
    }
    const e = this.engine;
    if (e.status === "checking") {
      setting.setDesc("Looking for calibre\u2026");
    } else if (e.status === "ok") {
      const where = this.plugin.calibre();
      setting.setDesc(createFragment((f) => {
        f.appendText(`\u2713 calibre ${e.info.calibre} found: ${where ? where.label : ""}`);
        f.createEl("br");
        f.appendText(`Voices folder: ${e.dir}`);
      }));
    } else {
      setting.setDesc(createFragment((f) => {
        f.createSpan({ cls: "readaloud-error", text: `\u2717 ${e.error}` });
        f.createEl("br");
        f.appendText("Install calibre 8.8 or newer from ");
        f.createEl("a", { text: "calibre-ebook.com", href: "https://calibre-ebook.com/download" });
        f.appendText(", then click Check again. The help tells how, for each system.");
      }));
    }
    setting.addButton((b) => b.setButtonText("Check again").setDisabled(e.status === "checking").onClick(() => this.restartEngine()));
  }
  /** A row standing in for what needs calibre, until it is found. */
  waitingItem(name) {
    return {
      name,
      desc: this.engine.status === "checking" ? "Looking for calibre\u2026" : "Available once calibre is found.",
      aliases: ["voice", "download"]
    };
  }
  voiceItems() {
    const speed = {
      name: "Speed",
      desc: "At 1, the voice keeps its own pace. Changing the speed reloads the voice (a few seconds).",
      control: {
        type: "slider",
        key: "speed",
        min: 0.6,
        max: 2,
        step: 0.05,
        defaultValue: 1,
        displayFormat: (v) => `${v.toFixed(2)}\xD7`
      }
    };
    if (this.engine.status !== "ok") return [this.waitingItem("Voice"), speed];
    const installed = this.engine.voices.filter((v) => v.installed).sort(byLanguageThenName);
    if (!installed.length) {
      return [{ name: "Voice", desc: "No voice is installed yet. Download one below." }, speed];
    }
    const options = {};
    for (const v of installed) options[v.key] = voiceLabel(v);
    return [
      {
        name: "Voice",
        desc: "The voice that reads your notes.",
        control: { type: "dropdown", key: "voice", options }
      },
      {
        name: "Listen to this voice",
        desc: "Reads a sample sentence with the voice chosen above.",
        aliases: ["test", "sample", "try"],
        action: () => {
          const key = this.getControlValue("voice");
          const voice = installed.find((v) => v.key === key);
          if (voice) this.plugin.testVoice(voice).catch((err) => new import_obsidian.Notice("Read Aloud: " + errorText(err)));
        }
      },
      speed
    ];
  }
  /** The voices of the language chosen for download, and that language. */
  downloadChoices() {
    const all = this.engine.status === "ok" ? this.engine.voices.filter((v) => v.lang) : [];
    const langs = languages(all);
    if (!this.downloadLang || !langs.some((l) => l.lang === this.downloadLang)) {
      this.downloadLang = preferredLanguage(all, userLocales());
    }
    const inLang = all.filter((v) => v.lang === this.downloadLang).sort(byLanguageThenName);
    if (!inLang.some((v) => v.key === this.downloadKey)) {
      this.downloadKey = (inLang.find((v) => !v.installed) ?? inLang[0])?.key ?? null;
    }
    return { langs, inLang };
  }
  renderLanguage(setting) {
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
  renderDownload(setting) {
    const { inLang } = this.downloadChoices();
    const chosen = inLang.find((v) => v.key === this.downloadKey);
    const busy = this.downloading;
    if (busy) setting.setDesc(busy.text);
    else if (chosen && chosen.installed) setting.setDesc("This voice is installed.");
    this.progressEl = busy ? setting.descEl : null;
    setting.addDropdown((dd) => {
      for (const v of inLang) dd.addOption(v.key, voiceName(v) + (v.installed ? " \u2713" : ""));
      if (this.downloadKey) dd.setValue(this.downloadKey);
      dd.onChange((value) => {
        this.downloadKey = value;
        this.update();
      });
    });
    setting.addButton((b) => {
      b.setButtonText(chosen && chosen.installed ? "Download again" : "Download").setDisabled(!chosen || !!busy).onClick(() => {
        if (chosen) void this.download(chosen);
      });
      if (chosen && !chosen.installed) b.setCta();
    });
  }
  async download(voice) {
    const settings = this.plugin.settings;
    const mb = (n) => (n / 1048576).toFixed(0);
    const downloading = { key: voice.key, text: "Starting the download\u2026" };
    this.downloading = downloading;
    this.update();
    try {
      await this.plugin.startPiper();
      await this.plugin.piper.download(voice.key, settings.voicesDir, (done, total) => {
        downloading.text = total ? `Downloading\u2026 ${Math.floor(100 * done / total)}% of ${mb(total)} MB` : `Downloading\u2026 ${mb(done)} MB`;
        if (this.progressEl && this.progressEl.isConnected) this.progressEl.setText(downloading.text);
      });
      settings.voice = voice.key;
      await this.plugin.saveSettings();
      void this.plugin.voiceChanged();
      new import_obsidian.Notice(`Read Aloud: ${voiceLabel(voice)} is installed and selected.`);
    } catch (err) {
      new import_obsidian.Notice(`Read Aloud: could not download ${voice.key}: ${errorText(err)}`, 1e4);
    }
    this.downloading = null;
    await this.check();
  }
};
function validCalibrePath(value) {
  if (!value.trim() || process.env.FLATPAK_ID) return void 0;
  const found = findCalibre(value);
  if (found && !fs3.existsSync(found.file)) return `There is no ${found.file}.`;
  return void 0;
}
var HelpModal = class extends import_obsidian.Modal {
  constructor(app, plugin) {
    super(app);
    this.component = null;
    this.plugin = plugin;
  }
  onOpen() {
    this.modalEl.addClass("readaloud-help");
    this.contentEl.empty();
    const component = new import_obsidian.Component();
    component.load();
    this.component = component;
    void import_obsidian.MarkdownRenderer.render(this.app, HELP_default, this.contentEl, "", component);
  }
  onClose() {
    this.component?.unload();
    this.component = null;
    this.contentEl.empty();
  }
};
var main_default = ReadAloudPlugin;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_SETTINGS,
  ReadAloudSettingTab,
  preparePiperText
});
