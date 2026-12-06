import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import type {
  BookSource,
  HttpTTS,
  TtsScriptEngine,
  TtsScriptOption,
  TtsScriptVoice,
  TtsVoiceStyle,
} from '../../shared/types';
import type { LegadoStore } from '../store';
import { LegadoJsRuntime } from './legadoJsRuntime';
import log from '../logger';

const DEFAULT_SCRIPT_FILES = [
  'next_edge_proxy.js',
  'multitts_forwarder.js',
  'mimo_v25_tts.js',
  'stepaudio_25_tts.js',
  'mossland_tts.js',
];

interface TtsPcmConfig {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

interface TtsWebSocketTextRule {
  matchPath: string;
  equalsValue?: string;
  notEqualsValue?: string;
  sendMessages: string[];
  audioPath?: string;
  audioEncoding?: string;
  finish: boolean;
  errorPath?: string;
}

interface TtsWebSocketConfig {
  openMessages: string[];
  textRules: TtsWebSocketTextRule[];
  binaryAudio: boolean;
  finishOnClose: boolean;
  connectTimeoutSeconds: number;
  firstAudioTimeoutSeconds: number;
  idleTimeoutSeconds: number;
  finishGraceMillis: number;
  maxAudioBytes: number;
  pcm?: TtsPcmConfig;
}

interface TtsSseConfig {
  dataPrefix: string;
  doneData: string;
  finishOnEof: boolean;
  textRules: TtsWebSocketTextRule[];
  maxAudioBytes: number;
  pcm?: TtsPcmConfig;
}

interface TtsScriptRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  requestContentType?: string;
  audioContentType: string;
  responseType: 'audio' | 'json';
  audioExtract?: string;
  audioEncoding: string;
  timeoutSeconds: number;
  retry: number;
  transport: 'http' | 'websocket' | 'sse';
  webSocketConfig?: TtsWebSocketConfig;
  sseConfig?: TtsSseConfig;
}

function resolveBuiltinTtsDir(): string | null {
  const candidates = [
    path.join(__dirname, 'tts'),
    path.join(__dirname, '../assets/tts'),
    path.join(__dirname, '../../electron/assets/tts'),
    path.join(process.cwd(), 'electron/assets/tts'),
    path.join(process.cwd(), 'dist-electron/tts'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      return dir;
    }
  }
  return null;
}

function parseHeaderTag(script: string, key: string): string | undefined {
  const m = script.match(new RegExp(`^\\s*//\\s*@${key}\\s+(.+?)\\s*$`, 'mi'));
  return m ? m[1].trim() : undefined;
}

export function parseScriptEngineFromCode(
  script: string,
  builtIn = false,
): TtsScriptEngine | null {
  const trimmed = script.trim();
  if (!trimmed) return null;
  const hasSynthesize = /function\s+synthesize\s*\(/.test(trimmed);
  const name = parseHeaderTag(trimmed, 'name');
  if (!hasSynthesize && !name) return null;

  const uuid =
    parseHeaderTag(trimmed, 'uuid') ||
    `custom_tts_${crypto.createHash('md5').update(trimmed).digest('hex').slice(0, 12)}`;
  const enabledTag = parseHeaderTag(trimmed, 'enabled');
  const capabilitiesRaw = parseHeaderTag(trimmed, 'capabilities') || '';
  const capabilities = capabilitiesRaw
    .split(/[,，]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return {
    id: uuid,
    name: name || '自定义脚本朗读引擎',
    version: parseHeaderTag(trimmed, 'version') || '1.0.0',
    author: parseHeaderTag(trimmed, 'author') || '',
    url: parseHeaderTag(trimmed, 'url') || '',
    description: parseHeaderTag(trimmed, 'description') || '',
    sampleText: parseHeaderTag(trimmed, 'sampleText') || '',
    enabled: enabledTag ? enabledTag.toLowerCase() !== 'false' : true,
    builtIn,
    script: trimmed,
    optionValues: {},
    contentType: parseHeaderTag(trimmed, 'audioType') || 'audio/mpeg',
    defaultSpeed: clampInt(parseHeaderTag(trimmed, 'defaultSpeed'), 50, 0, 100),
    defaultVolume: clampInt(parseHeaderTag(trimmed, 'defaultVolume'), 50, 0, 100),
    defaultPitch: clampInt(parseHeaderTag(trimmed, 'defaultPitch'), 50, 0, 100),
    voices: [],
    capabilities,
  };
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function buildWavHeader(pcmBytes: number, pcm: TtsPcmConfig): Buffer {
  const channels = pcm.channels || 1;
  const sampleRate = pcm.sampleRate || 24000;
  const bitsPerSample = pcm.bitsPerSample || 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBytes, 40);
  return header;
}

export function extractJsonByPath(root: unknown, dotPath?: string): unknown {
  if (!dotPath || !dotPath.trim()) {
    if (typeof root === 'string') return root;
    if (root && typeof root === 'object') {
      const obj = root as Record<string, unknown>;
      for (const k of ['audio', 'audioContent', 'audio_content', 'data', 'url', 'result']) {
        if (obj[k] !== undefined && obj[k] !== null) return obj[k];
      }
    }
    return undefined;
  }
  const tokens = dotPath
    .trim()
    .replace(/^\$\.?/, '')
    .split('.')
    .filter(Boolean);
  let cur: unknown = root;
  for (const token of tokens) {
    if (cur === null || cur === undefined) return undefined;
    const name = token.split('[')[0];
    if (name) {
      if (typeof cur !== 'object') return undefined;
      cur = (cur as Record<string, unknown>)[name];
    }
    const idxMatches = token.matchAll(/\[(\d+)\]/g);
    for (const m of idxMatches) {
      if (!Array.isArray(cur)) return undefined;
      const idx = Number(m[1]);
      cur = cur[idx];
    }
  }
  return cur;
}

function extractPrimitiveString(val: unknown): string | undefined {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'string') return val.trim() ? val : undefined;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    return (
      extractPrimitiveString(obj.value) ||
      extractPrimitiveString(obj.audio) ||
      extractPrimitiveString(obj.url)
    );
  }
  return undefined;
}

