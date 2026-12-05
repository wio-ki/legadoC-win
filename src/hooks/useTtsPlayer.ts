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
  getMultiRoleEnabled: () => boolean;
  getAutoNextChapter: () => boolean;
  onParagraphActive: (index: number) => void;
  onChapterFinished: () => Promise<boolean>;
  onError: (msg: string) => void;
}

export function useTtsPlayer(opts: TtsPlayerOptions) {
  const playing = ref(false);
  const paused = ref(false);
  const loading = ref(false);
  const currentIndex = ref(-1);
  const currentSpeaker = ref('');
  const remainingTimerSec = ref(0);

  let audioEl: HTMLAudioElement | null = null;
  let storyboard: StoryboardSegment[] = [];
  let sessionToken = 0;
  let sleepInterval: ReturnType<typeof setInterval> | null = null;

  function stopAudio() {
    if (audioEl) {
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

  async function start(startParagraphIndex = 0) {
    const paragraphs = opts.getParagraphs();
    if (!paragraphs.length) return;
    sessionToken++;
    const token = sessionToken;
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

    let engine = opts.getEngine();
    let voiceId = opts.getVoiceId();
    let rate = opts.getRate();

    const seg = storyboard[idx];
    if (seg && opts.getMultiRoleEnabled()) {
      currentSpeaker.value = seg.speakerName || '旁白';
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
    } else {
      currentSpeaker.value = '';
    }

    if (token !== sessionToken) return;

    try {
      loading.value = true;
      if (engine === 'system') {
        loading.value = false;
        await speakWithWebSpeech(text, rate, opts.getVolume(), token);
      } else {
        const res = await window.legado.synthesizeTts({
          bookUrl: opts.getBookUrl(),
          text,
          engine,
          voiceId,
          rate,
          httpTtsId: opts.getHttpTtsId(),
        });
        if (token !== sessionToken) return;
        loading.value = false;
        await playBase64Audio(res.audioBase64, res.mimeType, opts.getVolume(), token);
      }
      if (token === sessionToken && playing.value) {
        await playFrom(idx + 1, token);
      }
    } catch (e) {
      loading.value = false;
      if (token !== sessionToken) return;
      try {
        await speakWithWebSpeech(text, rate, opts.getVolume(), token);
        if (token === sessionToken && playing.value) {
          await playFrom(idx + 1, token);
        }
      } catch {
        opts.onError(`听书合成失败: ${(e as Error).message}`);
        stop();
      }
    }
  }

  function playBase64Audio(base64: string, mime: string, volume: number, token: number) {
    return new Promise<void>((resolve, reject) => {
      stopAudio();
      const el = new Audio(`data:${mime};base64,${base64}`);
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
    start,
    stop,
    togglePause,
    jumpParagraph,
    jumpTo,
    setSleepTimer,
  };
}
