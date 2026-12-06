<template>
  <div
    ref="playerRootRef"
    class="vp-root"
    :class="{ 'controls-hidden': !controlsVisible && playing }"
    @mousemove="onUserActivity"
    @mouseleave="scheduleHideControls"
  >
    <!-- 顶部浮层导航栏（返回 / 剧名与集数 / 刷新视频链接 / 画面比例 / 选集 / 详情） -->
    <header class="vp-topbar" :class="{ visible: controlsVisible || !playing || episodeDrawerOpen }">
      <div class="vp-tb-left">
        <button class="vp-icon-btn" title="返回 (Esc)" @click.stop="$emit('exit')">
          <ArrowLeft :size="20" />
        </button>
        <div class="vp-title-block">
          <div class="vp-book-name">{{ book?.name || '视频播放' }}</div>
          <div class="vp-ep-name">
            {{ currentChapter?.title || `第 ${chapterIndex + 1} 集` }}
            <span class="vp-ep-idx">({{ chapterIndex + 1 }} / {{ Math.max(1, chapters.length) }})</span>
          </div>
        </div>
      </div>

      <div class="vp-tb-right">
        <button
          class="vp-pill-btn"
          :disabled="loading"
          title="重新获取当前集视频链接（链接过期时自动刷新）"
          @click.stop="$emit('refresh-chapter')"
        >
          <RefreshCw :size="15" :class="{ spin: loading }" />
          <span>刷新</span>
        </button>
        <button class="vp-pill-btn" title="切换画面填充模式" @click.stop="toggleFitMode">
          <span>{{ fitMode === 'contain' ? '完整画面' : '铺满画面' }}</span>
        </button>
        <button class="vp-pill-btn" title="查看书籍详情" @click.stop="$emit('open-book-info')">
          <Info :size="15" />
          <span>详情</span>
        </button>
        <button
          class="vp-pill-btn"
          :class="{ active: episodeDrawerOpen }"
          title="打开选集列表"
          @click.stop="episodeDrawerOpen = !episodeDrawerOpen"
        >
          <ListVideo :size="16" />
          <span>选集</span>
        </button>
      </div>
    </header>

    <!-- 视频主画面（双槽位无缝预缓切换：主槽位播放当前集，副槽位静默预缓冲下一集，连播零卡顿且绝不预缓第 N+2 集） -->
    <div class="vp-stage" @click="onStageClick" @dblclick.stop="toggleFullscreen">
      <video
        ref="videoSlot0Ref"
        class="vp-video"
        :class="[
          fitMode === 'cover' ? 'fit-cover' : 'fit-contain',
          activeSlot === 0 ? 'slot-active' : 'slot-standby',
        ]"
        playsinline
        preload="auto"
        @loadedmetadata="onSlotLoadedMetadata(0)"
        @timeupdate="onSlotTimeUpdate(0)"
        @progress="onSlotProgress(0)"
        @play="onSlotPlay(0)"
        @pause="onSlotPause(0)"
        @waiting="onSlotWaiting(0)"
        @playing="onSlotPlaying(0)"
        @canplay="onSlotCanPlay(0)"
        @ended="onSlotEnded(0)"
        @error="onSlotError(0)"
      />
      <video
        ref="videoSlot1Ref"
        class="vp-video"
        :class="[
          fitMode === 'cover' ? 'fit-cover' : 'fit-contain',
          activeSlot === 1 ? 'slot-active' : 'slot-standby',
        ]"
        playsinline
        preload="auto"
        @loadedmetadata="onSlotLoadedMetadata(1)"
        @timeupdate="onSlotTimeUpdate(1)"
        @progress="onSlotProgress(1)"
        @play="onSlotPlay(1)"
        @pause="onSlotPause(1)"
        @waiting="onSlotWaiting(1)"
        @playing="onSlotPlaying(1)"
        @canplay="onSlotCanPlay(1)"
        @ended="onSlotEnded(1)"
        @error="onSlotError(1)"
      />

      <!-- 加载 / 缓冲指示 -->
      <div v-if="loading || buffering" class="vp-center-status">
        <div class="vp-spinner" />
        <div class="vp-status-text">{{ loading ? '正在解析视频地址...' : '正在缓冲视频...' }}</div>
      </div>

      <!-- 错误提示与重试 -->
      <div v-else-if="errorMsg" class="vp-center-status vp-error-box" @click.stop>
        <div class="vp-err-title">视频加载失败</div>
        <div class="vp-err-desc">{{ errorMsg }}</div>
        <div class="vp-err-actions">
          <button class="lc-btn primary sm" @click="$emit('refresh-chapter')">重新获取链接</button>
          <button v-if="videoUrl" class="lc-btn sm" @click="openInBrowser">内置浏览器播放</button>
        </div>
      </div>

      <!-- 中央暂停大图标 -->
      <button
        v-else-if="!playing && !loading"
        class="vp-center-play"
        title="播放"
        @click.stop="togglePlay"
      >
        <Play :size="36" />
      </button>

      <!-- 倍速 / 快进提示气泡 -->
      <div v-if="hudNotice" class="vp-hud-notice">{{ hudNotice }}</div>
    </div>

    <!-- 底部控制条（上一集 / 播放 / 下一集 / 进度条 / 连播 / 倍速 / 音量 / 全屏） -->
    <footer
      class="vp-bottom"
      :class="{ visible: controlsVisible || !playing || episodeDrawerOpen }"
      @click.stop
    >
      <!-- 进度条 -->
      <div class="vp-seek-row">
        <span class="vp-time">{{ formatTime(currentTime) }}</span>
        <div class="vp-seek-track" @click="seekByClick">
          <div class="vp-seek-buf" :style="{ width: `${bufferedPercent}%` }" />
          <div class="vp-seek-fill" :style="{ width: `${playedPercent}%` }" />
          <input
            type="range"
            class="vp-seek-input"
            min="0"
            :max="duration || 100"
            step="0.2"
            :value="currentTime"
            @input="onSeekInput"
          />
        </div>
        <span class="vp-time">{{ formatTime(duration) }}</span>
      </div>

      <!-- 操作按钮行 -->
      <div class="vp-ctrl-row">
        <div class="vp-ctrl-left">
          <button
            class="vp-icon-btn"
            :disabled="chapterIndex <= 0"
            title="上一集 (P)"
            @click="$emit('prev-chapter')"
          >
            <SkipBack :size="19" />
          </button>
          <button class="vp-icon-btn primary-play" title="播放 / 暂停 (Space)" @click="togglePlay">
            <Pause v-if="playing" :size="20" />
            <Play v-else :size="20" />
          </button>
          <button
            class="vp-icon-btn"
            :disabled="chapterIndex >= chapters.length - 1"
            title="下一集 (N)"
            @click="$emit('next-chapter')"
          >
            <SkipForward :size="19" />
          </button>
        </div>

        <div class="vp-ctrl-right">
          <button
            class="vp-chip-btn"
            :class="{ active: autoNext }"
            title="播完自动下一集"
            @click="autoNext = !autoNext"
          >
            连播 {{ autoNext ? '开' : '关' }}
          </button>

          <button class="vp-chip-btn" title="切换播放倍速" @click="cycleSpeed">
            {{ playbackRate }}x
          </button>

          <div class="vp-vol-wrap">
            <button class="vp-icon-btn" :title="muted ? '取消静音' : '静音'" @click="toggleMute">
              <VolumeX v-if="muted || volume === 0" :size="18" />
              <Volume2 v-else :size="18" />
            </button>
            <input
              type="range"
              class="vp-vol-slider"
              min="0"
              max="1"
              step="0.05"
              :value="muted ? 0 : volume"
              @input="onVolumeInput"
            />
          </div>

          <button class="vp-icon-btn" :title="isFullscreen ? '退出全屏 (F)' : '全屏 (F)'" @click="toggleFullscreen">
            <Minimize v-if="isFullscreen" :size="18" />
            <Maximize v-else :size="18" />
          </button>
        </div>
      </div>
    </footer>

    <!-- 右侧选集抽屉（支持大集数短剧快速跳转 + 正序/倒序） -->
    <aside v-if="episodeDrawerOpen" class="vp-drawer" @click.stop>
      <div class="vp-dr-head">
        <h3>选集 ({{ chapters.length }})</h3>
        <div class="vp-dr-ops">
          <button class="vp-chip-btn" @click="reverseEpisodes = !reverseEpisodes">
            {{ reverseEpisodes ? '倒序' : '正序' }}
          </button>
          <button class="vp-icon-btn" @click="episodeDrawerOpen = false">
            <X :size="17" />
          </button>
        </div>
      </div>
      <div class="vp-dr-grid lc-scroll">
        <button
          v-for="ch in displayedChapters"
          :key="ch.index"
          class="vp-ep-btn"
          :class="{ active: ch.index === chapterIndex, volume: ch.isVolume }"
          @click="pickEpisode(ch)"
        >
          {{ ch.title }}
        </button>
      </div>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Info,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-vue-next';
