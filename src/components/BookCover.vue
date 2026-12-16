<template>
  <div class="cover-box" :class="{ compact }">
    <img
      v-if="effectiveCover && !imgFailed"
      :src="effectiveCover"
      :alt="name"
      class="cover-img"
      loading="lazy"
      @error="imgFailed = true"
    />
    <div v-else class="cover-fallback" :style="{ background: palette.bg, color: palette.ink }">
      <div class="cover-frame">
        <span class="cover-vertical-title">{{ name.slice(0, 12) }}</span>
        <span v-if="author" class="cover-author">{{ author.slice(0, 8) }}</span>
      </div>
    </div>

    <span v-if="mediaTag" class="media-badge">{{ mediaTag }}</span>
    <span v-if="isShortcut" class="shortcut-badge" title="快捷方式">↗</span>
    <span
      v-if="unreadCount && unreadCount > 0"
      class="unread-badge"
      :title="`未读 ${unreadCount}`"
    >
      {{ unreadCount }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { MediaType } from '../../shared/types';

const props = defineProps<{
  name: string;
  author?: string;
  coverUrl?: string;
  mediaType?: MediaType;
  isLocal?: boolean;
  isShortcut?: boolean;
  unreadCount?: number;
  compact?: boolean;
}>();

const imgFailed = ref(false);
watch(
  () => props.coverUrl,
  () => {
    imgFailed.value = false;
  },
);

const effectiveCover = computed(() => {
  const raw = (props.coverUrl || '').trim();
  if (!raw) return '';
  const idx = raw.indexOf(',{');
  return idx > 0 ? raw.slice(0, idx).trim() : raw;
});

const mediaTag = computed(() => {
  if (props.mediaType === 1) return '有声';
  if (props.mediaType === 2) return '漫画';
  if (props.mediaType === 3) return '视频';
  if (props.isLocal) return '本地';
  return '';
});

const PALETTES = [
  { bg: 'linear-gradient(145deg, #f3efe4, #e4dcc8)', ink: '#6e2c21' },
  { bg: 'linear-gradient(145deg, #e7f0f7, #cfe0ef)', ink: '#1e3f5a' },
  { bg: 'linear-gradient(145deg, #e8f3ea, #cfe4d3)', ink: '#224a30' },
  { bg: 'linear-gradient(145deg, #f5ebe8, #e6d1cb)', ink: '#642c2c' },
  { bg: 'linear-gradient(145deg, #efeaf7, #dcd2ec)', ink: '#3e2964' },
];

const palette = computed(() => {
  let h = 0;
  for (let i = 0; i < props.name.length; i++) h = (h * 31 + props.name.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
});
</script>

<style scoped>
.cover-box {
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 4.1;
  border-radius: calc(9px * var(--lc-corner-scale));
  overflow: hidden;
  background: var(--lc-primary);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.14);
  flex-shrink: 0;
}

.cover-box.compact {
  width: 56px;
  height: 76px;
  aspect-ratio: auto;
}

.cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.cover-fallback {
  width: 100%;
  height: 100%;
  padding: 8px;
  display: flex;
}

.cover-frame {
  flex: 1;
  border: 1px solid currentColor;
  border-radius: 4px;
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  opacity: 0.9;
}

.cover-vertical-title {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: 1px;
  writing-mode: vertical-rl;
  max-height: 78%;
  overflow: hidden;
}

.cover-box.compact .cover-vertical-title {
  font-size: 10px;
}

.cover-author {
  font-size: 10.5px;
  opacity: 0.72;
  align-self: flex-end;
}

.media-badge {
  position: absolute;
  left: 6px;
  top: 6px;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 700;
  background: rgba(17, 24, 39, 0.74);
  color: #fff;
  backdrop-filter: blur(6px);
}

.shortcut-badge {
  position: absolute;
  left: 6px;
  bottom: 6px;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  background: rgba(17, 24, 39, 0.7);
  color: #fff;
  font-size: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.unread-badge {
  position: absolute;
  right: 6px;
  top: 6px;
  min-width: 20px;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--lc-accent);
  color: #fff;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.22);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
</style>
