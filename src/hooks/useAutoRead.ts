import { onBeforeUnmount, ref, type Ref } from 'vue';

export interface AutoReadOptions {
  scrollEl: Ref<HTMLElement | null>;
  /** 1..120 秒/页（与 legadoC ReadBookConfig.autoReadSpeed 完全一致） */
  getSpeedSeconds: () => number;
  /** 'scroll' = 连续滚动, 'timed' = 定时翻页（与 legadoC AUTO_READ_MODE_SCROLL / TIMED 一致） */
  getMode: () => 'scroll' | 'timed';
  /** 当前阅读器是否为「滚动」翻页动画（对应 ReadView.isScroll） */
  isScrollPageMode: () => boolean;
  /**
   * 当前页实际有文字/图片的内容底部占视口高度的比例（0.18..1.0）。
   * 解决末页只有 1~3 行文字却必须空等整页时间的痛点！
   */
  getPageContentRatio?: () => number;
  getPauseOnWheel: () => boolean;
  getResumeDelayMs: () => number;
  /**
   * 翻页模式下触发下一页（若已末页则自动切下一章，返回是否成功推进）
   * @param instant true 表示卷帘扫屏完内容后的无缝瞬切（对应 AutoPager fillPage(NEXT)），false 表示定时翻页带翻页动画
   */
  onNextPage: (instant: boolean) => Promise<boolean>;
  /** 滚动模式下触底切下一章 */
  onChapterEnd: () => Promise<boolean>;
}

export function useAutoRead(opts: AutoReadOptions) {
  const active = ref(false);
  const paused = ref(false);
  /** 连续滚动(左右分页模式)时的 0..100 卷帘覆绘进度百分比 */
  const coverProgress = ref(0);
  /** 定时翻页时的 0..100 倒计时进度 */
  const timedProgress = ref(0);

  let rafId: number | null = null;
  let lastTs = 0;
  let wheelResumeTimer: ReturnType<typeof setTimeout> | null = null;
  let advancing = false;
  let shortChapterDwellSec = 0;

  function clampedContentRatio(): number {
    const raw = opts.getPageContentRatio?.();
    if (raw === undefined || !Number.isFinite(raw)) return 1;
    return Math.max(0.18, Math.min(1, raw));
  }

  function step(ts: number) {
    if (!active.value) return;
    if (!lastTs) lastTs = ts;
    const dtSec = Math.min(0.12, (ts - lastTs) / 1000);
    lastTs = ts;

    const el = opts.scrollEl.value;
    if (el && !paused.value && !advancing) {
      const speedSec = Math.max(1, Math.min(120, Number(opts.getSpeedSeconds()) || 10));
      const mode = opts.getMode();
      const scrollPageMode = opts.isScrollPageMode();

      if (mode === 'timed') {
        // 定时翻页：稀疏页按内容比例缩短等待（最少 1.5s），满页保持完整 speedSec
        coverProgress.value = 0;
        const effectiveSec = scrollPageMode
          ? speedSec
          : Math.max(1.5, speedSec * Math.max(0.22, clampedContentRatio()));
        timedProgress.value += (dtSec / effectiveSec) * 100;
        if (timedProgress.value >= 100) {
          timedProgress.value = 0;
          if (scrollPageMode) {
            const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 10;
            if (atBottom) {
              void triggerAdvance(() => opts.onChapterEnd(), false);
            } else {
              el.scrollBy({ top: Math.round(el.clientHeight * 0.9), behavior: 'smooth' });
            }
          } else {
            void triggerAdvance(() => opts.onNextPage(false), false);
          }
        }
      } else {
        // 连续滚动（1:1 复刻 AutoPager.computeOffset + onDraw）
        timedProgress.value = 0;
        if (scrollPageMode) {
          coverProgress.value = 0;
          const viewportH = Math.max(300, el.clientHeight);
          const isShortChapter = el.scrollHeight <= el.clientHeight + 8;
          if (isShortChapter) {
            // 短章不足一屏：按内容占比停留阅读时间，避免 16ms 直接跳过整章
            const dwellTarget = Math.max(2, speedSec * clampedContentRatio());
            shortChapterDwellSec += dtSec;
            if (shortChapterDwellSec >= dwellTarget) {
              shortChapterDwellSec = 0;
              void triggerAdvance(() => opts.onChapterEnd(), false);
            }
          } else {
            shortChapterDwellSec = 0;
            const pxPerSec = viewportH / speedSec;
            el.scrollTop += pxPerSec * dtSec;
            const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 6;
            if (atBottom) {
              void triggerAdvance(() => opts.onChapterEnd(), false);
            }
          }
        } else {
          // 左右分页卷帘（1:1 复刻 Android AutoPager.computeOffset + onDraw）：
          // 必须完整扫屏 0% -> 100% 再无缝切换下一页/下一章；
          // 若按当前稀疏页内容高度提前截断，会导致下一章首页未卷帘部分瞬间弹出，且立刻从顶部覆绘吞掉刚出现的标题与首段。
          coverProgress.value = Math.min(100, coverProgress.value + (dtSec / speedSec) * 100);
          if (coverProgress.value >= 100 - 0.05) {
            void triggerAdvance(() => opts.onNextPage(true), true);
          }
        }
      }
    }

    rafId = requestAnimationFrame(step);
  }

  async function triggerAdvance(fn: () => Promise<boolean>, resetCoverAfter: boolean) {
    if (advancing) return;
    advancing = true;
    try {
      const moved = await fn();
      if (!moved) {
        stop();
        return;
      }
      if (resetCoverAfter) {
        coverProgress.value = 0;
      }
      shortChapterDwellSec = 0;
    } finally {
      lastTs = 0;
      if (resetCoverAfter) {
        requestAnimationFrame(() => {
          advancing = false;
          lastTs = 0;
        });
      } else {
        setTimeout(() => {
          advancing = false;
          lastTs = 0;
        }, 320);
      }
    }
  }

  function resetProgress() {
    coverProgress.value = 0;
    timedProgress.value = 0;
    shortChapterDwellSec = 0;
    lastTs = 0;
  }

  function start() {
    active.value = true;
    paused.value = false;
    resetProgress();
    window.legado.setKeepScreenOn(true);
    if (rafId === null) rafId = requestAnimationFrame(step);
  }

  function stop() {
    active.value = false;
    paused.value = false;
    resetProgress();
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
    resetProgress,
    notifyUserScroll,
  };
}
