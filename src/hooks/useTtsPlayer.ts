import { onBeforeUnmount, ref } from 'vue';
import type { StoryboardSegment, TtsEngineKind } from '../../shared/types';
import { cleanIpcErrorMessage, isSpeakableText, sanitizeTtsText } from '../../shared/ttsText';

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
  let resumeWaiters: Array<() => void> = [];
  let systemSpeechPaused = false;
  let dirtyWhilePaused = false;
  const prefetchCache = new Map<string, Promise<SynthesizedAudio>>();

  function flushResumeWaiters() {
    const waiters = resumeWaiters;
    resumeWaiters = [];
    for (const w of waiters) w();
  }

  /**
   * 关键修复：无论用户在「合成中」「播放中」「静音停顿中」还是「段间切换中」点击暂停，
   * 都会在此处可靠挂起，绝不会在暂停态偷偷继续发声！
   */
  async function waitWhilePaused(token: number): Promise<boolean> {
    while (paused.value && playing.value && token === sessionToken) {
      await new Promise<void>((resolve) => {
        resumeWaiters.push(resolve);
      });
    }
    return playing.value && token === sessionToken;
  }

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
    systemSpeechPaused = false;
    dirtyWhilePaused = false;
    currentIndex.value = -1;
    currentSpeaker.value = '';
    flushResumeWaiters();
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
    let httpTtsId = opts.getHttpTtsId();
    let scriptEngineId = opts.getScriptEngineId?.();
    let styleId = opts.getStyleId?.();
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
          scriptEngineId,
        );
        engine = routed.engine;
        voiceId = routed.voiceId;
        if (routed.scriptEngineId !== undefined) scriptEngineId = routed.scriptEngineId;
        if (routed.httpTtsId !== undefined) httpTtsId = routed.httpTtsId;
        if (routed.styleId !== undefined) styleId = routed.styleId;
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
        prefetchCache.delete(key);
        throw err;
      });

    if (prefetchCache.size > 6) {
      const firstKey = prefetchCache.keys().next().value;
      if (firstKey) prefetchCache.delete(firstKey);
    }
    prefetchCache.set(key, promise);
    return promise;
  }

  /**
   * 仅预取下 1 个可朗读段落（跳过省略号/纯标点），配合主进程持久单连接串行队列避免 429 限流
   */
  function schedulePrefetch(fromIdx: number, token: number) {
    if (paused.value) return;
    const paragraphs = opts.getParagraphs();
    for (let i = fromIdx + 1; i < paragraphs.length; i++) {
      const nextText = sanitizeTtsText(paragraphs[i] || '');
      if (!isSpeakableText(nextText)) continue;
      const targetIdx = i;
      void resolveParagraphParams(targetIdx).then((p) => {
        if (token !== sessionToken || !playing.value || paused.value) return;
        if (p.engine === 'system' || p.engine === 'source_audio') return;
        requestSynthesis(targetIdx, nextText, p, token).catch(() => undefined);
      });
      break;
    }
  }

  async function waitSilentPause(ms: number, token: number) {
    let remaining = ms;
    while (remaining > 0) {
      if (!(await waitWhilePaused(token))) return;
      const slice = Math.min(80, remaining);
      await new Promise((r) => setTimeout(r, slice));
      if (!paused.value) remaining -= slice;
    }
  }

  async function start(startParagraphIndex = 0) {
    const paragraphs = opts.getParagraphs();
    if (!paragraphs.length) return;
    sessionToken++;
    const token = sessionToken;
    systemSpeechPaused = false;
    dirtyWhilePaused = false;
    flushResumeWaiters();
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
    if (!(await waitWhilePaused(token))) return;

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

    const rawText = paragraphs[idx] || '';
    const text = sanitizeTtsText(rawText);

    // 对齐 App 端 AppPattern.notReadAloudRegex：省略号/纯标点/分割线等不可发音段落自然短停跳过
    if (!isSpeakableText(text)) {
      loading.value = false;
      currentIndex.value = idx;
      opts.onParagraphActive(idx);
      if (text.length > 0) {
        schedulePrefetch(idx, token);
        await waitSilentPause(220, token);
      }
      if (token === sessionToken && playing.value) {
        await playFrom(idx + 1, token);
      }
      return;
    }

    currentIndex.value = idx;
    opts.onParagraphActive(idx);

    const params = await resolveParagraphParams(idx);
    currentSpeaker.value = params.speakerName;
    if (token !== sessionToken || !playing.value) return;
    if (!(await waitWhilePaused(token))) return;

    try {
      loading.value = true;
      if (params.engine === 'system') {
        loading.value = false;
        lastUsedEngine.value = 'system';
        await speakWithWebSpeech(text, params.rate, opts.getVolume(), token, params.voiceId);
        // 若在系统语音中被暂停，恢复后重播当前段（规避 Windows Chromium speechSynthesis.pause 失效）
        if (systemSpeechPaused && token === sessionToken && playing.value) {
          if (!(await waitWhilePaused(token))) return;
          systemSpeechPaused = false;
          await playFrom(idx, token);
          return;
        }
      } else {
        const key = prefetchKey(token, idx, params);
        const res = await requestSynthesis(idx, text, params, token);
        prefetchCache.delete(key);
        if (token !== sessionToken || !playing.value) return;
        loading.value = false;
        // 关键：若用户在等待合成期间点了暂停，绝不开始播放，直到用户点恢复！
        if (!(await waitWhilePaused(token))) return;
        lastUsedEngine.value = res.usedEngine;
        schedulePrefetch(idx, token);
        await playBase64Audio(res.audioBase64, res.mimeType, opts.getVolume(), token);
      }
      if (!(await waitWhilePaused(token))) return;
      if (token === sessionToken && playing.value) {
        await playFrom(idx + 1, token);
      }
    } catch (e) {
      loading.value = false;
      if (token !== sessionToken) return;
      if ((e as Error)?.name === 'AbortError') return;
      const errMsg = cleanIpcErrorMessage(e);
      const allowFallback = Boolean(opts.getFallbackToSystem?.());
      if (allowFallback) {
        if (fallbackWarnedToken !== token) {
          fallbackWarnedToken = token;
          opts.onWarn?.(`当前引擎合成失败（${errMsg}），已按设置临时降级系统语音`);
        }
        try {
          if (!(await waitWhilePaused(token))) return;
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
      opts.onError(`朗读合成失败：${errMsg}`);
      stop();
    }
  }

  function playBase64Audio(base64: string, mime: string, volume: number, token: number) {
    return new Promise<void>((resolve, reject) => {
      stopAudio();
      if (token !== sessionToken || !playing.value) {
        resolve();
        return;
      }
      const el = new Audio(`data:${mime || 'audio/mpeg'};base64,${base64}`);
      el.volume = Math.max(0, Math.min(1, volume));
      audioEl = el;
      el.onended = () => {
        if (audioEl === el) audioEl = null;
        resolve();
      };
      el.onerror = () => {
        if (audioEl === el) audioEl = null;
        if (token !== sessionToken) resolve();
        else reject(new Error('音频解码播放失败'));
      };
      if (paused.value) {
        // 如果在创建瞬间已暂停，不自动 play，等 togglePause 恢复后再 play
        return;
      }
      el.play().catch((err) => {
        if (token !== sessionToken) {
          resolve();
          return;
        }
        if (err?.name === 'AbortError') {
          // 若是暂停打断了尚未完成的 play()，保持挂起等待 togglePause 恢复播放，避免跳段或双声轨重叠
          if (paused.value && audioEl === el) return;
          resolve();
          return;
        }
        reject(err);
      });
    });
  }

  function speakWithWebSpeech(
    text: string,
    rate: number,
    volume: number,
    token: number,
    overrideVoiceName?: string,
  ) {
    return new Promise<void>((resolve, reject) => {
      if (!('speechSynthesis' in window)) {
        reject(new Error('当前环境不支持系统语音'));
        return;
      }
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = 'zh-CN';
      const wantedName = overrideVoiceName || opts.getSystemVoiceName?.();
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
      if (dirtyWhilePaused) {
        dirtyWhilePaused = false;
        restartCurrent();
        return;
      }
      paused.value = false;
      flushResumeWaiters();
      if (audioEl && audioEl.paused) {
        audioEl.play().catch(() => undefined);
      }
    } else {
      paused.value = true;
      loading.value = false;
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
      if ('speechSynthesis' in window && window.speechSynthesis.speaking) {
        systemSpeechPaused = true;
        window.speechSynthesis.cancel();
      }
    }
  }

  function applyConfigChange() {
    if (!playing.value) return;
    clearPrefetch();
    if (paused.value) {
      dirtyWhilePaused = true;
      return;
    }
    restartCurrent();
  }

  function restartCurrent() {
    if (!playing.value) return;
    const idx = Math.max(0, currentIndex.value);
    void start(idx);
  }

  function jumpParagraph(delta: number) {
    if (!playing.value) return;
    const paragraphs = opts.getParagraphs();
    const step = delta >= 0 ? 1 : -1;
    let next = Math.max(0, Math.min(paragraphs.length - 1, currentIndex.value + delta));
    while (next > 0 && next < paragraphs.length - 1 && !isSpeakableText(paragraphs[next] || '')) {
      next += step;
    }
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
    applyConfigChange,
    restartCurrent,
    jumpParagraph,
    jumpTo,
    setSleepTimer,
  };
}