function parseStyleOptions(extra: Record<string, unknown> | undefined): TtsVoiceStyle[] {
  const styles = extra?.styles;
  if (!styles) return [];
  const out: TtsVoiceStyle[] = [];
  const pushItem = (raw: unknown, defaultId: string) => {
    if (typeof raw === 'string') {
      const s = raw.trim();
      if (s) out.push({ id: defaultId || s, name: s, value: s });
    } else if (raw && typeof raw === 'object') {
      const o = raw as Record<string, unknown>;
      const id = String(o.id ?? o.value ?? o.name ?? defaultId).trim();
      const name = String(o.name ?? o.label ?? id).trim();
      if (id && name) {
        out.push({
          id,
          name,
          value: o.value !== undefined ? String(o.value) : id,
          tag: o.tag !== undefined ? String(o.tag) : undefined,
        });
      }
    }
  };
  if (Array.isArray(styles)) {
    styles.forEach((item, idx) => pushItem(item, String(idx)));
  } else if (typeof styles === 'object') {
    Object.entries(styles as Record<string, unknown>).forEach(([k, v]) => pushItem(v, k));
  } else if (typeof styles === 'string') {
    styles
      .split(/[,，|/]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => out.push({ id: s, name: s, value: s }));
  }
  const seen = new Set<string>();
  return out.filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
}

export function parseVoicesPayload(raw: unknown): TtsScriptVoice[] {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  let list: unknown[] = [];
  if (Array.isArray(data)) {
    list = data;
  } else if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.voices)) {
      list = obj.voices;
    } else if (Array.isArray(obj.data)) {
      list = obj.data;
    } else if (obj.data && typeof obj.data === 'object') {
      const d = obj.data as Record<string, unknown>;
      if (d.catalog && typeof d.catalog === 'object') {
        for (const items of Object.values(d.catalog as Record<string, unknown>)) {
          if (Array.isArray(items)) list.push(...items);
        }
      }
    }
  }

  const voices: TtsScriptVoice[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const id = String(o.id ?? o.voice ?? o.name ?? '').trim();
    const name = String(o.name ?? o.displayName ?? id).trim();
    if (!id || !name) continue;
    const extra = o.extra && typeof o.extra === 'object' ? (o.extra as Record<string, unknown>) : undefined;
    voices.push({
      id,
      name,
      language: o.language ? String(o.language) : o.locale ? String(o.locale) : undefined,
      gender: o.gender ? String(o.gender) : undefined,
      style: o.style ? String(o.style) : undefined,
      tags: Array.isArray(o.tags) ? o.tags.map(String) : undefined,
      sampleText: o.sample_text ? String(o.sample_text) : o.sampleText ? String(o.sampleText) : undefined,
      extra,
      styles: parseStyleOptions(extra),
    });
  }
  return voices;
}

export class TtsScriptEngineRuntime {
  private jsRuntime: LegadoJsRuntime;
  private builtinCache: TtsScriptEngine[] | null = null;
  private optionsCache = new Map<string, TtsScriptOption[]>();

  constructor(private store: LegadoStore) {
    this.jsRuntime = new LegadoJsRuntime(store);
  }