import type { Book, BookChapter } from '../../../shared/types';

const props = defineProps<{
  book: Book | null;
  chapters: BookChapter[];
  chapterIndex: number;
  videoUrl: string;
  nextVideoUrl?: string;
  loading: boolean;
  loadError?: string;
  initialPosSec?: number;
}>();

const emit = defineEmits<{
  (e: 'exit'): void;
  (e: 'open-book-info'): void;
  (e: 'refresh-chapter'): void;
  (e: 'select-chapter', index: number): void;
  (e: 'prev-chapter'): void;
  (e: 'next-chapter'): void;
  (e: 'progress', seconds: number): void;
  (e: 'ready-to-preload'): void;
}>();

const playerRootRef = ref<HTMLElement | null>(null);
const videoSlot0Ref = ref<HTMLVideoElement | null>(null);
const videoSlot1Ref = ref<HTMLVideoElement | null>(null);
const activeSlot = ref<0 | 1>(0);
const standbySlot = computed<0 | 1>(() => (activeSlot.value === 0 ? 1 : 0));
const videoRef = computed<HTMLVideoElement | null>(() =>
  activeSlot.value === 0 ? videoSlot0Ref.value : videoSlot1Ref.value,
);
const activeReadyForPreload = ref(false);
const standbyReady = ref(false);

