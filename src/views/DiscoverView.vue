<template>
  <!-- 1:1 复刻 ExploreFragment.kt（默认现代发现模式 docs/15.png + 支持切换经典发现模式） -->
  <div class="discover-page" @click="moreMenuOpen = false">
    <!-- ==================== 现代发现模式（默认） ==================== -->
    <template v-if="store.settings.discoverMode !== 'classic'">
      <!-- 顶部书源选择器栏（左：粗体书源名▾弹搜索选源窗；右：搜索本源 / 登录设置 / ⋮更多） -->
      <header class="mod-topbar lc-surface">
        <button class="mod-source-trigger" @click="sourcePickerOpen = true">
          <span class="mst-name">{{ currentSource?.bookSourceName || '选择发现书源' }}</span>
          <ChevronDown :size="18" />
        </button>

        <div class="mod-tb-actions">
          <button
            v-if="currentSource"
            class="lc-icon-btn"
            title="搜索本源"
            @click="searchCurrentSource"
          >
            <Search :size="18" />
          </button>
          <button
            v-if="currentSource && (currentSource.loginUrl || currentSource.loginUi)"
            class="lc-icon-btn"
            title="登录 / 书源设置"
            @click="openSourceLogin(currentSource)"
          >
            <KeyRound :size="18" />
          </button>
          <button class="lc-icon-btn" title="更多" @click.stop="moreMenuOpen = !moreMenuOpen">
            <MoreVertical :size="18" />
          </button>
        </div>

        <div v-if="moreMenuOpen" class="disc-menu lc-surface" @click.stop>
          <button
            v-if="currentSource && (currentSource.loginUrl || currentSource.loginUi)"
            class="dm-item"
            @click="moreMenuOpen = false; openSourceLogin(currentSource)"
          >
            <span>登录书源</span>
          </button>
          <button class="dm-item" @click="cycleDiscoverLayout">
            <span>切换布局</span>
            <span class="dm-sub">{{ layoutLabel }}</span>
          </button>
          <button class="dm-item" @click="toggleDiscoverMode">
            <span>切换为经典发现</span>
          </button>
          <button
            v-if="currentSource"
            class="dm-item"
            @click="moreMenuOpen = false; selectSource(currentSource.bookSourceUrl)"
          >
            <span>重载书源发现</span>
          </button>
          <button class="dm-item" @click="moreMenuOpen = false; store.subPage = 'sources'">
            <span>书源管理</span>
          </button>
        </div>
      </header>

      <!-- 分类胶囊区 + 动态交互控件（完整支持光遇聚合等动态 select/text/button/link） -->
      <section v-if="loadingCats" class="cats-bar lc-surface">
        <span class="cats-loading">正在解析书源发现页配置...</span>
      </section>
      <section v-else-if="categories.length > 0" class="cats-bar lc-surface">
        <!-- 交互控件条（select / text / button） -->
        <div v-if="interactiveControls.length" class="exp-ctrl-row">
          <template v-for="(cat, idx) in interactiveControls" :key="`ctrl_${cat.title}_${idx}`">
            <label v-if="cat.type === 'select'" class="exp-ctrl">
              <span class="exp-ctrl-label">{{ cat.title }}</span>
              <select
                :value="exploreForm[cat.title] ?? cat.default ?? cat.chars?.[0] ?? ''"
                class="lc-select exp-select"
                @change="onExploreSelectChange(cat, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="c in cat.chars || []" :key="c" :value="c">{{ c }}</option>
              </select>
            </label>

            <input
              v-else-if="cat.type === 'text'"
              v-model="exploreForm[cat.title]"
              class="lc-input exp-input"
              :placeholder="cleanViewName(cat.viewName) || cat.title"
              @change="cat.action && runExploreAction(cat.action)"
            />

            <button
              v-else-if="cat.type === 'button'"
              class="lc-btn sm"
              @click="cat.action && runExploreAction(cat.action)"
            >
              {{ cat.title }}
            </button>
          </template>
        </div>

        <!-- 分类胶囊条（可展开折叠，默认 2 行高度，对齐现代发现） -->
        <div class="cat-pills-wrap" :class="{ expanded: catsExpanded }">
          <template v-for="(cat, idx) in linkCategories" :key="`cat_${cat.title}_${idx}`">
            <span v-if="!cat.url" class="exp-sec-chip">{{ cat.title }}</span>
            <button
              v-else
              class="lc-chip"
              :class="{ active: selectedCatUrl === cat.url }"
              @click="onCategoryClick(cat)"
            >
              {{ cat.title }}
            </button>
          </template>
        </div>

        <button
          v-if="linkCategories.length > 14"
          class="cats-toggle-btn"
          @click="catsExpanded = !catsExpanded"
        >
          {{ catsExpanded ? '收起分类 ▲' : `展开全部分类 (${linkCategories.length}) ▼` }}
        </button>
      </section>

      <!-- 书籍流（支持 列表 / 2列 / 3列，点击打开 BookInfoView 书籍详情页） -->
      <div class="disc-body lc-scroll">
        <div v-if="filteredSources.length === 0" class="lc-empty">
          <Compass :size="44" stroke-width="1.4" />
          <div>暂无启用发现的书源</div>
          <button class="lc-btn primary" @click="store.subPage = 'sources'">去导入书源</button>
        </div>
        <div v-else-if="loading" class="lc-empty">正在加载发现书籍...</div>
        <div v-else-if="books.length === 0" class="lc-empty">
          <Compass :size="40" stroke-width="1.4" />
          <span>请选择上方分类浏览书籍</span>
        </div>

        <div
          v-else
          class="disc-books"
          :class="`layout-${store.settings.discoverLayout || 'grid3'}`"
        >
          <article
            v-for="b in books"
            :key="b.bookUrl"
            class="disc-book lc-surface"
            @click="store.openBookInfo(b)"
          >
            <BookCover
              :compact="store.settings.discoverLayout === 'list'"
              :name="b.name"
              :author="b.author"
              :cover-url="b.coverUrl"
              :media-type="b.mediaType"
            />
            <div class="db-meta">
              <div class="db-title">{{ b.name }}</div>
              <div class="db-sub">{{ b.author || '未知作者' }}</div>
              <div v-if="store.settings.discoverLayout === 'list'" class="db-intro">
                {{ b.intro || b.latestChapterTitle || '点击查看书籍详情' }}
              </div>
            </div>
          </article>
        </div>

        <div v-if="books.length > 0" class="disc-pager">
          <button class="lc-btn sm" :disabled="page <= 1" @click="changePage(page - 1)">上一页</button>
          <span>第 {{ page }} 页</span>
          <button class="lc-btn sm" @click="changePage(page + 1)">下一页</button>
        </div>
      </div>
    </template>

    <!-- ==================== 经典发现模式（手风琴书源卡片） ==================== -->
    <template v-else>
      <header class="mod-topbar lc-surface">
        <input v-model="sourceFilter" class="lc-input" placeholder="筛选发现书源 / 分组..." />
        <button class="lc-btn sm" @click="toggleDiscoverMode">切换现代发现</button>
      </header>

      <div class="classic-list lc-scroll">
        <div v-for="src in filteredSources" :key="src.bookSourceUrl" class="classic-card lc-surface">
          <div class="cc-head" @click="toggleClassicSource(src.bookSourceUrl)">
            <div class="cc-title">
              <strong>{{ src.bookSourceName }}</strong>
              <span v-if="src.bookSourceGroup" class="lc-badge">{{ src.bookSourceGroup }}</span>
            </div>
            <div class="cc-ops">
              <button
                v-if="src.loginUrl || src.loginUi"
                class="lc-btn sm ghost"
                @click.stop="openSourceLogin(src)"
              >
                登录
              </button>
              <button class="lc-btn sm ghost" @click.stop="openClassicInModern(src.bookSourceUrl)">
                浏览
              </button>
            </div>
          </div>

          <div v-if="expandedClassicUrl === src.bookSourceUrl" class="cc-cats">
            <span v-if="loadingCats" class="cats-loading">正在解析分类...</span>
            <button
              v-for="(cat, idx) in linkCategories"
              :key="idx"
              class="lc-chip"
              @click="openClassicCategory(src.bookSourceUrl, cat)"
            >
              {{ cat.title }}
            </button>
          </div>
        </div>
      </div>
    </template>

    <!-- 可搜索书源选择器（SourceSelectDialog 1:1） -->
    <GlassDialog v-model:open="sourcePickerOpen" title="选择发现书源" width="520px">
      <input
        v-model="sourceFilter"
        class="lc-input"
        placeholder="搜索书源名或分组..."
        style="margin-bottom: 10px"
        autofocus
      />
      <div class="sp-list lc-scroll">
        <button
          v-for="src in filteredSources"
          :key="src.bookSourceUrl"
          class="sp-row lc-surface"
          :class="{ active: src.bookSourceUrl === selectedSourceUrl }"
          @click="pickSourceFromDialog(src.bookSourceUrl)"
        >
          <div class="sp-meta">
            <div class="sp-name">{{ src.bookSourceName }}</div>
            <div v-if="src.bookSourceGroup" class="sp-grp">{{ src.bookSourceGroup }}</div>
          </div>
          <Check v-if="src.bookSourceUrl === selectedSourceUrl" :size="16" />
        </button>
        <div v-if="!filteredSources.length" class="lc-empty" style="padding: 24px">无匹配发现书源</div>
      </div>
      <template #footer>
        <button class="lc-btn" @click="sourcePickerOpen = false">关闭</button>
      </template>
    </GlassDialog>

    <SourceLoginDialog
      v-model:open="loginDialogOpen"
      :source="loginTargetSource"
      @refresh-explore="selectedSourceUrl && selectSource(selectedSourceUrl)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Check, ChevronDown, Compass, KeyRound, MoreVertical, Search } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { BookSource, SearchResultBook } from '../../shared/types';
