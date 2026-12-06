import crypto from 'node:crypto';
import vm from 'node:vm';
import WebSocket from 'ws';
import type {
  BookSource,
  BookTtsVoiceBinding,
  HttpTTS,
  StoryboardSegment,
  TtsEngineKind,
  TtsScriptEngine,
  TtsScriptOption,
  TtsScriptVoice,
} from '../../shared/types';
import { EDGE_TTS_VOICES } from '../../shared/defaults';
import { isSpeakableText, sanitizeTtsText, splitLongTtsText } from '../../shared/ttsText';
import type { LegadoStore } from '../store';
import { LegadoJsRuntime } from './legadoJsRuntime';
import { buildWavHeader, TtsScriptEngineRuntime } from './ttsScriptEngine';
import log from '../logger';

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_WSS_PRIMARY = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const EDGE_CHROMIUM_FULL = '143.0.3650.75';
const EDGE_CHROMIUM_MAJOR = '143';
const EDGE_GEC_VERSION = `1-${EDGE_CHROMIUM_FULL}`;
const EDGE_IDLE_CLOSE_MS = 45_000;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateSecMsGec(clockSkewSec = 0): string {
  const unixSec = Date.now() / 1000 + clockSkewSec;
  const winTicks = Math.floor((unixSec + 11644473600) / 300) * 300 * 10_000_000;
  const str = `${winTicks}${TRUSTED_CLIENT_TOKEN}`;
  return crypto.createHash('sha256').update(str, 'ascii').digest('hex').toUpperCase();
}

function buildSilentWavBase64(durationMs = 240): string {
  const sampleRate = 16000;
  const numSamples = Math.max(160, Math.round((sampleRate * durationMs) / 1000));
  const pcm = Buffer.alloc(numSamples * 2, 0);
  const header = buildWavHeader(pcm.length, { sampleRate, channels: 1, bitsPerSample: 16 });
  return Buffer.concat([header, pcm]).toString('base64');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface SynthesizeOptions {
  text: string;
  engine: TtsEngineKind;
  voiceId: string;
  rate?: number; // 0.5 - 5.0
  pitch?: number; // -20 to +20 Hz
  volume?: number; // 0 - 1
  httpTtsId?: number;
  scriptEngineId?: string;
  styleId?: string;
  model?: string;
  emotion?: string;
}

export interface SynthesizeResult {
  audioBase64: string;
  mimeType: string;
  usedEngine: TtsEngineKind;
}

class EdgeHttpError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
  ) {
    super(message);
  }
}

export class TtsEngineService {
  public readonly scriptRuntime: TtsScriptEngineRuntime;
  private readonly jsRuntime: LegadoJsRuntime;
  private edgeClockSkewSec = 0;

  // Single persistent Edge WebSocket + strict serial FIFO queue (eliminates HTTP 429 burst handshakes)
  private edgeWs: WebSocket | null = null;
  private edgeIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private edgeQueue: Promise<unknown> = Promise.resolve();

  constructor(private store: LegadoStore) {
    this.scriptRuntime = new TtsScriptEngineRuntime(store);
    this.jsRuntime = new LegadoJsRuntime(store);
  }

  getBuiltinVoices() {
    return EDGE_TTS_VOICES;
  }

  // ==================== V2 Script Engine Management ====================

  getScriptEngines(): TtsScriptEngine[] {
    return this.scriptRuntime.getEngines();
  }

  saveScriptEngine(engine: TtsScriptEngine): TtsScriptEngine[] {
    return this.scriptRuntime.saveEngine(engine);
  }

  deleteScriptEngine(id: string): TtsScriptEngine[] {
    return this.scriptRuntime.deleteEngine(id);
  }

  importScriptOrHttpText(text: string) {
    return this.scriptRuntime.importText(text);
  }

  restoreBuiltinScripts(): TtsScriptEngine[] {
    return this.scriptRuntime.restoreBuiltIns();
  }

  loadScriptOptions(engineId: string): Promise<TtsScriptOption[]> {
    return this.scriptRuntime.loadOptions(engineId);
  }