const VIDEO_VOL_KEY = 'legadoc_video_volume';
const VIDEO_MUTED_KEY = 'legadoc_video_muted';
function readSavedVideoVolume(): number {
  try {
    const raw = localStorage.getItem(VIDEO_VOL_KEY);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
    }
  } catch {
    // ignore
  }
  // 初次打开短剧使用舒适的 35% 默认音量，避免 100% 满音量突兀刺耳
  return 0.35;
}
function readSavedVideoMuted(): boolean {
  try {
    return localStorage.getItem(VIDEO_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}
function persistVideoAudioPrefs(vol: number, isMuted: boolean) {
  try {
    localStorage.setItem(VIDEO_VOL_KEY, String(vol));
    localStorage.setItem(VIDEO_MUTED_KEY, isMuted ? '1' : '0');
  } catch {
    // ignore
  }
}

const playing = ref(false);
const buffering = ref(false);
const duration = ref(0);
const currentTime = ref(0);
const bufferedPercent = ref(0);
const volume = ref(readSavedVideoVolume());
const muted = ref(readSavedVideoMuted());
const playbackRate = ref(1);
const autoNext = ref(true);
const fitMode = ref<'contain' | 'cover'>('contain');
const isFullscreen = ref(false);
const controlsVisible = ref(true);
const episodeDrawerOpen = ref(false);
const reverseEpisodes = ref(false);
const localError = ref('');
const hudNotice = ref('');

const hlsSlots: [Hls | null, Hls | null] = [null, null];
const slotUrls: [string, string] = ['', ''];
let preloadRequestedForUrl = '';
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let lastSavedSec = 0;
let autoRefreshedForUrl = '';

function getSlotEl(slot: 0 | 1): HTMLVideoElement | null {
  return slot === 0 ? videoSlot0Ref.value : videoSlot1Ref.value;
}

const currentChapter = computed(() => props.chapters[props.chapterIndex] || null);
const errorMsg = computed(() => props.loadError || localError.value);

const playedPercent = computed(() =>
  duration.value > 0 ? Math.min(100, (currentTime.value / duration.value) * 100) : 0,
);

const displayedChapters = computed(() =>
  reverseEpisodes.value ? [...props.chapters].reverse() : props.chapters,
);

function showNotice(msg: string) {
  hudNotice.value = msg;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    hudNotice.value = '';
  }, 1400);
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function destroySlot(slot: 0 | 1) {
  if (hlsSlots[slot]) {
    hlsSlots[slot]!.destroy();
    hlsSlots[slot] = null;
  }
  slotUrls[slot] = '';
  const el = getSlotEl(slot);
  if (el) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  if (slot === standbySlot.value) {
    standbyReady.value = false;
  }
}

function markActiveReadyForPreload(url: string) {
  if (!url || url !== props.videoUrl) return;
  activeReadyForPreload.value = true;
  if (preloadRequestedForUrl !== url) {
    preloadRequestedForUrl = url;
    emit('ready-to-preload');
  }
  syncStandbyPreload();
}

function loadUrlIntoSlot(slot: 0 | 1, url: string, asStandby: boolean) {
  destroySlot(slot);
  const el = getSlotEl(slot);
  if (!el || !url) return;

  slotUrls[slot] = url;
  const isM3u8 = /\.m3u8(\?|$|#)/i.test(url);

  if (asStandby) {
    standbyReady.value = false;
    el.muted = true;
    el.volume = 0;
    el.preload = 'auto';
  } else {
    buffering.value = true;
    // 播放前立即应用保存的音量与静音设置，杜绝首帧按 100% 音量爆音
    el.volume = volume.value;
    el.muted = muted.value;
    el.preload = 'auto';
  }

  if (isM3u8 && Hls.isSupported()) {
    const inst = new Hls(
      asStandby
        ? { enableWorker: true, maxBufferLength: 12, maxMaxBufferLength: 18 }
        : { enableWorker: true },
    );
    hlsSlots[slot] = inst;
    inst.loadSource(url);
    inst.attachMedia(el);
    inst.on(Hls.Events.MANIFEST_PARSED, () => {
      if (asStandby) {
        standbyReady.value = true;
        return;
      }
      el.volume = volume.value;
      el.muted = muted.value;
      el.playbackRate = playbackRate.value;
      el.play().catch(() => undefined);
    });
    inst.on(Hls.Events.ERROR, (_ev, data) => {
      if (data.fatal) {
        if (asStandby) destroySlot(slot);
        else onVideoError();
      }
    });
  } else {
    el.src = url;
    el.load();
    if (!asStandby) {
      el.volume = volume.value;
      el.muted = muted.value;
      el.playbackRate = playbackRate.value;
      el.play().catch(() => undefined);
    }
  }
}

function syncStandbyPreload() {
  const sb = standbySlot.value;
  const nextUrl = (props.nextVideoUrl || '').trim();
  if (!nextUrl || nextUrl === props.videoUrl) {
    if (slotUrls[sb]) destroySlot(sb);
    return;
  }
  if (slotUrls[sb] === nextUrl) return;
  loadUrlIntoSlot(sb, nextUrl, true);
}

function attachSource(url: string) {
  localError.value = '';
  currentTime.value = 0;
  duration.value = 0;
  bufferedPercent.value = 0;
  activeReadyForPreload.value = false;

  if (!url) {
    destroySlot(0);
    destroySlot(1);
    return;
  }

  // 检查副槽位是否已静默预缓冲好当前这一集 —— 命中则 0ms 原地无缝切槽！
  const sb = standbySlot.value;
  const sbEl = getSlotEl(sb);
  if (slotUrls[sb] === url && sbEl && !sbEl.error) {
    const oldSlot = activeSlot.value;
    destroySlot(oldSlot);
    activeSlot.value = sb;
    standbyReady.value = false;

    sbEl.volume = volume.value;
    sbEl.muted = muted.value;
    sbEl.playbackRate = playbackRate.value;
    if (props.initialPosSec && props.initialPosSec > 3 && Number.isFinite(sbEl.duration) && props.initialPosSec < sbEl.duration - 5) {
      sbEl.currentTime = props.initialPosSec;
    } else if (sbEl.currentTime > 0.5) {
      sbEl.currentTime = 0;
    }
    duration.value = Number.isFinite(sbEl.duration) ? sbEl.duration : 0;
    currentTime.value = sbEl.currentTime || 0;
    if (duration.value > 0 && sbEl.buffered.length > 0) {
      const end = sbEl.buffered.end(sbEl.buffered.length - 1);
      bufferedPercent.value = Math.min(100, (end / duration.value) * 100);
    }
    buffering.value = sbEl.readyState < 3;
    sbEl.play().catch(() => undefined);
    if (sbEl.readyState >= 3) {
      markActiveReadyForPreload(url);
    }
    return;
  }

  // 非连续跳集或首集加载：立刻中止旧副槽位下载，把全部带宽留给当前集
  destroySlot(sb);
  loadUrlIntoSlot(activeSlot.value, url, false);
}

// 单一组合 watcher 确保切换主视频槽位（含 0ms 副槽无缝晋升）始终先于副槽预缓更新，杜绝竞态误清
watch(
  [() => props.videoUrl, () => props.nextVideoUrl],
  ([url], prev) => {
    const prevUrl = prev?.[0];
    if (url !== prevUrl) {
      if (url) {
        attachSource(url);
      } else {
        destroySlot(0);
        destroySlot(1);
      }
    }
    syncStandbyPreload();
  },
  { immediate: true },
);

watch(
  () => props.chapterIndex,
  () => {
    autoRefreshedForUrl = '';
    lastSavedSec = 0;
  },
);

function onSlotLoadedMetadata(slot: 0 | 1) {
  const el = getSlotEl(slot);
  if (!el) return;
  if (slot !== activeSlot.value) {
    el.muted = true;
    el.volume = 0;
    el.pause();
    return;
  }
  duration.value = Number.isFinite(el.duration) ? el.duration : 0;
  el.volume = volume.value;
  el.muted = muted.value;
  el.playbackRate = playbackRate.value;
  if (props.initialPosSec && props.initialPosSec > 3 && props.initialPosSec < duration.value - 5) {
    el.currentTime = props.initialPosSec;
  }
}

function onSlotTimeUpdate(slot: 0 | 1) {
  if (slot !== activeSlot.value) return;
  const el = getSlotEl(slot);
  if (!el) return;
  currentTime.value = el.currentTime || 0;
  if (Math.abs(currentTime.value - lastSavedSec) >= 5) {
    lastSavedSec = currentTime.value;
    emit('progress', Math.floor(currentTime.value));
  }
}

function onSlotProgress(slot: 0 | 1) {
  if (slot !== activeSlot.value) return;
  const el = getSlotEl(slot);
  if (!el || !duration.value || el.buffered.length === 0) return;
  const end = el.buffered.end(el.buffered.length - 1);
  bufferedPercent.value = Math.min(100, (end / duration.value) * 100);
}

function onSlotPlay(slot: 0 | 1) {
  if (slot !== activeSlot.value) return;
  playing.value = true;
  buffering.value = false;
  scheduleHideControls();
}

function onSlotPause(slot: 0 | 1) {
  if (slot !== activeSlot.value) return;
  playing.value = false;
  controlsVisible.value = true;
}

function onSlotWaiting(slot: 0 | 1) {
  if (slot !== activeSlot.value) return;
  buffering.value = true;
}

function onSlotPlaying(slot: 0 | 1) {
  if (slot !== activeSlot.value) return;
  buffering.value = false;
  markActiveReadyForPreload(props.videoUrl);
}

function onSlotCanPlay(slot: 0 | 1) {
  if (slot !== activeSlot.value) {
    standbyReady.value = true;
    return;
  }
  buffering.value = false;
  markActiveReadyForPreload(props.videoUrl);
}

function onSlotEnded(slot: 0 | 1) {
  if (slot !== activeSlot.value) return;
  playing.value = false;
  emit('progress', 0);
  if (autoNext.value && props.chapterIndex < props.chapters.length - 1) {
    showNotice(standbyReady.value ? '无缝连播下一集' : '即将播放下一集...');
    emit('next-chapter');
  }
}

function onSlotError(slot: 0 | 1) {
  if (slot !== activeSlot.value) {
    destroySlot(slot);
    return;
  }
  onVideoError();
}

function onVideoError() {
  buffering.value = false;
  playing.value = false;
  if (props.videoUrl && autoRefreshedForUrl !== props.videoUrl) {
    // Signed short-drama CDN link might have expired; auto-refresh once!
    autoRefreshedForUrl = props.videoUrl;
    showNotice('视频链接可能已过期，正在自动刷新...');
    emit('refresh-chapter');
    return;
  }
  localError.value = '无法播放当前视频流，请点击「重新获取链接」或尝试内置浏览器播放。';
}

function togglePlay() {
  const el = videoRef.value;
  if (!el) return;
  if (el.paused) el.play().catch(() => undefined);
  else el.pause();
}

function onStageClick() {
  if (episodeDrawerOpen.value) {
    episodeDrawerOpen.value = false;
    return;
  }
  togglePlay();
  onUserActivity();
}

function onSeekInput(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value);
  if (videoRef.value && Number.isFinite(val)) {
    videoRef.value.currentTime = val;
    currentTime.value = val;
  }
}

function seekByClick(ev: MouseEvent) {
  const el = ev.currentTarget as HTMLElement;
  if (!el || !duration.value || !videoRef.value) return;
  const rect = el.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
  videoRef.value.currentTime = ratio * duration.value;
}

function seekByDelta(deltaSec: number) {
  const el = videoRef.value;
  if (!el) return;
  el.currentTime = Math.max(0, Math.min(duration.value || el.currentTime + deltaSec, el.currentTime + deltaSec));
  showNotice(deltaSec > 0 ? `快进 ${deltaSec} 秒` : `后退 ${Math.abs(deltaSec)} 秒`);
}

function cycleSpeed() {
  const speeds = [0.75, 1, 1.25, 1.5, 2, 2.5, 3];
  const idx = speeds.findIndex((s) => s > playbackRate.value + 0.01);
  playbackRate.value = idx >= 0 ? speeds[idx] : speeds[0];
  if (videoRef.value) videoRef.value.playbackRate = playbackRate.value;
  showNotice(`倍速 ${playbackRate.value}x`);
}

function toggleMute() {
  muted.value = !muted.value;
  persistVideoAudioPrefs(volume.value, muted.value);
  if (videoRef.value) videoRef.value.muted = muted.value;
  showNotice(muted.value ? '已静音' : `音量 ${Math.round(volume.value * 100)}%`);
}

function setVolume(val: number, announce = false) {
  volume.value = Math.round(Math.max(0, Math.min(1, val)) * 100) / 100;
  muted.value = volume.value === 0;
  persistVideoAudioPrefs(volume.value, muted.value);
  if (videoRef.value) {
    videoRef.value.volume = volume.value;
    videoRef.value.muted = muted.value;
  }
  if (announce) showNotice(muted.value ? '已静音' : `音量 ${Math.round(volume.value * 100)}%`);
}

function onVolumeInput(ev: Event) {
  const val = Number((ev.target as HTMLInputElement).value);
  if (Number.isFinite(val)) setVolume(val);
}

function toggleFitMode() {
  fitMode.value = fitMode.value === 'contain' ? 'cover' : 'contain';
  showNotice(fitMode.value === 'contain' ? '画面：完整显示' : '画面：铺满屏幕');
}

async function toggleFullscreen() {
  if (!playerRootRef.value) return;
  try {
    if (!document.fullscreenElement) {
      await playerRootRef.value.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    // ignore
  }
}

function onFullscreenChange() {
  isFullscreen.value = Boolean(document.fullscreenElement);
}

function pickEpisode(ch: BookChapter) {
  if (ch.isVolume) return;
  episodeDrawerOpen.value = false;
  emit('select-chapter', ch.index);
}

function openInBrowser() {
  if (!props.videoUrl) return;
  void window.legado.openSourceLoginBrowser(props.videoUrl, currentChapter.value?.title || '视频播放');
}

function onUserActivity() {
  controlsVisible.value = true;
  scheduleHideControls();
}

function scheduleHideControls() {
  if (hideTimer) clearTimeout(hideTimer);
  if (!playing.value || episodeDrawerOpen.value) return;
  hideTimer = setTimeout(() => {
    if (playing.value && !episodeDrawerOpen.value) {
      controlsVisible.value = false;
    }
  }, 2800);
}

function onKeyDown(ev: KeyboardEvent) {
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  if (ev.key === ' ') {
    ev.preventDefault();
    togglePlay();
  } else if (ev.key === 'ArrowRight' && ev.shiftKey) {
    ev.preventDefault();
    emit('next-chapter');
  } else if (ev.key === 'ArrowLeft' && ev.shiftKey) {
    ev.preventDefault();
    emit('prev-chapter');
  } else if (ev.key === 'ArrowRight') {
    ev.preventDefault();
    seekByDelta(5);
  } else if (ev.key === 'ArrowLeft') {
    ev.preventDefault();
    seekByDelta(-5);
  } else if (ev.key === 'n' || ev.key === 'N') {
    emit('next-chapter');
  } else if (ev.key === 'p' || ev.key === 'P') {
    emit('prev-chapter');
  } else if (ev.key === 'ArrowUp') {
    ev.preventDefault();
    setVolume((muted.value ? 0 : volume.value) + 0.05, true);
  } else if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    setVolume((muted.value ? 0 : volume.value) - 0.05, true);
  } else if (ev.key === 'm' || ev.key === 'M') {
    ev.preventDefault();
    toggleMute();
  } else if (ev.key === 'f' || ev.key === 'F') {
    void toggleFullscreen();
  } else if (ev.key === 'Escape') {
    if (episodeDrawerOpen.value) {
      episodeDrawerOpen.value = false;
    } else if (!document.fullscreenElement) {
      emit('exit');
    }
  }
}

onMounted(() => {
  if (videoRef.value) {
    videoRef.value.volume = volume.value;
    videoRef.value.muted = muted.value;
  }
  if (props.videoUrl) attachSource(props.videoUrl);
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('fullscreenchange', onFullscreenChange);
});

onBeforeUnmount(() => {
  if (hideTimer) clearTimeout(hideTimer);
  if (noticeTimer) clearTimeout(noticeTimer);
  destroySlot(0);
  destroySlot(1);
  window.removeEventListener('keydown', onKeyDown);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
});
</script>

<style scoped>
.vp-root {
  position: relative;
  width: 100%;
  height: 100%;
  background: #0a0b0e;
  color: #f8fafc;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  user-select: none;
}

.vp-root.controls-hidden {
  cursor: none;
}

.vp-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at center, #161922 0%, #07080a 100%);
  overflow: hidden;
}

