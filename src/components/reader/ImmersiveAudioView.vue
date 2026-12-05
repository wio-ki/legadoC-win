<template>
  <!-- 1:1 复刻阅读C 沉浸听书页（docs/14.png：虚化封面背景 + 旋转圆封 + 歌词式段落流 + 段评气泡 + 7 键播控栏） -->
  <div class="immersive-audio">
    <div
      class="ia-bg"
      :style="coverUrl ? { backgroundImage: `url('${coverUrl}')` } : undefined"
    />
    <div class="ia-scrim" />

    <!-- 顶栏 -->
    <header class="ia-topbar">
      <button class="ia-icon-btn" title="返回阅读" @click="$emit('close')">
        <ArrowLeft :size="20" />
      </button>
      <div class="ia-meta">
        <div class="ia-book-name">{{ book?.name }}</div>
        <div class="ia-ch-title">
          {{ chapterTitle }}
          <span v-if="currentSpeaker"> · {{ currentSpeaker }}</span>
        </div>
      </div>
      <button class="ia-icon-btn" title="朗读设置" @click="$emit('open-aloud-sheet')">
        <SlidersHorizontal :size="19" />
      </button>
    </header>

    <!-- 主区：左侧旋转封面 + 右侧/居中同步滚动歌词段落 -->
    <div class="ia-body">
      <div class="ia-disc-col">
        <div class="ia-disc" :class="{ spinning: playing && !paused }">
          <img v-if="coverUrl" :src="coverUrl" alt="" />
          <div v-else class="ia-disc-fallback">{{ book?.name?.slice(0, 2) || '听书' }}</div>
        </div>
        <div class="ia-badge-row">
          <span class="ia-pill">{{ engineLabel }}</span>
          <span class="ia-pill">{{ store.settings.ttsRate.toFixed(1) }}x</span>
          <span v-if="remainingTimerSec > 0" class="ia-pill">
            定时 {{ formatClock(remainingTimerSec) }}
          </span>
        </div>
      </div>

      <div ref="lyricRef" class="ia-lyrics lc-scroll">
        <div
          v-for="p in paragraphs"
          :key="p.index"
          :data-p="p.index"
          class="ia-line"
          :class="{ active: p.index === currentParagraph }"
          @click="$emit('seek-paragraph', p.index)"
        >
          <span class="ia-line-text">{{ p.text }}</span>
          <button
            v-if="p.bubbles.length"
            class="ia-bubble"
            @click.stop="$emit('open-review', p)"
          >
            {{ p.bubbles.reduce((s, b) => s + (b.count || 0), 0) || p.bubbles.length }}
          </button>
        </div>
        <div v-if="!paragraphs.length" class="ia-empty">暂无可朗读文本</div>
      </div>
    </div>

    <!-- 底部进度条 + 7 图标播控栏 -->
    <footer class="ia-footer">
      <div class="ia-progress-row">
        <span>段 {{ Math.max(1, currentParagraph + 1) }}</span>
        <input
          type="range"
          min="0"
          :max="Math.max(0, paragraphs.length - 1)"
          :value="Math.max(0, currentParagraph)"
          @change="onSlide"
        />
        <span>段 {{ Math.max(1, paragraphs.length) }}</span>
      </div>

      <div class="ia-controls">
        <button class="ia-ctrl-btn" title="定时关闭" @click="$emit('cycle-timer')">
          <Clock :size="20" />
          <span>{{ remainingTimerSec > 0 ? formatClock(remainingTimerSec) : '定时' }}</span>
        </button>
        <button class="ia-ctrl-btn" title="切换语速" @click="$emit('cycle-rate')">
          <Gauge :size="20" />
          <span>{{ store.settings.ttsRate.toFixed(1) }}x</span>
        </button>
        <button class="ia-ctrl-btn" title="上一句" @click="$emit('prev-sentence')">
          <SkipBack :size="22" />
        </button>
        <button class="ia-play-big" title="播放/暂停" @click="$emit('toggle-play')">
          <Pause v-if="playing && !paused" :size="28" />
          <Play v-else :size="28" />
        </button>
        <button class="ia-ctrl-btn" title="下一句" @click="$emit('next-sentence')">
          <SkipForward :size="22" />
        </button>
        <button class="ia-ctrl-btn" title="缓存音频" @click="$emit('cache-tts')">
          <Download :size="20" />
          <span>缓存</span>
        </button>
        <button class="ia-ctrl-btn" title="目录" @click="$emit('open-toc')">
          <List :size="20" />
          <span>目录</span>
        </button>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ArrowLeft,
  Clock,
  Download,
  Gauge,
  List,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { Book } from '../../../shared/types';
import type { ParsedChapterParagraphDto } from '../../../shared/ipcApi';

