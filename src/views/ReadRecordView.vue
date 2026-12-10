<template>
  <div ref="statPageRef" class="stat-page lc-scroll" @scroll.passive="onStatScroll">
    <div class="stat-summary">
      <div class="stat-card lc-surface">
        <div class="sc-label">累计阅读时长</div>
        <div class="sc-value">{{ formatDuration(totalMs) }}</div>
      </div>
      <div class="stat-card lc-surface">
        <div class="sc-label">今日阅读</div>
        <div class="sc-value">{{ formatDuration(todayMs) }}</div>
      </div>
      <div class="stat-card lc-surface">
        <div class="sc-label">阅读书籍数</div>
        <div class="sc-value">{{ store.readRecords.length }} 本</div>
      </div>
      <div class="stat-card lc-surface">
        <div class="sc-label">累计阅读字数</div>
        <div class="sc-value">{{ formatWords(totalWords) }}</div>
      </div>
    </div>

    <!-- 近 14 天阅读趋势柱状图 -->
    <section class="stat-panel lc-surface">
      <h3 class="panel-title">近 14 天阅读时长趋势</h3>
      <div class="bar-chart">
        <div v-for="d in last14Days" :key="d.date" class="bar-col">
          <div class="bar-val">{{ d.minutes > 0 ? `${d.minutes}m` : '' }}</div>
          <div class="bar-track">
            <div class="bar-fill" :style="{ height: `${d.pct}%` }" />
          </div>
          <div class="bar-date">{{ d.date.slice(5) }}</div>
        </div>
      </div>
    </section>

    <!-- 书籍阅读时长排行 -->
    <section class="stat-panel lc-surface">
      <h3 class="panel-title">书籍阅读记录排行</h3>
      <div v-if="sortedRecords.length === 0" class="lc-empty" style="padding: 28px">
        开始阅读一本书后，系统会自动记录您的阅读时长与进度
      </div>
      <div v-else class="rec-list">
        <div v-for="(r, idx) in sortedRecords" :key="r.bookName" class="rec-row">
          <span class="rec-rank" :class="{ top: idx < 3 }">{{ idx + 1 }}</span>
          <div class="rec-info">
            <div class="rec-name">{{ r.bookName }}</div>
            <div class="rec-sub">
              {{ r.bookAuthor || '未知作者' }} · 最近阅读 {{ new Date(r.lastRead).toLocaleString() }}
            </div>
          </div>
          <div class="rec-time">{{ formatDuration(r.readTime) }}</div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useAppStore } from '@/stores/appStore';

const store = useAppStore();
const statPageRef = ref<HTMLElement | null>(null);

function onStatScroll(ev: Event) {
  const el = ev.target as HTMLElement | null;
  if (el) store.readRecordScrollTop = el.scrollTop;
}

onMounted(() => {
  const savedScroll = store.readRecordScrollTop;
  if (savedScroll > 0) {
    void nextTick(() => {
      if (statPageRef.value) statPageRef.value.scrollTop = savedScroll;
      requestAnimationFrame(() => {
        if (statPageRef.value) statPageRef.value.scrollTop = savedScroll;
      });
    });
  }
  store.reloadReadRecords();
});

onBeforeUnmount(() => {
  if (statPageRef.value) store.readRecordScrollTop = statPageRef.value.scrollTop;
});

const totalMs = computed(() => store.readRecords.reduce((acc, r) => acc + (r.readTime || 0), 0));
const totalWords = computed(() =>
  store.readRecords.reduce((acc, r) => acc + (r.wordsRead || 0), 0),
);

const todayStr = new Date().toISOString().slice(0, 10);
const todayMs = computed(
  () => store.readRecordDaily.find((d) => d.date === todayStr)?.readTime || 0,
);

const last14Days = computed(() => {
  const days: Array<{ date: string; minutes: number; pct: number }> = [];
  const map = new Map(store.readRecordDaily.map((d) => [d.date, d.readTime]));
  let maxMin = 10;
  for (let i = 13; i >= 0; i--) {
    const dt = new Date(Date.now() - i * 86400_000);
    const key = dt.toISOString().slice(0, 10);
    const minutes = Math.round((map.get(key) || 0) / 60000);
    if (minutes > maxMin) maxMin = minutes;
    days.push({ date: key, minutes, pct: 0 });
  }
  return days.map((d) => ({ ...d, pct: Math.round((d.minutes / maxMin) * 100) }));
});

const sortedRecords = computed(() =>
  [...store.readRecords].sort((a, b) => (b.readTime || 0) - (a.readTime || 0)),
);

function formatDuration(ms: number) {
  const totalMin = Math.floor(ms / 60000);
  if (totalMin < 1) return `${Math.floor(ms / 1000)} 秒`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} 小时 ${m} 分钟` : `${m} 分钟`;
}

function formatWords(n: number) {
  if (n >= 10000) return `${(n / 10000).toFixed(1)} 万字`;
  return `${n} 字`;
}
</script>

<style scoped>
.stat-page {
  height: 100%;
  padding: 16px 20px 90px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.stat-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
}

.stat-card {
  padding: 16px 18px;
}

.sc-label {
  font-size: 12.5px;
  color: var(--lc-text-muted);
  margin-bottom: 6px;
}

.sc-value {
  font-size: 22px;
  font-weight: 800;
  color: var(--lc-accent);
}

.stat-panel {
  padding: 16px 18px;
}

.panel-title {
  margin: 0 0 14px;
  font-size: 15px;
  font-weight: 700;
}

.bar-chart {
  height: 168px;
  display: grid;
  grid-template-columns: repeat(14, 1fr);
  gap: 8px;
  align-items: end;
}

.bar-col {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
}

.bar-val {
  font-size: 10px;
  color: var(--lc-text-muted);
  height: 14px;
}

.bar-track {
  flex: 1;
  width: 100%;
  max-width: 24px;
  background: var(--lc-accent-soft);
  border-radius: 6px;
  display: flex;
  align-items: flex-end;
  overflow: hidden;
}

.bar-fill {
  width: 100%;
  background: var(--lc-accent);
  border-radius: 6px;
  min-height: 2px;
  transition: height 0.3s ease;
}

.bar-date {
  font-size: 10.5px;
  color: var(--lc-text-muted);
}

.rec-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rec-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 10px;
  background: rgba(var(--lc-surface-rgb), 0.45);
}

.rec-rank {
  width: 24px;
  text-align: center;
  font-weight: 800;
  color: var(--lc-text-muted);
}

.rec-rank.top {
  color: #e53935;
}

.rec-info {
  flex: 1;
  min-width: 0;
}

.rec-name {
  font-weight: 700;
  font-size: 14px;
}

.rec-sub {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.rec-time {
  font-size: 13px;
  font-weight: 700;
  color: var(--lc-accent);
}
</style>