.vp-video {
  width: 100%;
  height: 100%;
  background: transparent;
  outline: none;
}

.vp-video.fit-contain {
  object-fit: contain;
}

.vp-video.fit-cover {
  object-fit: cover;
}

.vp-video.slot-standby {
  position: absolute;
  inset: 0;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.vp-topbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  padding: 12px 16px 26px;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.78) 0%, rgba(0, 0, 0, 0) 100%);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.22s ease;
}

.vp-topbar.visible {
  opacity: 1;
  pointer-events: auto;
}

.vp-tb-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.vp-title-block {
  min-width: 0;
}

.vp-book-name {
  font-size: 14.5px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-ep-name {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.74);
  margin-top: 2px;
}

.vp-ep-idx {
  margin-left: 6px;
  opacity: 0.7;
}

.vp-tb-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.vp-icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.15s ease;
}

.vp-icon-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.22);
}

.vp-icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.vp-icon-btn.primary-play {
  width: 40px;
  height: 40px;
  background: #0a84ff;
}

.vp-pill-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(15, 23, 42, 0.56);
  color: #fff;
  font-size: 12.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  backdrop-filter: blur(8px);
}

.vp-pill-btn:hover,
.vp-pill-btn.active {
  background: #0a84ff;
  border-color: #0a84ff;
}