  loadBuiltInScripts(): TtsScriptEngine[] {
    if (this.builtinCache) return this.builtinCache;
    const dir = resolveBuiltinTtsDir();
    if (!dir) {
      this.builtinCache = [];
      return [];
    }
    const result: TtsScriptEngine[] = [];
    for (const file of DEFAULT_SCRIPT_FILES) {
      const p = path.join(dir, file);
      if (!fs.existsSync(p)) continue;
      try {
        const code = fs.readFileSync(p, 'utf8');
        const parsed = parseScriptEngineFromCode(code, true);
        if (parsed) result.push(parsed);
      } catch (e) {
        log.warn('[tts-v2] Failed to load built-in script:', file, (e as Error).message);
      }
    }
    this.builtinCache = result;
    return result;
  }

  getEngines(): TtsScriptEngine[] {
    const saved = this.store.getSavedTtsScriptEngines();
    const savedById = new Map(saved.map((e) => [e.id, e]));
    const deleted = new Set(this.store.getDeletedTtsScriptIds());
    const builtins = this.loadBuiltInScripts().filter((b) => !deleted.has(b.id));
    const builtinIds = new Set(builtins.map((b) => b.id));

    const mergedBuiltins = builtins.map((b) => {
      const s = savedById.get(b.id);
      if (!s) return b;
      return {
        ...b,
        ...s,
        builtIn: true,
        script: s.script?.trim() ? s.script : b.script,
      };
    });

    const custom = saved.filter((s) => !builtinIds.has(s.id) && !deleted.has(s.id));
    return [...mergedBuiltins, ...custom];
  }

  getEngineById(id: string): TtsScriptEngine | undefined {
    return this.getEngines().find((e) => e.id === id);
  }

  saveEngine(engine: TtsScriptEngine): TtsScriptEngine[] {
    this.optionsCache.delete(engine.id);
    this.store.saveTtsScriptEngine(engine);
    return this.getEngines();
  }

  deleteEngine(id: string): TtsScriptEngine[] {
    this.optionsCache.delete(id);
    this.store.deleteTtsScriptEngine(id);
    return this.getEngines();
  }

  restoreBuiltIns(): TtsScriptEngine[] {
    this.store.clearDeletedTtsScriptIds();
    this.optionsCache.clear();
    return this.getEngines();
  }

