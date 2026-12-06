<template>
  <div class="hp-page">
    <div class="hp-header lc-surface">
      <div class="hp-left">
        <h2 class="hp-title">主页</h2>
        <div class="hp-tabs">
          <button
            v-for="s in store.homepageSets"
            :key="s.id"
            class="lc-chip"
            :class="{ active: activeSetId === s.id }"
            @click="activeSetId = s.id"
          >
            {{ s.name }}
          </button>
        </div>
      </div>
      <div class="hp-right">
        <button class="lc-btn sm" @click="reloadModules">
          <RefreshCw :size="14" :class="{ spin: loading }" />
          <span>刷新</span>
        </button>
        <button class="lc-btn sm primary" @click="openAddModule">
          <Plus :size="14" />
          <span>添加自定义模块</span>
        </button>
      </div>
    </div>

    <div class="hp-body lc-scroll">
      <div v-if="!activeSet || activeSet.modules.length === 0" class="lc-empty">
        <Sparkles :size="44" stroke-width="1.4" />
        <div class="empty-title">自定义聚合主页（阅读C 特色）</div>
        <div class="empty-sub">
          可将任意书源的「发现榜单 / 分类」编排为排行榜、卡片网格、轮播 Banner、瀑布流模块
        </div>
        <button class="lc-btn primary" @click="openAddModule">添加第一个主页模块</button>
      </div>

      <section v-for="mod in activeSet?.modules || []" :key="mod.id" class="hp-section lc-surface">
        <div class="sec-head">
          <div class="sec-title-row">
            <h3>{{ mod.title }}</h3>
            <span class="lc-badge">{{ MODULE_LABELS[mod.type] }}</span>
          </div>
          <div class="sec-actions">
            <button class="lc-btn sm ghost" @click="loadSingleModule(mod)">刷新</button>
            <button class="lc-btn sm ghost danger" @click="removeModule(mod.id)">移除</button>
          </div>
        </div>

        <div v-if="moduleLoading[mod.id]" class="sec-loading">正在加载榜单数据...</div>

        <!-- 排行榜模式（对齐阅读C 截图25） -->
        <div v-else-if="mod.type === 'ranking' || mod.type === 'gridRanking'" class="rank-grid">
          <div
            v-for="(book, idx) in (moduleBooks[mod.id] || []).slice(0, mod.limit || 10)"
            :key="book.bookUrl"
            class="rank-item"
            @click="store.openBookInfo(book)"
          >
            <span class="rank-num" :class="{ top: idx < 3 }">{{ idx + 1 }}</span>
            <BookCover compact :name="book.name" :author="book.author" :cover-url="book.coverUrl" />
            <div class="rank-meta">
              <div class="rank-name">{{ book.name }}</div>
              <div class="rank-author">{{ book.author || book.originName }}</div>
            </div>
          </div>
        </div>

        <!-- 网格 / 卡片 / 瀑布流 / Banner -->
        <div v-else class="mod-grid">
          <div
            v-for="book in (moduleBooks[mod.id] || []).slice(0, mod.limit || 12)"
            :key="book.bookUrl"
            class="mod-card"
            @click="store.openBookInfo(book)"
          >
            <BookCover :name="book.name" :author="book.author" :cover-url="book.coverUrl" />
            <div class="mod-name">{{ book.name }}</div>
            <div class="mod-author">{{ book.author }}</div>
          </div>
        </div>
      </section>
    </div>

    <GlassDialog v-model:open="addDialogOpen" title="添加主页自定义模块" width="480px">
      <div class="form-stack">
        <label>
          <span>选择书源（已启用发现）</span>
          <select v-model="draftSourceUrl" class="lc-select" @change="loadDraftCategories">
            <option value="">请选择书源...</option>
            <option
              v-for="s in exploreSources"
              :key="s.bookSourceUrl"
              :value="s.bookSourceUrl"
            >
              {{ s.bookSourceName }}
            </option>
          </select>
        </label>
        <label>
          <span>选择发现分类</span>
          <select v-model="draftExploreUrl" class="lc-select" @change="syncDraftTitle">
            <option value="">请选择分类...</option>
            <option v-for="c in draftCategories" :key="c.url" :value="c.url">
              {{ c.title }}
            </option>
          </select>
        </label>
        <label>
          <span>模块标题</span>
          <input v-model="draftTitle" class="lc-input" placeholder="如：玄幻热榜 / 悬疑灵异" />
        </label>
        <label>
          <span>模块呈现样式（阅读C 8 种布局）</span>
          <select v-model="draftType" class="lc-select">
            <option v-for="(label, key) in MODULE_LABELS" :key="key" :value="key">
              {{ label }}
            </option>
          </select>
        </label>
      </div>
      <template #footer>
        <button class="lc-btn" @click="addDialogOpen = false">取消</button>
        <button class="lc-btn primary" :disabled="!draftSourceUrl || !draftExploreUrl" @click="confirmAddModule">
          添加到主页
        </button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Plus, RefreshCw, Sparkles } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { HomepageModule, HomepageModuleType, SearchResultBook } from '../../shared/types';
import BookCover from '@/components/BookCover.vue';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();

const MODULE_LABELS: Record<HomepageModuleType, string> = {
  ranking: '排行榜',
  gridRanking: '双列榜',
  grid: '网格书架',
  card: '卡片推荐',
  banner: '焦点 Banner',
  infiniteGrid: '无限网格',
  buttonGroup: '分类快捷组',
  waterfall: '瀑布流',
};