.vp-bottom {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  padding: 28px 18px 14px;
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.84) 0%, rgba(0, 0, 0, 0) 100%);
  display: flex;
  flex-direction: column;
  gap: 10px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.22s ease;
}

.vp-bottom.visible {
  opacity: 1;
  pointer-events: auto;
}

.vp-seek-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.vp-time {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.85);
  min-width: 42px;
  text-align: center;
}

.vp-seek-track {
  position: relative;
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  cursor: pointer;
}

.vp-seek-buf {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.35);
}

.vp-seek-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  background: #0a84ff;
}

.vp-seek-input {
  position: absolute;
  inset: -6px 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
  margin: 0;
}

.vp-ctrl-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.vp-ctrl-left,
.vp-ctrl-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.vp-chip-btn {
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.vp-chip-btn:hover,
.vp-chip-btn.active {
  background: rgba(10, 132, 255, 0.82);
  border-color: #0a84ff;
}

.vp-vol-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}

.vp-vol-slider {
  width: 74px;
  accent-color: #0a84ff;
  cursor: pointer;
}

.vp-center-status {
  position: absolute;
  z-index: 15;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 18px 24px;
  border-radius: 16px;
  background: rgba(15, 23, 42, 0.78);
  backdrop-filter: blur(12px);
}

.vp-spinner {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 3px solid rgba(255, 255, 255, 0.22);
  border-top-color: #0a84ff;
  animation: vpSpin 0.85s linear infinite;
}

