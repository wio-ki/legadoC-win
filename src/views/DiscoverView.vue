<template>
  <div class="discover-page">
    <aside class="disc-sidebar lc-surface lc-scroll">
      <div class="disc-sb-head">
        <input v-model="sourceFilter" class="lc-input" placeholder="筛选发现书源..." />
      </div>
      <div v-if="filteredSources.length === 0" class="lc-empty" style="padding: 28px 12px">
        <span>暂无启用发现的书源</span>
        <button class="lc-btn sm primary" @click="store.subPage = 'sources'">去导入书源</button>
      </div>
      <div
        v-for="src in filteredSources"
        :key="src.bookSourceUrl"
        class="disc-src-row"
        :class="{ active: selectedSourceUrl === src.bookSourceUrl }"
        @click="selectSource(src.bookSourceUrl)"
      >
        <div class="src-info">
          <span class="src-name">{{ src.bookSourceName }}</span>
          <span v-if="src.bookSourceGroup" class="src-grp">{{ src.bookSourceGroup }}</span>
        </div>
        <div class="src-quick-ops">
          <button
            v-if="src.loginUrl || src.loginUi"
            class="mini-op-btn"
            title="书源登录 / 设置"
            @click.stop="openSourceLogin(src)"
          >
            登录
          </button>
          <button class="mini-op-btn" title="刷新发现页" @click.stop="selectSource(src.bookSourceUrl)">
            刷新
          </button>
        </div>
      </div>
    </aside>

    <section class="disc-main lc-surface">
      <!-- 交互式发现控件 + 分类按钮区（完全支持光遇聚合等动态 exploreUrl 的 select/text/button/link） -->
      <div v-if="loadingCats" class="cats-loading">正在解析书源发现页配置...</div>
      <div v-else-if="categories.length > 0" class="disc-cats-flex">
        <template v-for="(cat, idx) in categories" :key="`${cat.title}_${idx}`">
          <!-- 下拉筛选 select -->
          <label
            v-if="cat.type === 'select'"
            class="exp-ctrl"
            :style="catFlexStyle(cat)"
          >
            <span class="exp-ctrl-label">{{ cat.title }}</span>
            <select
              :value="exploreForm[cat.title] ?? cat.default ?? cat.chars?.[0] ?? ''"
              class="lc-select exp-select"
              @change="onExploreSelectChange(cat, ($event.target as HTMLSelectElement).value)"
            >
              <option v-for="c in cat.chars || []" :key="c" :value="c">{{ c }}</option>
            </select>
          </label>

          <!-- 文本输入 text -->
          <input
            v-else-if="cat.type === 'text'"
            v-model="exploreForm[cat.title]"
            class="lc-input exp-input"
            :style="catFlexStyle(cat)"
            :placeholder="cleanViewName(cat.viewName) || cat.title"
            @change="cat.action && runExploreAction(cat.action)"
          />

          <!-- 动作按钮 button -->
          <button
            v-else-if="cat.type === 'button'"
            class="lc-btn sm"
            :style="catFlexStyle(cat)"
            @click="cat.action && runExploreAction(cat.action)"
          >
            {{ cat.title }}
          </button>

          <!-- 分组标题（无 url） -->
          <div v-else-if="!cat.url" class="exp-section-title">{{ cat.title }}</div>

          <!-- 普通分类 / JS 链接按钮 -->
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

      <div class="disc-body lc-scroll">
        <div v-if="loading" class="lc-empty">正在加载发现书籍...</div>
        <div v-else-if="books.length === 0" class="lc-empty">
          <Compass :size="40" stroke-width="1.4" />
          <span>请选择左侧书源与上方分类浏览</span>
        </div>
        <div v-else class="disc-grid">
          <div v-for="b in books" :key="b.bookUrl" class="disc-book lc-surface" @click="openPreview(b)">
            <BookCover compact :name="b.name" :author="b.author" :cover-url="b.coverUrl" :media-type="b.mediaType" />
            <div class="db-meta">
              <div class="db-title">{{ b.name }}</div>
              <div class="db-sub">{{ b.author || '未知作者' }} · {{ b.kind || b.originName }}</div>
              <div class="db-intro">{{ b.intro || b.latestChapterTitle || '点击查看详情并加入书架' }}</div>
            </div>
          </div>
        </div>

        <div v-if="books.length > 0" class="disc-pager">
          <button class="lc-btn sm" :disabled="page <= 1" @click="changePage(page - 1)">上一页</button>
          <span>第 {{ page }} 页</span>
          <button class="lc-btn sm" @click="changePage(page + 1)">下一页</button>
        </div>
      </div>
    </section>

    <SourceLoginDialog
      v-model:open="loginDialogOpen"
      :source="loginTargetSource"
      @refresh-explore="selectedSourceUrl && selectSource(selectedSourceUrl)"
    />

    <GlassDialog v-model:open="previewOpen" :title="previewBook?.name || '书籍预览'" width="500px">
      <div v-if="previewBook" class="prev-box">
        <div class="prev-top">
          <BookCover style="width: 96px" :name="previewBook.name" :author="previewBook.author" :cover-url="previewBook.coverUrl" />
          <div class="prev-info">
            <div><strong>作者：</strong>{{ previewBook.author || '未知' }}</div>
            <div><strong>书源：</strong>{{ previewBook.originName }}</div>
            <div><strong>分类：</strong>{{ previewBook.kind || '未标注' }}</div>
            <div><strong>最新：</strong>{{ previewBook.latestChapterTitle || '未知' }}</div>
          </div>
        </div>
        <p class="prev-intro">{{ previewBook.intro || '暂无简介' }}</p>
      </div>
      <template #footer>
        <button class="lc-btn" @click="previewOpen = false">取消</button>
        <button v-if="previewBook" class="lc-btn" @click="addToShelf(previewBook, false)">加入书架</button>
        <button v-if="previewBook" class="lc-btn primary" @click="addToShelf(previewBook, true)">
          立即阅读
        </button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { Compass } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { BookSource, SearchResultBook } from '../../shared/types';
