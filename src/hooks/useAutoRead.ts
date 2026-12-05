import { onBeforeUnmount, ref, type Ref } from 'vue';

export interface AutoReadOptions {
  scrollEl: Ref<HTMLElement | null>;
  getSpeed: () => number; // 1 - 100
  getMode: () => 'scroll' | 'cover';
  getPauseOnWheel: () => boolean;
  getResumeDelayMs: () => number;
  onChapterEnd: () => Promise<boolean>;
}

export function useAutoRead(opts: AutoReadOptions) {
  const active = ref(false);
  const paused = ref(false);
  const coverProgress = ref(0); // 0 - 100 for cover page-turn line

  let rafId: number | null = null;
  let lastTs = 0;
  let wheelResumeTimer: ReturnType<typeof setTimeout> | null = null;
  let advancingChapter = false;

  function step(ts: number) {
    if (!active.value) return;
    if (!lastTs) lastTs = ts;
    const dtSec = Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;

    const el = opts.scrollEl.value;
    if (el && !paused.value && !advancingChapter) {
      const speed = Math.max(1, Math.min(100, opts.getSpeed()));
      if (opts.getMode() === 'cover') {
        // Cover scan line: sweeps from 0 to 100%, then advances viewport
        const pctPerSec = 4 + speed * 0.28;
        coverProgress.value += pctPerSec * dtSec;
        if (coverProgress.value >= 100) {
          coverProgress.value = 0;
          const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 12;
          if (atBottom) {
            triggerNextChapter();
          } else {
            el.scrollBy({ top: Math.round(el.clientHeight * 0.88), behavior: 'instant' as ScrollBehavior });
          }
        }
      } else {
        // Smooth scroll: px per second
        const pxPerSec = 14 + speed * 2.4;
        el.scrollTop += pxPerSec * dtSec;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 6;
        if (atBottom) {
          triggerNextChapter();
        }
      }
    }

    rafId = requestAnimationFrame(step);
  }

  async function triggerNextChapter() {
    if (advancingChapter) return;
    advancingChapter = true;
    try {
      const moved = await opts.onChapterEnd();
      if (!moved) stop();
    } finally {
      setTimeout(() => {
        advancingChapter = false;
      }, 600);
    }
  }

  function start() {
    active.value = true;
    paused.value = false;
    coverProgress.value = 0;
    lastTs = 0;
    window.legado.setKeepScreenOn(true);
    if (rafId === null) rafId = requestAnimationFrame(step);
  }

  function stop() {
    active.value = false;
    paused.value = false;
    coverProgress.value = 0;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (wheelResumeTimer) {
      clearTimeout(wheelResumeTimer);
      wheelResumeTimer = null;
    }
    window.legado.setKeepScreenOn(false);
  }

  function toggle() {
    if (active.value) stop();
    else start();
  }

  function togglePause() {
    if (!active.value) return;
    paused.value = !paused.value;
    lastTs = 0;
  }

  function notifyUserScroll() {
    if (!active.value || !opts.getPauseOnWheel()) return;
    paused.value = true;
    if (wheelResumeTimer) clearTimeout(wheelResumeTimer);
    wheelResumeTimer = setTimeout(() => {
      if (active.value) {
        paused.value = false;
        lastTs = 0;
      }
    }, opts.getResumeDelayMs());
  }

  onBeforeUnmount(() => {
    stop();
  });

  return {
    active,
    paused,
    coverProgress,
    start,
    stop,
    toggle,
    togglePause,
    notifyUserScroll,
  };
}
