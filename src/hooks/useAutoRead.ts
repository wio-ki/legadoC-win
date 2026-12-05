import { onBeforeUnmount, ref, type Ref } from 'vue';

export interface AutoReadOptions {
  scrollEl: Ref<HTMLElement | null>;
  /** 1..120 秒/页（与 legadoC ReadBookConfig.autoReadSpeed 完全一致） */
  getSpeedSeconds: () => number;
  /** 'scroll' = 连续滚动, 'timed' = 定时翻页（与 legadoC AUTO_READ_MODE_SCROLL / TIMED 一致） */
  getMode: () => 'scroll' | 'timed';
  /** 当前阅读器是否为上下滚动模式 */
  isScrollPageMode: () => boolean;
  getPauseOnWheel: () => boolean;
  getResumeDelayMs: () => number;
  /** 翻页模式下触发下一页（若已末页则自动切下一章，返回是否成功推进） */
  onNextPage: () => Promise<boolean>;
  /** 滚动模式下触底切下一章 */
  onChapterEnd: () => Promise<boolean>;
}

export function useAutoRead(opts: AutoReadOptions) {
  const active = ref(false);
  const paused = ref(false);
  /** 连续滚动(非滚屏翻页)时的 0..100 进度线百分比（对应 AutoPager.progress） */
  const coverProgress = ref(0);
  /** 定时翻页时的 0..100 倒计时进度 */
  const timedProgress = ref(0);

  let rafId: number | null = null;
  let lastTs = 0;
  let wheelResumeTimer: ReturnType<typeof setTimeout> | null = null;
  let advancing = false;

  function step(ts: number) {
    if (!active.value) return;
    if (!lastTs) lastTs = ts;
    const dtSec = Math.min(0.15, (ts - lastTs) / 1000);
    lastTs = ts;

    const el = opts.scrollEl.value;
    if (el && !paused.value && !advancing) {
      const speedSec = Math.max(1, Math.min(120, Number(opts.getSpeedSeconds()) || 10));
      const mode = opts.getMode();
      const scrollPageMode = opts.isScrollPageMode();

      if (mode === 'timed') {
        // 定时翻页：每 speedSec 秒翻一页
        coverProgress.value = 0;
        timedProgress.value += (dtSec / speedSec) * 100;
        if (timedProgress.value >= 100) {
          timedProgress.value = 0;
          if (scrollPageMode) {
            const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
            if (atBottom) {
              void triggerAdvance(() => opts.onChapterEnd());
            } else {
              el.scrollBy({ top: Math.round(el.clientHeight * 0.9), behavior: 'smooth' });
            }
          } else {
            void triggerAdvance(() => opts.onNextPage());
          }
        }
      } else {
        // 连续滚动（原版 AutoPager 逻辑）：
        // - 若当前翻页方式是「滚动」：按 viewportHeight / speedSec 的速度平滑滚动
        // - 若当前是分页方式（覆盖/微读/滑动/仿真/无动画）：1px 强调色进度线从上到下在 speedSec 秒内扫完后自动翻页
        timedProgress.value = 0;
        if (scrollPageMode) {
          coverProgress.value = 0;
          const viewportH = Math.max(300, el.clientHeight);
          const pxPerSec = viewportH / speedSec;
          el.scrollTop += pxPerSec * dtSec;
          const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 6;
          if (atBottom) {
            void triggerAdvance(() => opts.onChapterEnd());
          }
        } else {
          coverProgress.value += (dtSec / speedSec) * 100;
          if (coverProgress.value >= 100) {
            coverProgress.value = 0;
            void triggerAdvance(() => opts.onNextPage());
          }
        }
      }
    }

    rafId = requestAnimationFrame(step);
  }

  async function triggerAdvance(fn: () => Promise<boolean>) {
    if (advancing) return;
    advancing = true;
    try {
      const moved = await fn();
      if (!moved) stop();
    } finally {
      setTimeout(() => {
        advancing = false;
        lastTs = 0;
      }, 360);
    }
  }

  function start() {
    active.value = true;
    paused.value = false;
    coverProgress.value = 0;
    timedProgress.value = 0;
    lastTs = 0;
    window.legado.setKeepScreenOn(true);
    if (rafId === null) rafId = requestAnimationFrame(step);
  }

  function stop() {
    active.value = false;
    paused.value = false;
    coverProgress.value = 0;
    timedProgress.value = 0;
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

  function pause() {
    if (!active.value) return;
    paused.value = true;
    lastTs = 0;
  }

  function resume() {
    if (!active.value) return;
    paused.value = false;
    lastTs = 0;
  }

  function toggle() {
    if (active.value) stop();
    else start();
  }

  function togglePause() {
    if (!active.value) return;
    if (paused.value) resume();
    else pause();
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
    timedProgress,
    start,
    stop,
    pause,
    resume,
    toggle,
    togglePause,
    notifyUserScroll,
  };
}
