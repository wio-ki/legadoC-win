import crypto from 'node:crypto';
import WebSocket from 'ws';
import type { BookTtsVoiceBinding, HttpTTS, StoryboardSegment, TtsEngineKind } from '../../shared/types';
import { EDGE_TTS_VOICES } from '../../shared/defaults';
import type { LegadoStore } from '../store';
import log from '../logger';

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_WSS_BASE =
  'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateSecMsGec(): string {
  // Windows filetime ticks (100ns intervals since 1601-01-01) rounded down to 5-minute window
  const unixSec = Date.now() / 1000;
  const winTicks = Math.floor((unixSec + 11644473600) / 300) * 300 * 10_000_000;
  const str = `${winTicks}${TRUSTED_CLIENT_TOKEN}`;
  return crypto.createHash('sha256').update(str, 'ascii').digest('hex').toUpperCase();
}

export interface SynthesizeOptions {
  text: string;
  engine: TtsEngineKind;
  voiceId: string;
  rate?: number; // 0.5 - 2.5
  pitch?: number; // -20 to +20 Hz
  httpTtsId?: number;
}

export interface SynthesizeResult {
  audioBase64: string;
  mimeType: string;
  usedEngine: TtsEngineKind;
}

export class TtsEngineService {
  constructor(private store: LegadoStore) {}

  getBuiltinVoices() {
    return EDGE_TTS_VOICES;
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
  ): { engine: TtsEngineKind; voiceId: string; rate?: number } {
    const bindings: BookTtsVoiceBinding[] = this.store.getTtsVoiceBindings(bookUrl);

    if (segment.kind !== 'NARRATION' && segment.speakerName) {
      const charBind = bindings.find(
        (b) => b.targetType === 'character' && b.targetKey === segment.speakerName,
      );
      if (charBind) return { engine: charBind.engine, voiceId: charBind.voiceId, rate: charBind.rate };

      const genderKey = segment.speakerGender === 'male' ? 'dialogue_male' : 'dialogue_female';
      const genderBind = bindings.find((b) => b.targetType === genderKey);
      if (genderBind) {
        return { engine: genderBind.engine, voiceId: genderBind.voiceId, rate: genderBind.rate };
      }

      // Smart default gender differentiation with built-in Edge voices
      if (fallbackEngine === 'edge') {
        if (segment.speakerGender === 'male') {
          return { engine: 'edge', voiceId: 'zh-CN-YunxiNeural' };
        }
        if (segment.speakerGender === 'female') {
          return { engine: 'edge', voiceId: 'zh-CN-XiaoyiNeural' };
        }
      }
    }

    const narratorBind = bindings.find((b) => b.targetType === 'narrator');
    if (narratorBind) {
      return { engine: narratorBind.engine, voiceId: narratorBind.voiceId, rate: narratorBind.rate };
    }

    return { engine: fallbackEngine, voiceId: fallbackVoiceId };
  }

  async synthesize(opts: SynthesizeOptions): Promise<SynthesizeResult> {
    const cleanText = opts.text.replace(/\s+/g, ' ').trim();
    if (!cleanText) throw new Error('朗读文本为空');

    if (opts.engine === 'http' && opts.httpTtsId) {
      const cfg = this.store.getHttpTts().find((t) => t.id === opts.httpTtsId);
      if (cfg) {
        return this.synthesizeHttpTts(cfg, cleanText, opts.rate ?? 1.0);
      }
    }

    if (opts.engine === 'openai') {
      return this.synthesizeOpenAiTts(cleanText, opts.voiceId, opts.rate ?? 1.0);
    }

    if (opts.engine === 'edge') {
      return this.synthesizeEdgeTts(cleanText, opts.voiceId || 'zh-CN-XiaoxiaoNeural', opts.rate ?? 1.0);
    }

    throw new Error('FALLBACK_WEB_SPEECH');
  }