import type { ExploreCategoryDto } from '../../shared/ipcApi';
import BookCover from '@/components/BookCover.vue';
import GlassDialog from '@/components/GlassDialog.vue';
import SourceLoginDialog from '@/components/SourceLoginDialog.vue';

const store = useAppStore();
const sourceFilter = ref('');
const selectedSourceUrl = ref('');
const categories = ref<ExploreCategoryDto[]>([]);
const exploreForm = reactive<Record<string, string>>({});
const selectedCatUrl = ref('');
const books = ref<SearchResultBook[]>([]);
const loadingCats = ref(false);
const loading = ref(false);
const page = ref(1);
const previewOpen = ref(false);
const previewBook = ref<SearchResultBook | null>(null);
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

function cleanViewName(vn?: string) {
  if (!vn) return '';
  return vn.replace(/^'|'$/g, '');
}

function catFlexStyle(cat: ExploreCategoryDto): Record<string, string> {
  const pct = cat.style?.layout_flexBasisPercent;
  if (pct && pct >= 0.85) return { flex: '1 1 220px' };
  if (pct && pct >= 0.35) return { flex: '0 1 180px' };
  return { flex: '0 1 130px' };
}

function openSourceLogin(src: BookSource) {
  loginTargetSource.value = src;
  loginDialogOpen.value = true;
}