const props = defineProps<{
  book: Book | null;
  chapterTitle: string;
  paragraphs: ParsedChapterParagraphDto[];
  playing: boolean;
  paused: boolean;
  currentParagraph: number;
  currentSpeaker: string;
  remainingTimerSec: number;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'open-aloud-sheet'): void;
  (e: 'seek-paragraph', index: number): void;
  (e: 'open-review', para: ParsedChapterParagraphDto): void;
  (e: 'toggle-play'): void;
  (e: 'prev-sentence'): void;
  (e: 'next-sentence'): void;
  (e: 'cycle-timer'): void;
  (e: 'cycle-rate'): void;
  (e: 'cache-tts'): void;
  (e: 'open-toc'): void;
}>();

const store = useAppStore();
const lyricRef = ref<HTMLElement | null>(null);

const coverUrl = computed(() => props.book?.customCoverUrl || props.book?.coverUrl || '');

const engineLabel = computed(() => {
  const e = store.settings.ttsEngine;
  if (e === 'edge') return 'Edge 语音';
  if (e === 'http') return 'HTTP TTS';
  if (e === 'openai') return 'OpenAI TTS';
  return '系统语音';
});

function formatClock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function onSlide(ev: Event) {
  const idx = Number((ev.target as HTMLInputElement).value);
  if (Number.isFinite(idx)) emit('seek-paragraph', idx);
}

watch(
  () => props.currentParagraph,
  (idx) => {
    const el = lyricRef.value?.querySelector(`[data-p="${idx}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
);
</script>

<style scoped>
.immersive-audio {
  position: fixed;
  inset: 38px 0 0 0;
  z-index: 75;
  display: flex;
  flex-direction: column;
  color: #ffffff;
  background: #14171f;
  overflow: hidden;
}

.ia-bg {
  position: absolute;
  inset: -40px;
  background-size: cover;
  background-position: center;
  filter: blur(44px) saturate(1.4);
  transform: scale(1.12);
  opacity: 0.45;
  pointer-events: none;
}

.ia-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(12, 14, 20, 0.55) 0%, rgba(12, 14, 20, 0.86) 100%);
  pointer-events: none;
}

.ia-topbar,
.ia-body,
.ia-footer {
  position: relative;
  z-index: 2;
}

.ia-topbar {
  height: 58px;
  padding: 0 18px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.ia-icon-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.ia-icon-btn:hover {
  background: rgba(255, 255, 255, 0.22);
}

.ia-meta {
  flex: 1;
  min-width: 0;
}

.ia-book-name {
  font-size: 16px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ia-ch-title {
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.72);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ia-body {
  flex: 1;
  min-height: 0;
  max-width: 1120px;
  width: 100%;
  margin: 0 auto;
  padding: 16px 28px;
  display: grid;
  grid-template-columns: 280px 1fr;
  gap: 36px;
  align-items: center;
}

@media (max-width: 780px) {
  .ia-body {
    grid-template-columns: 1fr;
    gap: 16px;
  }
}

.ia-disc-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
}

.ia-disc {
  width: 220px;
  height: 220px;
  border-radius: 50%;
  overflow: hidden;
  border: 6px solid rgba(255, 255, 255, 0.16);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
  background: rgba(255, 255, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
}

.ia-disc.spinning {
  animation: discSpin 24s linear infinite;
}

.ia-disc img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ia-disc-fallback {
  font-size: 32px;
  font-weight: 800;
  color: rgba(255, 255, 255, 0.78);
}

.ia-badge-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.ia-pill {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  background: rgba(255, 255, 255, 0.12);
}

.ia-lyrics {
  height: 100%;
  max-height: 62vh;
  padding: 18px 8px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ia-line {
  font-size: 16px;
  line-height: 1.75;
  color: rgba(255, 255, 255, 0.56);
  padding: 6px 12px;
  border-radius: 12px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.ia-line:hover {
  background: rgba(255, 255, 255, 0.08);
}

.ia-line.active {
  color: #ffffff;
  font-size: 18px;
  font-weight: 700;
  background: rgba(255, 255, 255, 0.14);
}

.ia-bubble {
  margin-left: 8px;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  font-size: 11px;
  cursor: pointer;
}

.ia-empty {
  text-align: center;
  padding: 40px 0;
  color: rgba(255, 255, 255, 0.5);
}

.ia-footer {
  max-width: 780px;
  width: 100%;
  margin: 0 auto;
  padding: 12px 24px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ia-progress-row {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12.5px;
  color: rgba(255, 255, 255, 0.78);
}

.ia-progress-row input {
  flex: 1;
  accent-color: #ffffff;
}

.ia-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.ia-ctrl-btn {
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.88);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  cursor: pointer;
  padding: 6px 10px;
  border-radius: 10px;
}

.ia-ctrl-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

.ia-play-big {
  width: 60px;
  height: 60px;
  border-radius: 50%;
  border: none;
  background: #ffffff;
  color: #14171f;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}

@keyframes discSpin {
  to {
    transform: rotate(360deg);
  }
}
</style>