  /**
   * 兼容 App 端 SpeakEngineDialog.importLocalTtsFile：
   * 自动识别 V2 JS 脚本 / V2 JSON 引擎 / 经典 HTTP TTS JSON。
   */
  importText(rawText: string): {
    kind: 'script' | 'http';
    count: number;
    engines?: TtsScriptEngine[];
    httpTts?: HttpTTS[];
  } {
    const trimmed = rawText.trim();
    if (!trimmed) throw new Error('导入内容为空');

    // 1. Direct V2 JS script
    const fromCode = parseScriptEngineFromCode(trimmed, false);
    if (fromCode) {
      const existing = this.getEngineById(fromCode.id);
      const merged: TtsScriptEngine = existing
        ? {
            ...fromCode,
            enabled: existing.enabled,
            builtIn: existing.builtIn,
            optionValues: existing.optionValues,
            activeVoiceId: existing.activeVoiceId,
            activeStyleId: existing.activeStyleId,
          }
        : fromCode;
      this.saveEngine(merged);
      return { kind: 'script', count: 1, engines: this.getEngines() };
    }

    // 2. JSON payload (either V2 script JSON or classic HttpTTS JSON)
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('不支持的朗读引擎格式（需为 V2 JS 脚本或 JSON 配置）');
    }

    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const scriptEngines: TtsScriptEngine[] = [];
    const httpItems: HttpTTS[] = [];

    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      if (typeof o.script === 'string' && o.script.trim()) {
        const meta = parseScriptEngineFromCode(o.script, false);
        const eng: TtsScriptEngine = {
          ...(meta || {
            id: String(o.id || `custom_tts_${Date.now()}`),
            name: String(o.name || '导入脚本引擎'),
            enabled: true,
            builtIn: false,
            script: o.script,
            optionValues: {},
            defaultSpeed: 50,
            defaultVolume: 50,
            defaultPitch: 50,
            voices: [],
          }),
          id: String(o.id || meta?.id || `custom_tts_${Date.now()}`),
          name: String(o.name || meta?.name || '导入脚本引擎'),
          enabled: o.enabled !== false,
          optionValues:
            o.option_values && typeof o.option_values === 'object'
              ? (o.option_values as Record<string, string>)
              : o.optionValues && typeof o.optionValues === 'object'
                ? (o.optionValues as Record<string, string>)
                : {},
          activeVoiceId: o.active_voice_id
            ? String(o.active_voice_id)
            : o.activeVoiceId
              ? String(o.activeVoiceId)
              : undefined,
        };
        scriptEngines.push(eng);
      } else if (typeof o.url === 'string' && o.url.trim()) {
        httpItems.push({
          id: Number(o.id) || Date.now() + httpItems.length,
          name: String(o.name || 'HTTP TTS'),
          url: String(o.url),
          contentType: o.contentType ? String(o.contentType) : 'audio/mpeg',
          concurrentRate: o.concurrentRate ? String(o.concurrentRate) : undefined,
          loginUrl: o.loginUrl ? String(o.loginUrl) : undefined,
          loginUi:
            typeof o.loginUi === 'string'
              ? o.loginUi
              : o.loginUi
                ? JSON.stringify(o.loginUi)
                : undefined,
          loginCheckJs: o.loginCheckJs ? String(o.loginCheckJs) : undefined,
          header: o.header ? String(o.header) : undefined,
          jsLib: o.jsLib ? String(o.jsLib) : undefined,
          enabledCookieJar: Boolean(o.enabledCookieJar),
          lastUpdateTime: Number(o.lastUpdateTime) || Date.now(),
        });
      }
    }

    if (scriptEngines.length > 0) {
      for (const eng of scriptEngines) this.saveEngine(eng);
      return { kind: 'script', count: scriptEngines.length, engines: this.getEngines() };
    }
    if (httpItems.length > 0) {
      const updated = this.store.saveHttpTts(httpItems);
      return { kind: 'http', count: httpItems.length, httpTts: updated };
    }
    throw new Error('未识别到有效的 V2 脚本引擎或 HTTP TTS 配置');
  }

  private async callScriptFunction(
    engine: TtsScriptEngine,
    fnName: string,
    args: unknown[],
  ): Promise<string | null> {
    if (!engine.script.trim()) return null;
    const serializedArgs = args.map((a) => JSON.stringify(a)).join(', ');
    const wrappedCode = `
${engine.script}
(function() {
  if (typeof ${fnName} !== 'function') return null;
  var __res = ${fnName}(${serializedArgs});
  if (__res === null || __res === undefined) return null;
  if (typeof __res === 'string') return __res;
  return JSON.stringify(__res);
})();
`;

    // Fast path: pure JS without java.* bridge runs in ~2ms via Node vm
    if (!/\bjava\s*\./.test(engine.script)) {
      const sandbox: Record<string, unknown> = {
        console: { log: () => undefined, warn: () => undefined, error: () => undefined },
        JSON,
        Math,
        Date,
        RegExp,
        Array,
        Object,
        String,
        Number,
        Boolean,
        Error,
        encodeURIComponent,
        decodeURIComponent,
        encodeURI,
        decodeURI,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
      };
      const val = vm.runInNewContext(wrappedCode, sandbox, { timeout: 8000 });
      if (val === null || val === undefined || val === 'null') return null;
      return typeof val === 'string' ? val : JSON.stringify(val);
    }

    // Full sandbox with synchronous java.ajax() via LegadoJsRuntime
    const pseudoSource: BookSource = {
      bookSourceUrl: engine.url || `tts-script://${engine.id}`,
      bookSourceName: engine.name,
      bookSourceType: 1,
      customOrder: 0,
      enabled: true,
      enabledExplore: false,
      lastUpdateTime: Date.now(),
      respondTime: 1000,
      weight: 0,
    };
    const outcome = await this.jsRuntime.execute({
      source: pseudoSource,
      code: wrappedCode,
      baseUrl: engine.url || '',
      timeoutMs: 30000,
    });
    if (!outcome.ok) {
      throw new Error(outcome.error || `脚本 ${fnName}() 执行失败`);
    }
    if (outcome.value === null || outcome.value === undefined || outcome.value === 'null') {
      return null;
    }
    return typeof outcome.value === 'string' ? outcome.value : JSON.stringify(outcome.value);
  }

  async loadOptions(engineId: string): Promise<TtsScriptOption[]> {
    const engine = this.getEngineById(engineId);
    if (!engine) return [];
    const cacheKey = `${engine.id}:${crypto.createHash('md5').update(engine.script).digest('hex').slice(0, 8)}`;
    const cached = this.optionsCache.get(cacheKey);
    if (cached) return cached;

    try {
      const raw = await this.callScriptFunction(engine, 'options', []);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const opts: TtsScriptOption[] = parsed
        .filter((o) => o && typeof o === 'object' && o.key)
        .map((o) => ({
          key: String(o.key),
          label: o.label ? String(o.label) : String(o.key),
          type: o.type ? String(o.type) : 'text',
          defaultValue: o.defaultValue !== undefined ? String(o.defaultValue) : '',
          values: Array.isArray(o.values) ? o.values : undefined,
          hint: o.hint ? String(o.hint) : undefined,
        }));
      this.optionsCache.set(cacheKey, opts);
      return opts;
    } catch (e) {
      log.warn('[tts-v2] options() failed for', engine.id, (e as Error).message);
      return [];
    }
  }

  private async effectiveOptions(engine: TtsScriptEngine): Promise<Record<string, string>> {
    const defs = await this.loadOptions(engine.id);
    const out: Record<string, string> = { ...(engine.optionValues || {}) };
    for (const def of defs) {
      if (out[def.key] === undefined || out[def.key] === '') {
        out[def.key] = def.defaultValue || '';
      }
    }
    return out;
  }

  private buildCtx(engine: TtsScriptEngine, emotion?: string) {
    return {
      engine: { id: engine.id, name: engine.name },
      app: { packageName: 'io.legado.app.c.win', versionName: '2.0.3' },
      synthesis: emotion
        ? {
            mode: 'performance',
            expressive: { emotion, style_concepts: [emotion] },
          }
        : undefined,
    };
  }

  async fetchVoices(engineId: string, forceRefresh = false): Promise<TtsScriptVoice[]> {
    const engine = this.getEngineById(engineId);
    if (!engine) throw new Error('朗读引擎不存在');
    if (!forceRefresh && engine.voices && engine.voices.length > 0) {
      return engine.voices;
    }
    const opts = await this.effectiveOptions(engine);
    const raw = await this.callScriptFunction(engine, 'voices', [opts, this.buildCtx(engine)]);
    const voices = parseVoicesPayload(raw);
    if (voices.length > 0) {
      const activeVoiceId =
        engine.activeVoiceId && voices.some((v) => v.id === engine.activeVoiceId)
          ? engine.activeVoiceId
          : voices[0].id;
      this.saveEngine({
        ...engine,
        voices,
        activeVoiceId,
        lastVoiceUpdateTime: Date.now(),
      });
    }
    return voices;
  }

  async synthesize(params: {
    engineId: string;
    text: string;
    voiceId?: string;
    styleId?: string;
    rate?: number; // 0.5 - 5.0
    volume?: number; // 0 - 1
    pitch?: number; // -20..20 or 0..100
    emotion?: string;
  }): Promise<{ audioBase64: string; mimeType: string }> {
    const engine = this.getEngineById(params.engineId);
    if (!engine) throw new Error(`V2 朗读引擎不存在: ${params.engineId}`);
    if (!engine.enabled) throw new Error(`朗读引擎「${engine.name}」已禁用，请先在引擎配置中启用`);

    let voices = engine.voices;
    if (!voices || voices.length === 0) {
      try {
        voices = await this.fetchVoices(engine.id, false);
      } catch {
        voices = [];
      }
    }

    const targetVoiceId = params.voiceId || engine.activeVoiceId || voices[0]?.id || '';
    const voiceObj = voices.find((v) => v.id === targetVoiceId) || voices[0];
    const targetStyleId = params.styleId ?? engine.activeStyleId;
    const styleObj =
      targetStyleId && voiceObj?.styles
        ? voiceObj.styles.find((s) => s.id === targetStyleId || s.value === targetStyleId)
        : undefined;

    const voiceArg = {
      id: voiceObj?.id || targetVoiceId,
      name: voiceObj?.name || targetVoiceId,
      language: voiceObj?.language || 'zh-CN',
      gender: voiceObj?.gender || '',
      style: styleObj?.name || voiceObj?.style || '',
      style_id: styleObj?.id || null,
      style_value: styleObj?.value || styleObj?.id || null,
      style_tag: styleObj?.tag || null,
      selected_style: styleObj || null,
      tags: voiceObj?.tags || [],
      sample_text: voiceObj?.sampleText || null,
      extra: voiceObj?.extra || null,
    };

    // Map desktop rate (0.5..2.0, default 1.0) -> Android V2 0..100 scale (50 = 1.0x)
    const speed100 =
      params.rate !== undefined
        ? Math.max(0, Math.min(100, Math.round(50 + (params.rate - 1.0) * 50)))
        : engine.defaultSpeed;
    const volume100 =
      params.volume !== undefined
        ? Math.max(0, Math.min(100, Math.round(params.volume * 100)))
        : engine.defaultVolume;
    const pitch100 = engine.defaultPitch;

    const scriptParams = { speed: speed100, volume: volume100, pitch: pitch100 };
    const options = await this.effectiveOptions(engine);
    const ctx = this.buildCtx(engine, params.emotion);

    const rawReq = await this.callScriptFunction(engine, 'synthesize', [
      params.text,
      voiceArg,
      scriptParams,
      options,
      ctx,
    ]);
    if (!rawReq) throw new Error(`脚本「${engine.name}」未返回合成请求`);

    const req = this.parseSynthesisRequest(rawReq, engine);
    const attempts = Math.max(1, Math.min(4, req.retry + 1));
    let lastErr: Error | null = null;

    for (let i = 0; i < attempts; i++) {
      try {
        return await this.executeRequest(req);
      } catch (e) {
        lastErr = e as Error;
      }
    }
    throw lastErr || new Error('V2 脚本合成失败');
  }

  private parseSynthesisRequest(raw: string, engine: TtsScriptEngine): TtsScriptRequest {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('{')) {
      return {
        url: trimmed,
        method: 'GET',
        headers: {},
        audioContentType: engine.contentType || 'audio/mpeg',
        responseType: 'audio',
        audioEncoding: 'base64',
        timeoutSeconds: 30,
        retry: 0,
        transport: /^wss?:\/\//i.test(trimmed) ? 'websocket' : 'http',
      };
    }

    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    const url = String(obj.url || '').trim();
    if (!url) throw new Error('synthesize() 返回缺少 url');

    const rawHeaders = (obj.headers && typeof obj.headers === 'object'
      ? obj.headers
      : {}) as Record<string, unknown>;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (v !== undefined && v !== null) headers[k] = String(v);
    }

    const requestContentType = String(obj.requestContentType || obj.request_content_type || '').trim() || undefined;
    const audioContentType = String(
      obj.audioContentType ||
        obj.audio_content_type ||
        obj.audioType ||
        obj.audio_type ||
        obj.contentType ||
        obj.content_type ||
        engine.contentType ||
        'audio/mpeg',
    );
    const audioExtract = String(
      obj.audioExtract || obj.audio_extract || obj.audioPath || obj.audio_path || '',
    ).trim() || undefined;
    const responseType =
      String(obj.responseType || obj.response_type || (audioExtract ? 'json' : 'audio')).toLowerCase() === 'json'
        ? 'json'
        : 'audio';
    const rawTransport = String(obj.transport || '').toLowerCase();
    const transport: 'http' | 'websocket' | 'sse' =
      rawTransport === 'websocket' || /^wss?:\/\//i.test(url)
        ? 'websocket'
        : rawTransport === 'sse' || rawTransport === 'event-stream' || (obj.stream && typeof obj.stream === 'object')
          ? 'sse'
          : 'http';

    let body: string | undefined;
    if (obj.body !== undefined && obj.body !== null) {
      body = typeof obj.body === 'string' ? obj.body : JSON.stringify(obj.body);
    }

    return {
      url,
      method: String(obj.method || (body ? 'POST' : 'GET')).toUpperCase(),
      headers,
      body,
      requestContentType,
      audioContentType,
      responseType,
      audioExtract,
      audioEncoding: String(obj.audioEncoding || obj.audio_encoding || 'base64').toLowerCase(),
      timeoutSeconds: Number(obj.timeout || obj.timeoutSeconds || obj.timeout_seconds || 30) || 30,
      retry: Number(obj.retry || 0) || 0,
      transport,
      webSocketConfig:
        obj.websocket && typeof obj.websocket === 'object'
          ? this.parseWsConfig(obj.websocket as Record<string, unknown>)
          : undefined,
      sseConfig:
        obj.stream && typeof obj.stream === 'object'
          ? this.parseSseConfig(obj.stream as Record<string, unknown>)
          : undefined,
    };
  }

  private parsePcm(raw: unknown): TtsPcmConfig | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const o = raw as Record<string, unknown>;
    const sampleRate = Number(o.sampleRate || o.sample_rate || 0);
    if (!sampleRate) return undefined;
    return {
      sampleRate,
      channels: Number(o.channels || 1) || 1,
      bitsPerSample: Number(o.bitsPerSample || o.bits_per_sample || 16) || 16,
    };
  }

  private parseMessages(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => (typeof item === 'string' ? item : item && typeof item === 'object' ? JSON.stringify(item) : ''))
      .filter(Boolean);
  }

  private parseTextRules(raw: unknown): TtsWebSocketTextRule[] {
    if (!Array.isArray(raw)) return [];
    const rules: TtsWebSocketTextRule[] = [];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const o = r as Record<string, unknown>;
      const matchPath = String(o.matchPath || '').trim();
      if (!matchPath) continue;
      rules.push({
        matchPath,
        equalsValue: o.equals !== undefined && o.equals !== null ? String(o.equals) : undefined,
        notEqualsValue: o.notEquals !== undefined && o.notEquals !== null ? String(o.notEquals) : undefined,
        sendMessages: this.parseMessages(o.sendMessages),
        audioPath: o.audioPath ? String(o.audioPath) : undefined,
        audioEncoding: o.audioEncoding ? String(o.audioEncoding).toLowerCase() : 'base64',
        finish: Boolean(o.finish),
        errorPath: o.errorPath ? String(o.errorPath) : undefined,
      });
    }
    return rules;
  }

  private parseWsConfig(o: Record<string, unknown>): TtsWebSocketConfig {
    return {
      openMessages: this.parseMessages(o.openMessages),
      textRules: this.parseTextRules(o.textRules),
      binaryAudio: o.binaryAudio !== false,
      finishOnClose: Boolean(o.finishOnClose),
      connectTimeoutSeconds: Number(o.connectTimeout || 15) || 15,
      firstAudioTimeoutSeconds: Number(o.firstAudioTimeout || 15) || 15,
      idleTimeoutSeconds: Number(o.idleTimeout || 15) || 15,
      finishGraceMillis: Number(o.finishGrace || 0) || 0,
      maxAudioBytes: Number(o.maxAudioBytes || 32 * 1024 * 1024),
      pcm: this.parsePcm(o.pcm),
    };
  }

  private parseSseConfig(o: Record<string, unknown>): TtsSseConfig {
    return {
      dataPrefix: String(o.dataPrefix || 'data:'),
      doneData: String(o.doneData || '[DONE]'),
      finishOnEof: o.finishOnEof !== false,
      textRules: this.parseTextRules(o.textRules),
      maxAudioBytes: Number(o.maxAudioBytes || 32 * 1024 * 1024),
      pcm: this.parsePcm(o.pcm),
    };
  }

  private async executeRequest(req: TtsScriptRequest): Promise<{ audioBase64: string; mimeType: string }> {
    if (req.transport === 'websocket') {
      return this.executeWebSocket(req);
    }

    const headers: Record<string, string> = { ...req.headers };
    if (req.requestContentType && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = req.requestContentType;
    }

    const res = await fetch(req.url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req.body,
      signal: AbortSignal.timeout(Math.min(180, Math.max(5, req.timeoutSeconds)) * 1000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errBody.slice(0, 200) || res.statusText}`);
    }

    if (req.transport === 'sse' && req.sseConfig) {
      return this.executeSse(res, req);
    }

    if (req.responseType === 'json') {
      const bodyText = await res.text();
      let root: unknown;
      try {
        root = JSON.parse(bodyText);
      } catch {
        throw new Error(`返回内容不是有效 JSON: ${bodyText.slice(0, 160)}`);
      }
      const extracted = extractPrimitiveString(extractJsonByPath(root, req.audioExtract));
      if (!extracted) {
        throw new Error(`JSON 响应中未找到音频字段 (${req.audioExtract || 'auto'})`);
      }
      if (req.audioEncoding === 'url') {
        return this.executeRequest({
          ...req,
          url: extracted,
          method: 'GET',
          body: undefined,
          responseType: 'audio',
          audioExtract: undefined,
          retry: 0,
        });
      }
      const cleanB64 = extracted.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(cleanB64, 'base64');
      if (buf.length === 0) throw new Error('JSON 响应中的 Base64 音频为空');
      return { audioBase64: buf.toString('base64'), mimeType: req.audioContentType };
    }

    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (contentType === 'application/json' || contentType.startsWith('text/')) {
      throw new Error(`TTS 服务器返回非音频 (${contentType}): ${buf.toString('utf8').slice(0, 180)}`);
    }
    if (buf.length === 0) throw new Error('TTS 服务器返回空音频');
    return {
      audioBase64: buf.toString('base64'),
      mimeType: contentType || req.audioContentType || 'audio/mpeg',
    };
  }

  private async executeSse(
    res: Response,
    req: TtsScriptRequest,
  ): Promise<{ audioBase64: string; mimeType: string }> {
    const cfg = req.sseConfig!;
    const text = await res.text();
    const chunks: Buffer[] = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith(cfg.dataPrefix)) continue;
      const payload = line.slice(cfg.dataPrefix.length).trim();
      if (!payload || payload === cfg.doneData) break;
      const outcome = this.applyTextRules(payload, cfg.textRules);
      if (outcome.error) throw new Error(outcome.error);
      chunks.push(...outcome.audioChunks);
      if (outcome.finished) break;
    }
    const merged = Buffer.concat(chunks);
    if (merged.length === 0) throw new Error('SSE TTS 未返回音频数据');
    if (cfg.pcm) {
      const wav = Buffer.concat([buildWavHeader(merged.length, cfg.pcm), merged]);
      return { audioBase64: wav.toString('base64'), mimeType: 'audio/wav' };
    }
    return { audioBase64: merged.toString('base64'), mimeType: req.audioContentType };
  }

  private applyTextRules(
    payload: string,
    rules: TtsWebSocketTextRule[],
  ): { sendMessages: string[]; audioChunks: Buffer[]; finished: boolean; error?: string } {
    let root: unknown;
    try {
      root = JSON.parse(payload);
    } catch {
      return { sendMessages: [], audioChunks: [], finished: false };
    }
    const sendMessages: string[] = [];
    const audioChunks: Buffer[] = [];
    let finished = false;
    let error: string | undefined;

    for (const rule of rules) {
      const matchVal = extractPrimitiveString(extractJsonByPath(root, rule.matchPath));
      const matched =
        rule.equalsValue !== undefined
          ? matchVal === rule.equalsValue
          : rule.notEqualsValue !== undefined
            ? matchVal !== undefined && matchVal !== rule.notEqualsValue
            : matchVal !== undefined;
      if (!matched) continue;

      sendMessages.push(...rule.sendMessages);
      if (rule.audioPath) {
        const audioStr = extractPrimitiveString(extractJsonByPath(root, rule.audioPath));
        if (audioStr) {
          const buf =
            rule.audioEncoding === 'utf8' || rule.audioEncoding === 'utf-8' || rule.audioEncoding === 'text'
              ? Buffer.from(audioStr, 'utf8')
              : Buffer.from(audioStr.replace(/^data:[^;]+;base64,/, ''), 'base64');
          if (buf.length > 0) audioChunks.push(buf);
        }
      }
      if (rule.errorPath) {
        error = extractPrimitiveString(extractJsonByPath(root, rule.errorPath)) || 'WebSocket TTS 返回错误';
      }
      if (rule.finish) finished = true;
    }
    return { sendMessages, audioChunks, finished, error };
  }

  private executeWebSocket(req: TtsScriptRequest): Promise<{ audioBase64: string; mimeType: string }> {
    const cfg = req.webSocketConfig || {
      openMessages: [],
      textRules: [],
      binaryAudio: true,
      finishOnClose: true,
      connectTimeoutSeconds: 15,
      firstAudioTimeoutSeconds: 15,
      idleTimeoutSeconds: 15,
      finishGraceMillis: 0,
      maxAudioBytes: 32 * 1024 * 1024,
    };

    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let done = false;

      const ws = new WebSocket(req.url, {
        headers: req.headers,
        handshakeTimeout: cfg.connectTimeoutSeconds * 1000,
      });

      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // ignore
        }
        if (err) {
          reject(err);
          return;
        }
        const merged = Buffer.concat(chunks);
        if (merged.length === 0) {
          reject(new Error('WebSocket TTS 未返回音频数据'));
          return;
        }
        if (cfg.pcm) {
          const wav = Buffer.concat([buildWavHeader(merged.length, cfg.pcm), merged]);
          resolve({ audioBase64: wav.toString('base64'), mimeType: 'audio/wav' });
        } else {
          resolve({ audioBase64: merged.toString('base64'), mimeType: req.audioContentType });
        }
      };

      const timer = setTimeout(
        () => finish(new Error('WebSocket TTS 合成超时')),
        Math.min(120, Math.max(10, req.timeoutSeconds)) * 1000,
      );

      ws.on('open', () => {
        for (const msg of cfg.openMessages) ws.send(msg);
      });

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          if (!cfg.binaryAudio) return;
          const b = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
          if (b.length > 0) {
            totalBytes += b.length;
            if (totalBytes > cfg.maxAudioBytes) {
              finish(new Error('WebSocket TTS 音频超出大小限制'));
              return;
            }
            chunks.push(b);
          }
          return;
        }
        const outcome = this.applyTextRules(data.toString('utf8'), cfg.textRules);
        if (outcome.error) {
          finish(new Error(outcome.error));
          return;
        }
        for (const m of outcome.sendMessages) ws.send(m);
        for (const b of outcome.audioChunks) {
          totalBytes += b.length;
          chunks.push(b);
        }
        if (outcome.finished) {
          if (cfg.finishGraceMillis > 0) {
            setTimeout(() => finish(), Math.min(2000, cfg.finishGraceMillis));
          } else {
            finish();
          }
        }
      });

      ws.on('unexpected-response', (_r, res) => {
        finish(new Error(`WebSocket TTS 握手失败 (HTTP ${res.statusCode})`));
      });

      ws.on('error', (err) => finish(new Error(`WebSocket TTS 错误: ${err.message}`)));

      ws.on('close', () => {
        if (!done) {
          if (cfg.finishOnClose && totalBytes > 0) finish();
          else finish(new Error('WebSocket TTS 连接提前关闭'));
        }
      });
    });
  }
}