import type { ExploreCategoryDto } from '../../shared/ipcApi';
import BookCover from '@/components/BookCover.vue';
import GlassDialog from '@/components/GlassDialog.vue';
import SourceLoginDialog from '@/components/SourceLoginDialog.vue';

const store = useAppStore();
const sourceFilter = ref('');
const selectedSourceUrl = ref('');
const expandedClassicUrl = ref('');
const categories = ref<ExploreCategoryDto[]>([]);
const exploreForm = reactive<Record<string, string>>({});
const selectedCatUrl = ref('');
const books = ref<SearchResultBook[]>([]);
const loadingCats = ref(false);
const loading = ref(false);
const page = ref(1);
const catsExpanded = ref(false);
const moreMenuOpen = ref(false);
const sourcePickerOpen = ref(false);
const loginDialogOpen = ref(false);
const loginTargetSource = ref<BookSource | null>(null);

const filteredSources = computed(() => {
  const q = sourceFilter.value.trim().toLowerCase();
  return store.bookSources.filter(
    (s) =>
      s.enabled &&
      s.enabledExplore &&
      s.exploreUrl &&
      (!q ||
        s.bookSourceName.toLowerCase().includes(q) ||
        (s.bookSourceGroup || '').toLowerCase().includes(q)),
  );
});