  async synthesizeEdgeTts(text: string, voice: string, rate = 1.0): Promise<SynthesizeResult> {
    const reqId = crypto.randomUUID().replace(/-/g, '');
    const ratePct = Math.round((rate - 1) * 100);
    const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
    const gec = generateSecMsGec();
    const url = `${EDGE_WSS_BASE}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-130.0.2849.68&ConnectionId=${reqId}`;

    return new Promise<SynthesizeResult>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let done = false;
      const ws = new WebSocket(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
          Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
          Pragma: 'no-cache',
          'Cache-Control': 'no-cache',
        },
        handshakeTimeout: 10000,
      });

      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error('Edge TTS 合成超时'));
        }
      }, 15000);

      ws.on('open', () => {
        const ts = new Date().toString();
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

        const ssml =
          `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>` +
          `<voice name='${escapeXml(voice)}'>` +
          `<prosody pitch='+0Hz' rate='${rateStr}' volume='+0%'>${escapeXml(text)}</prosody>` +
          `</voice></speak>`;

        const ssmlMsg =
          `X-RequestId:${reqId}\r\n` +
          `Content-Type:application/ssml+xml\r\n` +
          `X-Timestamp:${ts}Z\r\n` +
          `Path:ssml\r\n\r\n` +
          ssml;
        ws.send(ssmlMsg);
      });

      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          const msg = data.toString('utf8');
          if (msg.includes('Path:turn.end')) {
            done = true;
            clearTimeout(timer);
            ws.close();
            const merged = Buffer.concat(chunks);
            if (merged.length === 0) {
              reject(new Error('Edge TTS 返回空音频'));
            } else {
              resolve({
                audioBase64: merged.toString('base64'),
                mimeType: 'audio/mpeg',
                usedEngine: 'edge',
              });
            }
          }
          return;
        }
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        const marker = Buffer.from('Path:audio\r\n');
        const idx = buf.indexOf(marker);
        if (idx >= 0) {
          chunks.push(buf.subarray(idx + marker.length));
        }
      });

      ws.on('error', (err) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          log.warn('[tts] Edge WS error:', err.message);
          reject(err);
        }
      });

      ws.on('close', () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          const merged = Buffer.concat(chunks);
          if (merged.length > 0) {
            resolve({
              audioBase64: merged.toString('base64'),
              mimeType: 'audio/mpeg',
              usedEngine: 'edge',
            });
          } else {
            reject(new Error('Edge TTS 连接异常断开'));
          }
        }
      });
    });
  }

  async synthesizeHttpTts(cfg: HttpTTS, text: string, rate: number): Promise<SynthesizeResult> {
    const speakSpeed = Math.round(rate * 10);
    let rawUrl = cfg.url
      .replace(/\{\{\s*java\.encodeURI\(speakText\)\s*\}\}/g, encodeURIComponent(text))
      .replace(/\{\{\s*speakText\s*\}\}/g, encodeURIComponent(text))
      .replace(/\{\{\s*speakSpeed\s*\}\}/g, String(speakSpeed));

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
      try {
        const opt = JSON.parse(optMatch[1]) as {
          method?: string;
          body?: string;
          headers?: Record<string, string>;
        };
        if (opt.method) method = opt.method.toUpperCase();
        if (opt.body) {
          body = String(opt.body)
            .replace(/\{\{\s*speakText\s*\}\}/g, text)
            .replace(/\{\{\s*speakSpeed\s*\}\}/g, String(speakSpeed));
        }
        if (opt.headers) headers = { ...headers, ...opt.headers };
      } catch {
        // ignore
      }
    }

    const res = await fetch(rawUrl, { method, headers, body: method === 'POST' ? body : undefined });
    if (!res.ok) throw new Error(`HTTP TTS 请求失败: ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      audioBase64: buf.toString('base64'),
      mimeType: res.headers.get('content-type') || cfg.contentType || 'audio/mpeg',
      usedEngine: 'http',
    };
  }

  async synthesizeOpenAiTts(text: string, voice: string, rate: number): Promise<SynthesizeResult> {
    const settings = this.store.getSettings();
    const provider =
      this.store.getAiProviders().find((p) => p.id === settings.aiActiveProviderId) ||
      this.store.getAiProviders()[0];
    if (!provider || !provider.apiKey) {
      throw new Error('请先在 AI 设置中配置 OpenAI 兼容接口密钥');
    }
    const endpoint = `${provider.baseUrl.replace(/\/+$/, '')}/audio/speech`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'tts-1',
        voice: voice || 'alloy',
        input: text,
        speed: Math.min(4, Math.max(0.25, rate)),
      }),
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
