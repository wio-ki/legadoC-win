import { onBeforeUnmount, ref } from 'vue';
import type { StoryboardSegment, TtsEngineKind } from '../../shared/types';

export interface TtsPlayerOptions {
  getBookUrl: () => string;
  getParagraphs: () => string[];
  getEngine: () => TtsEngineKind;
  getVoiceId: () => string;
  getRate: () => number;
  getVolume: () => number;
  getHttpTtsId: () => number | undefined;
  getScriptEngineId?: () => string | undefined;
  getStyleId?: () => string | undefined;
  getSystemVoiceName?: () => string | undefined;
  getFallbackToSystem?: () => boolean;
  getMultiRoleEnabled: () => boolean;
  getAutoNextChapter: () => boolean;
  onParagraphActive: (index: number) => void;
  onChapterFinished: () => Promise<boolean>;
  onError: (msg: string) => void;
  onWarn?: (msg: string) => void;
}

interface ResolvedParams {
  engine: TtsEngineKind;
  voiceId: string;
  rate: number;
  httpTtsId?: number;
  scriptEngineId?: string;
  styleId?: string;
  emotion?: string;
  speakerName: string;
}

interface SynthesizedAudio {
  audioBase64: string;
  mimeType: string;
  usedEngine: TtsEngineKind;
  fromCache?: boolean;
}