const currentSource = computed(
  () => store.bookSources.find((s) => s.bookSourceUrl === selectedSourceUrl.value) || null,
);

const interactiveControls = computed(() =>
  categories.value.filter((c) => c.type === 'select' || c.type === 'text' || c.type === 'button'),
);

const linkCategories = computed(() =>
  categories.value.filter((c) => !c.type || c.type === 'link'),
);

const layoutLabel = computed(() => {
  const l = store.settings.discoverLayout || 'grid3';
  if (l === 'list') return '列表';
  if (l === 'grid2') return '2 列';
  return '3 列';
});

function cleanViewName(vn?: string) {
  if (!vn) return '';
  return vn.replace(/^'|'$/g, '');
}

function openSourceLogin(src: BookSource) {
  loginTargetSource.value = src;
  loginDialogOpen.value = true;
}

function searchCurrentSource() {
  store.openSearch('');
}

function cycleDiscoverLayout() {
  moreMenuOpen.value = false;
  const order = ['list', 'grid2', 'grid3'] as const;
  const cur = store.settings.discoverLayout || 'grid3';
  const next = order[(order.indexOf(cur) + 1) % order.length];
  void store.saveSettings({ discoverLayout: next });
}

function toggleDiscoverMode() {
  moreMenuOpen.value = false;
  const next = store.settings.discoverMode === 'classic' ? 'modern' : 'classic';
  void store.saveSettings({ discoverMode: next });
}