.vp-status-text {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.9);
}

.vp-error-box {
  max-width: 380px;
  text-align: center;
}

.vp-err-title {
  font-size: 15px;
  font-weight: 700;
}

.vp-err-desc {
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.75);
  line-height: 1.5;
}

.vp-err-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.vp-center-play {
  position: absolute;
  z-index: 15;
  width: 68px;
  height: 68px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.35);
  background: rgba(10, 132, 255, 0.85);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-left: 4px;
  cursor: pointer;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
}

.vp-hud-notice {
  position: absolute;
  top: 72px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 25;
  padding: 6px 16px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.84);
  font-size: 12.5px;
  font-weight: 600;
  pointer-events: none;
}

.vp-drawer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(340px, 86vw);
  z-index: 30;
  background: rgba(16, 19, 27, 0.94);
  backdrop-filter: blur(18px);
  border-left: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  flex-direction: column;
}

.vp-dr-head {
  padding: 14px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.vp-dr-head h3 {
  margin: 0;
  font-size: 15px;
}

.vp-dr-ops {
  display: flex;
  align-items: center;
  gap: 6px;
}

.vp-dr-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-auto-rows: 36px;
  align-content: start;
  gap: 8px;
}

.vp-ep-btn {
  height: 36px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.07);
  color: #e2e8f0;
  border-radius: 9px;
  padding: 0 8px;
  font-size: 12.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-ep-btn:hover {
  border-color: #0a84ff;
  color: #fff;
}

.vp-ep-btn.active {
  background: #0a84ff;
  border-color: #0a84ff;
  color: #fff;
}

.vp-ep-btn.volume {
  grid-column: 1 / -1;
  background: rgba(255, 255, 255, 0.03);
  border-style: dashed;
  color: #94a3b8;
  cursor: default;
}

.spin {
  animation: vpSpin 0.9s linear infinite;
}

@keyframes vpSpin {
  to {
    transform: rotate(360deg);
  }
}
</style>