  fetchScriptVoices(engineId: string, forceRefresh = false): Promise<TtsScriptVoice[]> {
    return this.scriptRuntime.fetchVoices(engineId, forceRefresh);
  }

  /**
   * 路由规则（对齐阅读C ReadAloudTtsRouter）：
   * BookRole 绑定 > 性别对白绑定 > 默认旁白绑定 > 引擎默认
   */
  resolveVoiceForSegment(
    bookUrl: string,
    segment: StoryboardSegment,
    fallbackEngine: TtsEngineKind,
    fallbackVoiceId: string,
    fallbackScriptEngineId?: string,
  ): {
    engine: TtsEngineKind;
    voiceId: string;
    scriptEngineId?: string;
    httpTtsId?: number;
    styleId?: string;
    rate?: number;
  } {
    const bindings: BookTtsVoiceBinding[] = this.store.getTtsVoiceBindings(bookUrl);

    if (segment.kind !== 'NARRATION' && segment.speakerName) {
      const charBind = bindings.find(
        (b) => b.targetType === 'character' && b.targetKey === segment.speakerName,
      );
      if (charBind) {
        return {
          engine: charBind.engine,
          voiceId: charBind.voiceId,
          scriptEngineId: charBind.scriptEngineId,
          httpTtsId: charBind.httpTtsId,
          styleId: charBind.styleId,
          rate: charBind.rate,
        };
      }

      const genderKey = segment.speakerGender === 'male' ? 'dialogue_male' : 'dialogue_female';
      const genderBind = bindings.find((b) => b.targetType === genderKey);
      if (genderBind) {
        return {
          engine: genderBind.engine,
          voiceId: genderBind.voiceId,
          scriptEngineId: genderBind.scriptEngineId,
          httpTtsId: genderBind.httpTtsId,
          styleId: genderBind.styleId,
          rate: genderBind.rate,
        };
      }

      if (fallbackEngine === 'edge') {
        if (segment.speakerGender === 'male') {
          return { engine: 'edge', voiceId: 'zh-CN-YunxiNeural' };
        }
        if (segment.speakerGender === 'female') {
          return { engine: 'edge', voiceId: 'zh-CN-XiaoyiNeural' };
        }
      } else if (fallbackEngine === 'script' && fallbackScriptEngineId) {
        // Smart gender differentiation within the active V2 script engine (e.g. MiMo 苏打/白桦 vs 冰糖/茉莉)
        const eng = this.scriptRuntime.getEngineById(fallbackScriptEngineId);
        const voices = eng?.voices || [];
        if (voices.length > 1 && (segment.speakerGender === 'male' || segment.speakerGender === 'female')) {
          const match = voices.find(
            (v) =>
              (v.gender || '').toLowerCase() === segment.speakerGender &&
              v.id !== fallbackVoiceId,
          ) || voices.find((v) => (v.gender || '').toLowerCase() === segment.speakerGender);
          if (match) {
            return {
              engine: 'script',
              scriptEngineId: fallbackScriptEngineId,
              voiceId: match.id,
              styleId: eng?.activeStyleId,
            };
          }
        }
      }
    }

    const narratorBind = bindings.find((b) => b.targetType === 'narrator');
    if (narratorBind) {
      return {
        engine: narratorBind.engine,
        voiceId: narratorBind.voiceId,
        scriptEngineId: narratorBind.scriptEngineId,
        httpTtsId: narratorBind.httpTtsId,
        styleId: narratorBind.styleId,
        rate: narratorBind.rate,
      };
    }

    return {
      engine: fallbackEngine,
      voiceId: fallbackVoiceId,
      scriptEngineId: fallbackEngine === 'script' ? fallbackScriptEngineId : undefined,
    };
  }