async function pickSourceFromDialog(url: string) {
  sourcePickerOpen.value = false;
  await selectSource(url);
}

async function selectSource(url: string) {
  selectedSourceUrl.value = url;
  loadingCats.value = true;
  books.value = [];
  catsExpanded.value = false;
  try {
    categories.value = await window.legado.getExploreCategories(url);
    for (const c of categories.value) {
      if (c.type === 'select' || c.type === 'text') {
        exploreForm[c.title] = c.default ?? c.chars?.[0] ?? '';
      }
    }
    const candidateLinks = categories.value.filter(
      (c) => (!c.type || c.type === 'link') && c.url && !c.url.includes('{{java.'),
    );
    const firstLink = candidateLinks[0];
    if (firstLink) {
      await selectCategory(firstLink.url);
      // 若首个默认分类为空（如未同步云端书架的「晴天书架」），自动回退到首个非书架推荐分类，避免切换漫画/听书后首屏空白
      if (books.value.length === 0 && candidateLinks.length > 1) {
        const fallbackLink = candidateLinks.find(
          (c, idx) => idx > 0 && !/书架|历史|收藏|我的/.test(c.title),
        );
        if (fallbackLink) {
          await selectCategory(fallbackLink.url);
        }
      }
    }
  } catch (e) {
    store.toast(`加载发现分类失败: ${(e as Error).message}`, 'error');
    categories.value = [];
  } finally {
    loadingCats.value = false;
  }
}

async function toggleClassicSource(url: string) {
  if (expandedClassicUrl.value === url) {
    expandedClassicUrl.value = '';
    return;
  }
  expandedClassicUrl.value = url;
  selectedSourceUrl.value = url;
  loadingCats.value = true;
  try {
    categories.value = await window.legado.getExploreCategories(url);
  } finally {
    loadingCats.value = false;
  }
}

async function openClassicInModern(url: string) {
  await store.saveSettings({ discoverMode: 'modern' });
  await selectSource(url);
}

async function openClassicCategory(url: string, cat: ExploreCategoryDto) {
  await store.saveSettings({ discoverMode: 'modern' });
  selectedSourceUrl.value = url;
  await onCategoryClick(cat);
}

async function onExploreSelectChange(cat: ExploreCategoryDto, val: string) {
  exploreForm[cat.title] = val;
  if (cat.action) await runExploreAction(cat.action);
}

async function runExploreAction(actionJs: string) {
  if (!selectedSourceUrl.value || !actionJs) return;
  try {
    const res = await window.legado.runSourceLoginAction(
      selectedSourceUrl.value,
      actionJs,
      { ...exploreForm },
      false,
    );
    if (!res.ok) {
      store.toast(`执行失败: ${res.error}`, 'error');
      return;
    }
    if (res.openSearchKey) {
      store.openSearch(res.openSearchKey);
      return;
    }
    if (res.refreshExplore) {
      await selectSource(selectedSourceUrl.value);
    }
  } catch (e) {
    store.toast((e as Error).message, 'error');
  }
}

async function onCategoryClick(cat: ExploreCategoryDto) {
  const url = (cat.url || '').trim();
  const jsLinkMatch = url.match(/^\{\{([\s\S]+)\}\}$/);
  if (jsLinkMatch) {
    await runExploreAction(jsLinkMatch[1]);
    return;
  }
  await selectCategory(url);
}