const activeSetId = ref(store.homepageSets[0]?.id || 'cs_default');
const loading = ref(false);
const moduleBooks = reactive<Record<string, SearchResultBook[]>>({});
const moduleLoading = reactive<Record<string, boolean>>({});

const addDialogOpen = ref(false);
const draftSourceUrl = ref('');
const draftExploreUrl = ref('');
const draftTitle = ref('');
const draftType = ref<HomepageModuleType>('ranking');
const draftCategories = ref<Array<{ title: string; url: string }>>([]);

const activeSet = computed(
  () => store.homepageSets.find((s) => s.id === activeSetId.value) || store.homepageSets[0],
);

const exploreSources = computed(() =>
  store.bookSources.filter((s) => s.enabled && s.enabledExplore && s.exploreUrl),
);

async function loadSingleModule(mod: HomepageModule) {
  moduleLoading[mod.id] = true;
  try {
    moduleBooks[mod.id] = await window.legado.fetchExploreBooks(mod.sourceUrl, mod.exploreUrl, 1);
  } catch (e) {
    store.toast(`加载模块「${mod.title}」失败: ${(e as Error).message}`, 'error');
  } finally {
    moduleLoading[mod.id] = false;
  }
}

async function reloadModules() {
  if (!activeSet.value) return;
  loading.value = true;
  try {
    await Promise.all(activeSet.value.modules.map((m) => loadSingleModule(m)));
  } finally {
    loading.value = false;
  }
}

function openAddModule() {
  draftSourceUrl.value = exploreSources.value[0]?.bookSourceUrl || '';
  draftExploreUrl.value = '';
  draftTitle.value = '';
  addDialogOpen.value = true;
  if (draftSourceUrl.value) loadDraftCategories();
}

async function loadDraftCategories() {
  if (!draftSourceUrl.value) {
    draftCategories.value = [];
    return;
  }
  const all = await window.legado.getExploreCategories(draftSourceUrl.value);
  draftCategories.value = all.filter(
    (c) => (!c.type || c.type === 'link') && Boolean(c.url?.trim()) && !c.url.includes('{{java.'),
  );
}

function syncDraftTitle() {
  const cat = draftCategories.value.find((c) => c.url === draftExploreUrl.value);
  if (cat && !draftTitle.value) draftTitle.value = cat.title;
}

async function confirmAddModule() {
  if (!activeSet.value || !draftSourceUrl.value || !draftExploreUrl.value) return;
  const mod: HomepageModule = {
    id: `mod_${Date.now()}`,
    title: draftTitle.value.trim() || '自定义推荐',
    type: draftType.value,
    sourceUrl: draftSourceUrl.value,
    exploreUrl: draftExploreUrl.value,
    order: activeSet.value.modules.length,
    enabled: true,
    limit: 10,
  };
  const nextSets = store.homepageSets.map((s) =>
    s.id === activeSet.value!.id ? { ...s, modules: [...s.modules, mod] } : s,
  );
  store.homepageSets = await window.legado.saveHomepageSets(nextSets);
  addDialogOpen.value = false;
  loadSingleModule(mod);
}

async function removeModule(modId: string) {
  if (!activeSet.value) return;
  const nextSets = store.homepageSets.map((s) =>
    s.id === activeSet.value!.id
      ? { ...s, modules: s.modules.filter((m) => m.id !== modId) }
      : s,
  );
  store.homepageSets = await window.legado.saveHomepageSets(nextSets);
}

async function addAndOpen(item: SearchResultBook) {
  await window.legado.saveBook({
    bookUrl: item.bookUrl,
    tocUrl: item.tocUrl || '',
    origin: item.origin,
    originName: item.originName,
    name: item.name,
    author: item.author,
    kind: item.kind,
    coverUrl: item.coverUrl,
    intro: item.intro,
    type: item.type,
    mediaType: item.mediaType,
    group: 0,
    latestChapterTitle: item.latestChapterTitle,
    latestChapterTime: Date.now(),
    lastCheckTime: Date.now(),
    lastCheckCount: 0,
    totalChapterNum: 0,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: Date.now(),
    wordCount: item.wordCount,
    canUpdate: true,
    order: 0,
    originOrder: 0,
  });
  await store.reloadBooks();
  store.openReader(item.bookUrl);
}

onMounted(() => {
  if (activeSet.value?.modules.length) reloadModules();
});
</script>

<style scoped>
.hp-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 18px 86px;
}

.hp-header {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.hp-left,
.hp-tabs,
.hp-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.hp-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.hp-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.hp-section {
  padding: 16px;
}

.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.sec-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sec-title-row h3 {
  margin: 0;
  font-size: 15.5px;
}

.sec-loading {
  padding: 20px;
  color: var(--lc-text-muted);
  font-size: 13px;
}

.rank-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 10px 18px;
}

.rank-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px;
  border-radius: 10px;
  cursor: pointer;
}

.rank-item:hover {
  background: var(--lc-accent-soft);
}

.rank-num {
  width: 22px;
  text-align: center;
  font-weight: 800;
  font-size: 14px;
  color: var(--lc-text-muted);
}

.rank-num.top {
  color: #e53935;
}

.rank-meta {
  min-width: 0;
  flex: 1;
}

.rank-name {
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rank-author {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.mod-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(116px, 1fr));
  gap: 14px;
}

.mod-card {
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.mod-name {
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mod-author {
  font-size: 11px;
  color: var(--lc-text-muted);
}

.form-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-stack label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