async function selectSource(url: string) {
  selectedSourceUrl.value = url;
  loadingCats.value = true;
  books.value = [];
  try {
    categories.value = await window.legado.getExploreCategories(url);
    for (const c of categories.value) {
      if (c.type === 'select' || c.type === 'text') {
        exploreForm[c.title] = c.default ?? c.chars?.[0] ?? '';
      }
    }
    const firstLink = categories.value.find(
      (c) => (!c.type || c.type === 'link') && c.url && !c.url.includes('{{java.'),
    );
    if (firstLink) {
      await selectCategory(firstLink.url);
    }
  } catch (e) {
    store.toast(`加载发现分类失败: ${(e as Error).message}`, 'error');
    categories.value = [];
  } finally {
    loadingCats.value = false;
  }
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
  // Handle inline JS action links like `{{java.startBrowser("https://fanqienovel.com/", "番茄登录");}}`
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

function openPreview(b: SearchResultBook) {
  previewBook.value = b;
  previewOpen.value = true;
}

async function addToShelf(b: SearchResultBook, openNow: boolean) {
  await window.legado.saveBook({
    bookUrl: b.bookUrl,
    tocUrl: b.tocUrl || '',
    origin: b.origin,
    originName: b.originName,
    name: b.name,
    author: b.author,
    kind: b.kind,
    coverUrl: b.coverUrl,
    intro: b.intro,
    type: b.type,
    mediaType: b.mediaType,
    group: 0,
    latestChapterTitle: b.latestChapterTitle,
    latestChapterTime: Date.now(),
    lastCheckTime: Date.now(),
    lastCheckCount: 0,
    totalChapterNum: 0,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: Date.now(),
    wordCount: b.wordCount,
    canUpdate: true,
    order: 0,
    originOrder: 0,
  });
  await store.reloadBooks();
  previewOpen.value = false;
  store.toast(`《${b.name}》已加入书架`, 'success');
  if (openNow) store.openReader(b.bookUrl);
}

onMounted(() => {
  if (filteredSources.value.length > 0 && !selectedSourceUrl.value) {
    selectSource(filteredSources.value[0].bookSourceUrl);
  }
});
</script>

<style scoped>
.discover-page {
  height: 100%;
  display: flex;
  gap: 12px;
  padding: 14px 18px 86px;
}

.disc-sidebar {
  width: 256px;
  flex-shrink: 0;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.disc-sb-head {
  margin-bottom: 6px;
}

.disc-src-row {
  padding: 9px 10px;
  border-radius: 9px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.disc-src-row:hover {
  background: var(--lc-accent-soft);
}

.disc-src-row.active {
  background: var(--lc-accent);
  color: #fff;
}

.src-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.src-name {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.src-grp {
  font-size: 11px;
  opacity: 0.72;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.src-quick-ops {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

.mini-op-btn {
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  border-radius: 6px;
  padding: 2px 6px;
  font-size: 11px;
  cursor: pointer;
  opacity: 0.85;
}

.mini-op-btn:hover {
  opacity: 1;
}

.disc-main {
  flex: 1;
  min-width: 0;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cats-loading {
  font-size: 13px;
  color: var(--lc-text-muted);
  padding: 8px 4px;
}

.disc-cats-flex {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
  max-height: 220px;
  overflow-y: auto;
  padding-bottom: 4px;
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
  font-weight: 600;
}

.exp-select,
.exp-input {
  height: 30px;
  padding: 3px 8px;
  font-size: 12.5px;
}

.exp-section-title {
  flex: 1 1 100%;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--lc-accent);
  padding-top: 6px;
}

.disc-body {
  flex: 1;
}

.disc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 12px;
}

.disc-book {
  padding: 10px;
  display: flex;
  gap: 12px;
  cursor: pointer;
}

.disc-book:hover {
  border-color: var(--lc-accent);
}

.db-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.db-title {
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.db-sub {
  font-size: 11.5px;
  color: var(--lc-text-muted);
}

.db-intro {
  font-size: 12px;
  color: var(--lc-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.disc-pager {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
  padding: 16px 0 4px;
  font-size: 13px;
}

.prev-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.prev-top {
  display: flex;
  gap: 14px;
}

.prev-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

.prev-intro {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--lc-text-secondary);
}
</style>