  async synthesize(opts: SynthesizeOptions): Promise<SynthesizeResult> {
    const cleanText = sanitizeTtsText(opts.text);
    // Align with Android AppPattern.notReadAloudRegex: pure punctuation/ellipsis/whitespace -> brief silent WAV
    if (!isSpeakableText(cleanText)) {
      return {
        audioBase64: buildSilentWavBase64(240),
        mimeType: 'audio/wav',
        usedEngine: opts.engine,
      };
    }

    if (opts.engine === 'script') {
      const engineId = opts.scriptEngineId || this.store.getSettings().ttsScriptEngineId;
      if (!engineId) throw new Error('请先选择一个 V2 脚本朗读引擎');
      const res = await this.scriptRuntime.synthesize({
        engineId,
        text: cleanText,
        voiceId: opts.voiceId,
        styleId: opts.styleId,
        rate: opts.rate,
        volume: opts.volume,
        pitch: opts.pitch,
        emotion: opts.emotion,
      });
      return {
        audioBase64: res.audioBase64,
        mimeType: res.mimeType,
        usedEngine: 'script',
      };
    }

    if (opts.engine === 'http') {
      const id = opts.httpTtsId ?? this.store.getSettings().ttsHttpId;
      const cfg = this.store.getHttpTts().find((t) => t.id === id);
      if (!cfg) throw new Error('请先在朗读引擎中选择一个 HTTP TTS 接口');
      return this.synthesizeHttpTts(cfg, cleanText, opts.rate ?? 1.0);
    }

    if (opts.engine === 'openai') {
      return this.synthesizeOpenAiTts(cleanText, opts.voiceId, opts.rate ?? 1.0, opts.model);
    }

    if (opts.engine === 'edge') {
      return this.synthesizeEdgeTts(
        cleanText,
        opts.voiceId || 'zh-CN-XiaoxiaoNeural',
        opts.rate ?? 1.0,
        opts.pitch ?? 0,
      );
    }

    throw new Error('FALLBACK_WEB_SPEECH');
  }

  // ==================== Edge Persistent WS + Serial Queue + 429 Backoff ====================