async function selectCategory(catUrl: string) {
  selectedCatUrl.value = catUrl;
  page.value = 1;
  await fetchPage();
}

async function changePage(nextPage: number) {
  page.value = Math.max(1, nextPage);
  await fetchPage();
}

async function fetchPage() {
  if (!selectedSourceUrl.value || !selectedCatUrl.value) return;
  loading.value = true;
  try {
    books.value = await window.legado.fetchExploreBooks(
      selectedSourceUrl.value,
      selectedCatUrl.value,
      page.value,
    );
  } catch (e) {
    store.toast(`加载发现页失败: ${(e as Error).message}`, 'error');
    books.value = [];
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (filteredSources.value.length > 0 && !selectedSourceUrl.value) {
    void selectSource(filteredSources.value[0].bookSourceUrl);
  }
});
</script>

<style scoped>
.discover-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 18px 84px;
}

.mod-topbar {
  position: relative;
  z-index: 40;
  padding: 8px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}

.mod-source-trigger {
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 17px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 10px;
  cursor: pointer;
}

.mod-source-trigger:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.mst-name {
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mod-tb-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.disc-menu {
  position: absolute;
  right: 12px;
  top: 52px;
  min-width: 184px;
  padding: 6px;
  z-index: 80;
  background: rgba(var(--lc-surface-rgb), 0.96);
  box-shadow: var(--lc-shadow-md);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dm-item {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 12px;
  border-radius: 9px;
  font-size: 13px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
}

.dm-item:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.dm-sub {
  font-size: 11.5px;
  color: var(--lc-text-muted);
}

.cats-bar {
  position: relative;
  z-index: 10;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.cats-loading {
  font-size: 12.5px;
  color: var(--lc-text-muted);
}

.exp-ctrl-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.exp-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.exp-ctrl-label {
  color: var(--lc-text-secondary);
  white-space: nowrap;
}

.exp-select {
  width: auto;
  min-width: 110px;
  padding: 5px 8px;
}

.exp-input {
  width: 180px;
  padding: 5px 10px;
}

.cat-pills-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  max-height: 74px;
  overflow: hidden;
}

.cat-pills-wrap.expanded {
  max-height: 240px;
  overflow-y: auto;
}

.exp-sec-chip {
  font-size: 12px;
  font-weight: 700;
  color: var(--lc-accent);
  padding: 5px 8px;
}

.cats-toggle-btn {
  align-self: center;
  border: none;
  background: transparent;
  color: var(--lc-accent);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 10px;
}

.disc-body {
  flex: 1;
  min-height: 0;
}

.disc-books.layout-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.disc-books.layout-list .disc-book {
  display: flex;
  gap: 14px;
  padding: 12px;
  align-items: flex-start;
}

.disc-books.layout-grid2 {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 14px;
}

.disc-books.layout-grid3 {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(146px, 1fr));
  gap: 16px;
}

.disc-books.layout-grid2 .disc-book,
.disc-books.layout-grid3 .disc-book {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
}

.disc-book {
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.disc-book:hover {
  transform: translateY(-2px);
  border-color: var(--lc-accent);
}

.db-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.db-title {
  font-size: 13.5px;
  font-weight: 700;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.db-sub {
  font-size: 12px;
  color: var(--lc-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.db-intro {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.disc-pager {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 14px;
  padding: 18px 0 8px;
  font-size: 13px;
}

.classic-list {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.classic-card {
  padding: 12px 14px;
}

.cc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
}

.cc-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.cc-ops {
  display: flex;
  gap: 4px;
}

.cc-cats {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--lc-border);
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.sp-list {
  max-height: 54vh;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sp-row {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  text-align: left;
  cursor: pointer;
}

.sp-row.active {
  border-color: var(--lc-accent);
  color: var(--lc-accent);
}

.sp-name {
  font-size: 13.5px;
  font-weight: 700;
}

.sp-grp {
  font-size: 11.5px;
  color: var(--lc-text-muted);
  margin-top: 2px;
}
</style>