export function useTtsPlayer(opts: TtsPlayerOptions) {
  const playing = ref(false);
  const paused = ref(false);
  const loading = ref(false);
  const currentIndex = ref(-1);
  const currentSpeaker = ref('');
  const remainingTimerSec = ref(0);
  const lastUsedEngine = ref<TtsEngineKind | null>(null);

  let audioEl: HTMLAudioElement | null = null;
  let storyboard: StoryboardSegment[] = [];
  let sessionToken = 0;
  let sleepInterval: ReturnType<typeof setInterval> | null = null;
  let fallbackWarnedToken = -1;
  const prefetchCache = new Map<string, Promise<SynthesizedAudio>>();

  function clearPrefetch() {
    prefetchCache.clear();
  }

  function stopAudio() {
    if (audioEl) {
      audioEl.onended = null;
      audioEl.onerror = null;
      audioEl.pause();
      audioEl.src = '';
      audioEl = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  function stop() {
    sessionToken++;
    playing.value = false;
    paused.value = false;
    loading.value = false;
    currentIndex.value = -1;
    currentSpeaker.value = '';
    clearPrefetch();
    stopAudio();
    clearSleepTimer();
    window.legado.setKeepScreenOn(false);
  }

  function clearSleepTimer() {
    if (sleepInterval) {
      clearInterval(sleepInterval);
      sleepInterval = null;
    }
    remainingTimerSec.value = 0;
  }

  function setSleepTimer(minutes: number) {
    clearSleepTimer();
    if (minutes <= 0) return;
    remainingTimerSec.value = minutes * 60;
    sleepInterval = setInterval(() => {
      remainingTimerSec.value--;
      if (remainingTimerSec.value <= 0) {
        stop();
      }
    }, 1000);
  }

  async function resolveParagraphParams(idx: number): Promise<ResolvedParams> {
    let engine = opts.getEngine();
    let voiceId = opts.getVoiceId();
    let rate = opts.getRate();
    const httpTtsId = opts.getHttpTtsId();
    const scriptEngineId = opts.getScriptEngineId?.();
    const styleId = opts.getStyleId?.();
    let emotion: string | undefined;
    let speakerName = '';

    const seg = storyboard[idx];
    if (seg && opts.getMultiRoleEnabled()) {
      speakerName = seg.speakerName || '旁白';
      emotion = seg.emotion;
      try {
        const routed = await window.legado.resolveVoiceForSegment(
          opts.getBookUrl(),
          seg,
          engine,
          voiceId,
        );
        engine = routed.engine;
        voiceId = routed.voiceId;
        if (routed.rate) rate = routed.rate;
      } catch {
        // keep defaults
      }
    }

    return { engine, voiceId, rate, httpTtsId, scriptEngineId, styleId, emotion, speakerName };
  }

  function prefetchKey(token: number, idx: number, p: ResolvedParams): string {
    return `${token}:${idx}:${p.engine}:${p.scriptEngineId || p.httpTtsId || ''}:${p.voiceId}:${p.styleId || ''}:${p.rate.toFixed(2)}`;
  }

  function requestSynthesis(
    idx: number,
    text: string,
    params: ResolvedParams,
    token: number,
  ): Promise<SynthesizedAudio> {
    const key = prefetchKey(token, idx, params);
    const existing = prefetchCache.get(key);
    if (existing) return existing;

    const promise = window.legado
      .synthesizeTts({
        bookUrl: opts.getBookUrl(),
        text,
        engine: params.engine,
        voiceId: params.voiceId,
        rate: params.rate,
        volume: opts.getVolume(),
        httpTtsId: params.httpTtsId,
        scriptEngineId: params.scriptEngineId,
        styleId: params.styleId,
        emotion: params.emotion,
      })
      .catch((err) => {
        // Never keep a rejected promise cached so retries work cleanly
        prefetchCache.delete(key);
        throw err;
      });

    // Keep prefetch map small
    if (prefetchCache.size > 12) {
      const firstKey = prefetchCache.keys().next().value;
      if (firstKey) prefetchCache.delete(firstKey);
    }
    prefetchCache.set(key, promise);
    return promise;
  }

  function schedulePrefetch(fromIdx: number, token: number) {
    const paragraphs = opts.getParagraphs();
    const lookahead = 2;
    let queued = 0;
    for (let i = fromIdx + 1; i < paragraphs.length && queued < lookahead; i++) {
      const nextText = (paragraphs[i] || '').trim();
      if (!nextText) continue;
      queued++;
      const targetIdx = i;
      void resolveParagraphParams(targetIdx).then((p) => {
        if (token !== sessionToken || !playing.value) return;
        if (p.engine === 'system' || p.engine === 'source_audio') return;
        requestSynthesis(targetIdx, nextText, p, token).catch(() => undefined);
      });
    }
  }

  async function start(startParagraphIndex = 0) {
    const paragraphs = opts.getParagraphs();
    if (!paragraphs.length) return;
    sessionToken++;
    const token = sessionToken;
    clearPrefetch();
    stopAudio();
    playing.value = true;
    paused.value = false;
    loading.value = true;
    window.legado.setKeepScreenOn(true);

    if (opts.getMultiRoleEnabled()) {
      try {
        storyboard = await window.legado.analyzeStoryboard(paragraphs);
      } catch {
        storyboard = [];
      }
    } else {
      storyboard = [];
    }

    if (token !== sessionToken) return;
    await playFrom(Math.max(0, startParagraphIndex), token);
  }

  async function playFrom(idx: number, token: number) {
    const paragraphs = opts.getParagraphs();
    if (token !== sessionToken || !playing.value) return;

    if (idx >= paragraphs.length) {
      if (opts.getAutoNextChapter()) {
        const moved = await opts.onChapterFinished();
        if (moved && token === sessionToken) {
          setTimeout(() => start(0), 450);
          return;
        }
      }
      stop();
      return;
    }

    const text = (paragraphs[idx] || '').trim();
    if (!text) {
      await playFrom(idx + 1, token);
      return;
    }

    currentIndex.value = idx;
    opts.onParagraphActive(idx);

    const params = await resolveParagraphParams(idx);
    currentSpeaker.value = params.speakerName;
    if (token !== sessionToken) return;

    try {
      loading.value = true;
      if (params.engine === 'system') {
        loading.value = false;
        lastUsedEngine.value = 'system';
        await speakWithWebSpeech(text, params.rate, opts.getVolume(), token);
      } else {
        const key = prefetchKey(token, idx, params);
        const res = await requestSynthesis(idx, text, params, token);
        prefetchCache.delete(key);
        if (token !== sessionToken) return;
        loading.value = false;
        lastUsedEngine.value = res.usedEngine;
        // Kick off lookahead synthesis for next 2 paragraphs while current plays
        schedulePrefetch(idx, token);
        await playBase64Audio(res.audioBase64, res.mimeType, opts.getVolume(), token);
      }
      if (token === sessionToken && playing.value) {
        await playFrom(idx + 1, token);
      }
    } catch (e) {
      loading.value = false;
      if (token !== sessionToken) return;
      const errMsg = (e as Error).message || '未知错误';
      const allowFallback = Boolean(opts.getFallbackToSystem?.());
      if (allowFallback) {
        if (fallbackWarnedToken !== token) {
          fallbackWarnedToken = token;
          opts.onWarn?.(`当前引擎合成失败（${errMsg}），已按设置临时降级系统语音`);
        }
        try {
          lastUsedEngine.value = 'system';
          await speakWithWebSpeech(text, params.rate, opts.getVolume(), token);
          if (token === sessionToken && playing.value) {
            await playFrom(idx + 1, token);
          }
          return;
        } catch {
          // fall through to explicit error stop
        }
      }
      opts.onError(`朗读合成失败: ${errMsg}`);
      stop();
    }
  }

  function playBase64Audio(base64: string, mime: string, volume: number, token: number) {
    return new Promise<void>((resolve, reject) => {
      stopAudio();
      const el = new Audio(`data:${mime || 'audio/mpeg'};base64,${base64}`);
      el.volume = Math.max(0, Math.min(1, volume));
      audioEl = el;
      el.onended = () => resolve();
      el.onerror = () => reject(new Error('音频解码播放失败'));
      el.play().catch((err) => {
        if (token === sessionToken) reject(err);
      });
    });
  }

  function speakWithWebSpeech(text: string, rate: number, volume: number, token: number) {
    return new Promise<void>((resolve, reject) => {
      if (!('speechSynthesis' in window)) {
        reject(new Error('当前环境不支持系统语音'));
        return;
      }
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = 'zh-CN';
      const wantedName = opts.getSystemVoiceName?.();
      const sysVoices = window.speechSynthesis.getVoices();
      if (wantedName) {
        const found = sysVoices.find((v) => v.name === wantedName || v.voiceURI === wantedName);
        if (found) utt.voice = found;
      } else {
        const zh = sysVoices.find((v) => v.lang.toLowerCase().startsWith('zh'));
        if (zh) utt.voice = zh;
      }
      utt.rate = Math.max(0.5, Math.min(5.0, rate));
      utt.volume = Math.max(0, Math.min(1, volume));
      utt.onend = () => resolve();
      utt.onerror = () => {
        if (token === sessionToken) resolve();
      };
      window.speechSynthesis.speak(utt);
    });
  }

  function togglePause() {
    if (!playing.value) return;
    if (paused.value) {
      paused.value = false;
      audioEl?.play().catch(() => undefined);
      if ('speechSynthesis' in window) window.speechSynthesis.resume();
    } else {
      paused.value = true;
      audioEl?.pause();
      if ('speechSynthesis' in window) window.speechSynthesis.pause();
    }
  }

  function restartCurrent() {
    if (!playing.value) return;
    const idx = Math.max(0, currentIndex.value);
    void start(idx);
  }

  function jumpParagraph(delta: number) {
    if (!playing.value) return;
    const next = Math.max(0, currentIndex.value + delta);
    void start(next);
  }

  function jumpTo(index: number) {
    const paragraphs = opts.getParagraphs();
    if (!paragraphs.length) return;
    const clamped = Math.max(0, Math.min(paragraphs.length - 1, index));
    void start(clamped);
  }

  onBeforeUnmount(() => {
    stop();
  });

  return {
    playing,
    paused,
    loading,
    currentIndex,
    currentSpeaker,
    remainingTimerSec,
    lastUsedEngine,
    start,
    stop,
    togglePause,
    restartCurrent,
    jumpParagraph,
    jumpTo,
    setSleepTimer,
  };
}