  private enqueueEdgeTask<T>(task: () => Promise<T>): Promise<T> {
    const run = this.edgeQueue.then(task, task);
    this.edgeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private resetEdgeIdleTimer() {
    if (this.edgeIdleTimer) clearTimeout(this.edgeIdleTimer);
    this.edgeIdleTimer = setTimeout(() => {
      this.closeEdgeWs();
    }, EDGE_IDLE_CLOSE_MS);
  }

  private closeEdgeWs() {
    if (this.edgeIdleTimer) {
      clearTimeout(this.edgeIdleTimer);
      this.edgeIdleTimer = null;
    }
    if (this.edgeWs) {
      try {
        this.edgeWs.removeAllListeners();
        this.edgeWs.close();
      } catch {
        // ignore
      }
      this.edgeWs = null;
    }
  }

  private ensureEdgeWs(): Promise<WebSocket> {
    if (this.edgeWs && this.edgeWs.readyState === WebSocket.OPEN) {
      this.resetEdgeIdleTimer();
      return Promise.resolve(this.edgeWs);
    }
    this.closeEdgeWs();

    const connId = crypto.randomUUID().replace(/-/g, '');
    const muid = crypto.randomBytes(16).toString('hex').toUpperCase();
    const gec = generateSecMsGec(this.edgeClockSkewSec);
    const url =
      `${EDGE_WSS_PRIMARY}?Ocp-Apim-Subscription-Key=${TRUSTED_CLIENT_TOKEN}` +
      `&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${EDGE_GEC_VERSION}&ConnectionId=${connId}`;

    return new Promise<WebSocket>((resolve, reject) => {
      let settled = false;
      let httpStatus: number | undefined;

      const ws = new WebSocket(url, {
        headers: {
          'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${EDGE_CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${EDGE_CHROMIUM_MAJOR}.0.0.0`,
          Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
          'Accept-Encoding': 'gzip, deflate, br',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          Pragma: 'no-cache',
          'Cache-Control': 'no-cache',
          Cookie: `muid=${muid};`,
        },
        handshakeTimeout: 10000,
      });

      ws.on('unexpected-response', (_req, res) => {
        httpStatus = res.statusCode;
        const dateHeader = res.headers.date;
        if (dateHeader) {
          const serverMs = Date.parse(dateHeader);
          if (Number.isFinite(serverMs)) {
            this.edgeClockSkewSec = (serverMs - Date.now()) / 1000;
            log.info('[tts] Calibrated Edge clock skew (sec):', Math.round(this.edgeClockSkewSec));
          }
        }
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new EdgeHttpError(`Edge 神经语音握手被拒绝 (HTTP ${httpStatus})`, httpStatus));
        }
      });

      ws.on('open', () => {
        if (settled) return;
        settled = true;
        const ts = new Date().toUTCString();
        const configMsg =
          `X-Timestamp:${ts}\r\n` +
          `Content-Type:application/json; charset=utf-8\r\n` +
          `Path:speech.config\r\n\r\n` +
          JSON.stringify({
            context: {
              synthesis: {
                audio: {
                  metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                  outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
                },
              },
            },
          });
        ws.send(configMsg);
        this.edgeWs = ws;
        ws.on('close', () => {
          if (this.edgeWs === ws) this.edgeWs = null;
        });
        ws.on('error', () => {
          if (this.edgeWs === ws) this.closeEdgeWs();
        });
        this.resetEdgeIdleTimer();
        resolve(ws);
      });

      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          const detail = httpStatus ? `HTTP ${httpStatus}` : err.message;
          reject(new EdgeHttpError(`Edge 神经语音连接失败 (${detail})`, httpStatus));
        }
      });
    });
  }

  private sendEdgeTurn(ws: WebSocket, text: string, voice: string, rate: number, pitchHz: number): Promise<Buffer> {
    const reqId = crypto.randomUUID().replace(/-/g, '');
    const ratePct = Math.max(-50, Math.min(150, Math.round((rate - 1) * 100)));
    const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
    const pitchInt = Math.max(-50, Math.min(50, Math.round(pitchHz)));
    const pitchStr = `${pitchInt >= 0 ? '+' : ''}${pitchInt}Hz`;
    const langMatch = voice.match(/^([a-z]{2}-[A-Z]{2})/);
    const xmlLang = langMatch ? langMatch[1] : 'zh-CN';
    const ts = new Date().toUTCString();

    const ssml =
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${xmlLang}'>` +
      `<voice name='${escapeXml(voice)}'>` +
      `<prosody pitch='${pitchStr}' rate='${rateStr}' volume='+0%'>${escapeXml(text)}</prosody>` +
      `</voice></speak>`;

    const ssmlMsg =
      `X-RequestId:${reqId}\r\n` +
      `Content-Type:application/ssml+xml\r\n` +
      `X-Timestamp:${ts}\r\n` +
      `Path:ssml\r\n\r\n` +
      ssml;

    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let done = false;

      const cleanup = () => {
        clearTimeout(timer);
        ws.off('message', onMessage);
        ws.off('close', onClose);
        ws.off('error', onError);
      };

      const onMessage = (data: WebSocket.RawData, isBinary: boolean) => {
        if (done) return;
        if (!isBinary) {
          const msg = data.toString('utf8');
          if (msg.includes('Path:turn.end')) {
            done = true;
            cleanup();
            this.resetEdgeIdleTimer();
            resolve(Buffer.concat(chunks));
          }
          return;
        }
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        const marker = Buffer.from('Path:audio\r\n');
        const idx = buf.indexOf(marker);
        if (idx >= 0) {
          chunks.push(buf.subarray(idx + marker.length));
        }
      };

      const onClose = () => {
        if (done) return;
        done = true;
        cleanup();
        const merged = Buffer.concat(chunks);
        if (merged.length > 0) resolve(merged);
        else reject(new EdgeHttpError('Edge 神经语音连接中断'));
      };

      const onError = (err: Error) => {
        if (done) return;
        done = true;
        cleanup();
        reject(new EdgeHttpError(`Edge 神经语音传输失败: ${err.message}`));
      };

      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          cleanup();
          this.closeEdgeWs();
          reject(new EdgeHttpError('Edge 神经语音合成超时（15s）'));
        }
      }, 15000);

      ws.on('message', onMessage);
      ws.once('close', onClose);
      ws.once('error', onError);

      try {
        ws.send(ssmlMsg);
      } catch (err) {
        if (!done) {
          done = true;
          cleanup();
          this.closeEdgeWs();
          reject(new EdgeHttpError(`Edge 神经语音发送失败: ${(err as Error).message}`));
        }
      }
    });
  }

  private async synthesizeEdgeChunkSerial(
    text: string,
    voice: string,
    rate: number,
    pitchHz: number,
  ): Promise<Buffer> {
    const backoffDelays = [1200, 2600, 4500];
    let lastErr: Error | null = null;

    for (let attempt = 0; attempt <= backoffDelays.length; attempt++) {
      try {
        const ws = await this.ensureEdgeWs();
        return await this.sendEdgeTurn(ws, text, voice, rate, pitchHz);
      } catch (err) {
        lastErr = err as Error;
        this.closeEdgeWs();
        const status = err instanceof EdgeHttpError ? err.statusCode : undefined;
        log.warn(`[tts] Edge TTS attempt ${attempt + 1} failed:`, lastErr.message);

        if (attempt >= backoffDelays.length) break;

        if (status === 429 || status === 503) {
          const jitter = Math.round(Math.random() * 400);
          await sleep(backoffDelays[attempt] + jitter);
        } else if (status === 403) {
          // Clock skew was calibrated in unexpected-response; short wait then retry once
          if (attempt >= 1) break;
          await sleep(300);
        } else {
          await sleep(450 * (attempt + 1));
        }
      }
    }
    throw lastErr || new Error('Edge 神经语音合成失败');
  }

  async synthesizeEdgeTts(
    text: string,
    voice: string,
    rate = 1.0,
    pitchHz = 0,
  ): Promise<SynthesizeResult> {
    const chunks = splitLongTtsText(text, 450);
    if (chunks.length === 0) {
      return {
        audioBase64: buildSilentWavBase64(240),
        mimeType: 'audio/wav',
        usedEngine: 'edge',
      };
    }

    return this.enqueueEdgeTask(async () => {
      const mp3Buffers: Buffer[] = [];
      for (const chunk of chunks) {
        if (!isSpeakableText(chunk)) continue;
        const buf = await this.synthesizeEdgeChunkSerial(chunk, voice, rate, pitchHz);
        if (buf.length > 0) mp3Buffers.push(buf);
      }
      const merged = Buffer.concat(mp3Buffers);
      if (merged.length === 0) {
        // Rare exotic symbol text that Edge considers silent -> graceful brief pause instead of fatal error
        log.info('[tts] Edge returned 0 bytes for text, returning brief silent WAV:', text.slice(0, 40));
        return {
          audioBase64: buildSilentWavBase64(240),
          mimeType: 'audio/wav',
          usedEngine: 'edge',
        };
      }
      return {
        audioBase64: merged.toString('base64'),
        mimeType: 'audio/mpeg',
        usedEngine: 'edge',
      };
    });
  }

  private evalHttpTtsTemplate(
    template: string,
    speakText: string,
    speakSpeed: number,
    jsLib?: string,
  ): string {
    return template.replace(/\{\{([\s\S]+?)\}\}/g, (_m, expr: string) => {
      const code = expr.trim();
      if (code === 'speakText') return encodeURIComponent(speakText);
      if (code === 'speakSpeed') return String(speakSpeed);
      try {
        const sandbox = {
          speakText,
          speakSpeed,
          java: {
            encodeURI: (s: string) => encodeURIComponent(String(s ?? '')),
            base64Encode: (s: string) => Buffer.from(String(s ?? ''), 'utf8').toString('base64'),
          },
          String,
          Number,
          Math,
          JSON,
          encodeURIComponent,
        };
        const val = vm.runInNewContext(`${jsLib || ''}\n(${code})`, sandbox, { timeout: 2000 });
        return val === undefined || val === null ? '' : String(val);
      } catch {
        return '';
      }
    });
  }

  async synthesizeHttpTts(cfg: HttpTTS, text: string, rate: number): Promise<SynthesizeResult> {
    const speakSpeed = Math.round(rate * 10);
    let rawUrl = cfg.url.trim();

    if (rawUrl.startsWith('@js:') || rawUrl.startsWith('<js>')) {
      const jsCode = rawUrl.startsWith('@js:')
        ? rawUrl.slice(4)
        : rawUrl.replace(/^<js>([\s\S]*?)<\/js>$/i, '$1');
      const pseudoSource: BookSource = {
        bookSourceUrl: `http-tts://${cfg.id}`,
        bookSourceName: cfg.name,
        bookSourceType: 1,
        customOrder: 0,
        enabled: true,
        enabledExplore: false,
        jsLib: cfg.jsLib,
        loginUrl: cfg.loginUrl,
        loginUi: cfg.loginUi,
        header: cfg.header,
        lastUpdateTime: cfg.lastUpdateTime,
        respondTime: 1000,
        weight: 0,
      };
      const outcome = await this.jsRuntime.execute({
        source: pseudoSource,
        code: jsCode,
        extraGlobals: { speakText: text, speakSpeed },
        timeoutMs: 15000,
      });
      if (!outcome.ok || !outcome.value) {
        throw new Error(`HTTP TTS @js 执行失败: ${outcome.error || '返回空 URL'}`);
      }
      rawUrl = String(outcome.value).trim();
    }

    let method = 'GET';
    let body: string | undefined;
    let headers: Record<string, string> = {};
    if (cfg.header) {
      try {
        headers = JSON.parse(cfg.header) as Record<string, string>;
      } catch {
        // ignore
      }
    }

    const optMatch = rawUrl.match(/,\s*(\{[\s\S]*\})\s*$/);
    if (optMatch && optMatch.index !== undefined) {
      rawUrl = rawUrl.slice(0, optMatch.index).trim();
      const optStr = this.evalHttpTtsTemplate(optMatch[1], text, speakSpeed, cfg.jsLib);
      try {
        const opt = JSON.parse(optStr) as {
          method?: string;
          body?: unknown;
          headers?: Record<string, string>;
        };
        if (opt.method) method = opt.method.toUpperCase();
        if (opt.body !== undefined && opt.body !== null) {
          body = typeof opt.body === 'string' ? opt.body : JSON.stringify(opt.body);
        }
        if (opt.headers) headers = { ...headers, ...opt.headers };
      } catch {
        // ignore
      }
    }

    rawUrl = this.evalHttpTtsTemplate(rawUrl, text, speakSpeed, cfg.jsLib);
    if (!/^https?:\/\//i.test(rawUrl)) {
      throw new Error(`HTTP TTS 生成的地址无效: ${rawUrl.slice(0, 80)}`);
    }

    const res = await fetch(rawUrl, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP TTS 请求失败: HTTP ${res.status}`);
    const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (ct === 'application/json' || ct.startsWith('text/')) {
      throw new Error(`HTTP TTS 返回非音频内容 (${ct}): ${buf.toString('utf8').slice(0, 160)}`);
    }
    if (buf.length === 0) throw new Error('HTTP TTS 返回空音频');
    return {
      audioBase64: buf.toString('base64'),
      mimeType: ct || cfg.contentType || 'audio/mpeg',
      usedEngine: 'http',
    };
  }

  async synthesizeOpenAiTts(
    text: string,
    voice: string,
    rate: number,
    customModel?: string,
  ): Promise<SynthesizeResult> {
    const settings = this.store.getSettings();
    const provider =
      this.store.getAiProviders().find((p) => p.id === settings.aiActiveProviderId) ||
      this.store.getAiProviders()[0];
    if (!provider || !provider.apiKey) {
      throw new Error('请先在 AI 设置中配置 OpenAI 兼容接口密钥');
    }
    const model = (customModel || settings.ttsOpenAiModel || 'tts-1').trim() || 'tts-1';
    const endpoint = `${provider.baseUrl.replace(/\/+$/, '')}/audio/speech`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        voice: voice || 'alloy',
        input: text,
        speed: Math.min(4, Math.max(0.25, rate)),
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`OpenAI TTS 错误: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      audioBase64: buf.toString('base64'),
      mimeType: 'audio/mpeg',
      usedEngine: 'openai',
    };
  }
}
