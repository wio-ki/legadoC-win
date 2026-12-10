<template>
  <div class="rss-shell">
    <!-- 子页面顶栏：返回「我的」+ 切换订阅阅读 / 订阅源管理（1:1 复刻 Android MyFragment → RssSourceActivity / RssActivity） -->
    <header class="sub-header lc-surface">
      <div class="sh-left">
        <button class="lc-icon-btn" title="返回" @click="store.closeSubPage()">
          <ArrowLeft :size="18" />
        </button>
        <h2>{{ mode === 'manage' ? '订阅源管理' : '订阅' }}</h2>
        <span class="lc-badge">
          {{
            mode === 'manage'
              ? `共 ${store.rssSources.length} 个 · 已启用 ${enabledRssSources.length}`
              : `已启用 ${enabledRssSources.length} 源 · 收藏 ${store.rssStars.length} 篇`
          }}
        </span>
      </div>

      <div class="sh-right">
        <template v-if="mode === 'manage'">
          <input
            v-model="sourceQuery"
            class="lc-input"
            style="width: 200px"
            placeholder="搜索订阅源名 / 分组 / 网址"
          />
          <button class="lc-btn sm" @click="openNewSourceDialog">
            <Plus :size="14" />
            <span>新增订阅源</span>
          </button>
          <button class="lc-btn sm primary" @click="store.pushSubPage('rss')">进入订阅页面</button>
        </template>
        <template v-else>
          <button class="lc-btn sm" @click="openNewSourceDialog">
            <Plus :size="14" />
            <span>新增</span>
          </button>
          <button class="lc-btn sm" @click="store.pushSubPage('rss_sources')">订阅源管理</button>
        </template>
      </div>
    </header>

    <!-- ==================== 模式 A：订阅源管理（对标 Android RssSourceActivity） ==================== -->
    <div v-if="mode === 'manage'" class="rss-manage-list lc-scroll">
      <div v-if="filteredManageSources.length === 0" class="lc-empty lc-surface" style="padding: 48px">
        <Rss :size="42" stroke-width="1.4" />
        <div>{{ store.rssSources.length === 0 ? '还没有订阅源，点击右上角「新增订阅源」添加 RSS / Atom 源' : '无匹配的订阅源' }}</div>
      </div>

      <div
        v-for="src in filteredManageSources"
        :key="src.sourceUrl"
        class="src-row lc-surface"
      >
        <input
          type="checkbox"
          :checked="src.enabled"
          title="启用 / 停用订阅源"
          @change="toggleSourceEnabled(src)"
        />
        <div class="src-info">
          <div class="src-name-line">
            <span class="src-name">{{ src.sourceName }}</span>
            <span v-if="src.sourceGroup" class="src-grp">{{ src.sourceGroup }}</span>
          </div>
          <div class="src-url">{{ src.sourceUrl }}</div>
        </div>
        <div class="src-ops">
          <button class="lc-btn sm" @click="openSourceAndRead(src)">浏览</button>
          <button class="lc-btn sm" @click="openEditSourceDialog(src)">编辑</button>
          <button class="lc-btn sm danger" @click="removeSource(src.sourceUrl)">删除</button>
        </div>
      </div>
    </div>

    <!-- ==================== 模式 B：进入订阅页面（文章流 + 收藏） ==================== -->
    <div v-else class="rss-page">
      <aside class="rss-sidebar lc-surface lc-scroll">
        <div class="rss-head">
          <h3>RSS 订阅</h3>
          <button class="lc-btn sm primary" @click="openNewSourceDialog">
            <Plus :size="14" />
            <span>新增</span>
          </button>
        </div>

        <button
          class="rss-item"
          :class="{ active: activeMode === 'stars' }"
          @click="selectStars"
        >
          <Star :size="15" />
          <span>收藏文章 ({{ store.rssStars.length }})</span>
        </button>

        <div class="rss-divider" />

        <div
          v-for="src in enabledRssSources"
          :key="src.sourceUrl"
          class="rss-item"
          :class="{ active: activeMode === src.sourceUrl }"
          @click="selectSource(src)"
        >
          <Rss :size="15" />
          <span class="rss-name">{{ src.sourceName }}</span>
          <button class="rss-del" title="删除订阅源" @click.stop="removeSource(src.sourceUrl)">×</button>
        </div>

        <div v-if="enabledRssSources.length === 0" class="rss-side-empty">
          暂无启用的订阅源
        </div>
      </aside>

      <section ref="rssMainRef" class="rss-main lc-surface lc-scroll" @scroll.passive="onRssScroll">
        <div v-if="activeRssSource" class="rss-main-bar">
          <strong class="rss-main-title">{{ activeRssSource.sourceName }}</strong>
          <button
            class="lc-btn sm"
            :disabled="loading"
            title="强制重新抓取当前订阅源"
            @click="selectSource(activeRssSource, true)"
          >
            <RefreshCw :size="13" :class="{ spin: loading }" />
            <span>刷新</span>
          </button>
        </div>
        <div v-if="loading" class="lc-empty">正在抓取订阅内容...</div>
        <div v-else-if="displayArticles.length === 0" class="lc-empty">
          <Rss :size="42" stroke-width="1.4" />
          <span>{{ activeMode === 'stars' ? '暂无收藏文章' : '选择或添加一个 RSS / Atom 订阅源' }}</span>
        </div>
        <div v-else class="article-list">
          <article
            v-for="art in displayArticles"
            :key="art.link"
            class="art-card lc-surface"
            @click="readingArticle = art"
          >
            <div class="art-body">
              <h4 class="art-title">{{ art.title }}</h4>
              <p class="art-desc">{{ art.description || art.link }}</p>
              <div class="art-meta">
                <span>{{ art.originName }}</span>
                <span v-if="art.pubDate">· {{ art.pubDate }}</span>
              </div>
            </div>
            <img v-if="art.image" :src="art.image" class="art-thumb" alt="" />
          </article>
        </div>
      </section>
    </div>

    <!-- 新增 / 编辑订阅源弹窗 -->
    <GlassDialog
      v-model:open="editDialogOpen"
      :title="editingSource ? '编辑 RSS 订阅源' : '添加 RSS 订阅源'"
      width="460px"
    >
      <div class="form-stack">
        <label>
          <span>订阅名称</span>
          <input v-model="draftName" class="lc-input" placeholder="如：少数派 / 阮一峰博客" />
        </label>
        <label>
          <span>订阅地址（RSS / Atom XML）</span>
          <input
            v-model="draftUrl"
            class="lc-input"
            :disabled="Boolean(editingSource)"
            placeholder="https://..."
          />
        </label>
        <label>
          <span>分组（可选）</span>
          <input v-model="draftGroup" class="lc-input" placeholder="如：科技、资讯、博客" />
        </label>
      </div>
      <template #footer>
        <button class="lc-btn" @click="editDialogOpen = false">取消</button>
        <button class="lc-btn primary" @click="saveSourceDialog">
          {{ editingSource ? '保存修改' : '添加' }}
        </button>
      </template>
    </GlassDialog>

    <!-- 文章阅读弹窗 -->
    <GlassDialog
      :open="Boolean(readingArticle)"
      :title="readingArticle?.title || ''"
      width="700px"
      @update:open="(v) => { if (!v) readingArticle = null; }"
    >
      <div v-if="readingArticle" class="art-reader">
        <div class="art-reader-meta">{{ readingArticle.originName }} · {{ readingArticle.pubDate }}</div>
        <img v-if="readingArticle.image" :src="readingArticle.image" class="art-reader-hero" alt="" />
        <div class="art-reader-content" v-html="sanitizedArticleHtml" />
      </div>
      <template #footer>
        <button v-if="readingArticle" class="lc-btn" @click="toggleStar(readingArticle)">
          {{ isStarred(readingArticle.link) ? '取消收藏' : '收藏' }}
        </button>
        <button v-if="readingArticle" class="lc-btn" @click="openInBuiltInBrowser(readingArticle)">
          内置阅读原文
        </button>
        <button v-if="readingArticle" class="lc-btn" @click="openLink(readingArticle.link)">
          外部浏览器打开
        </button>
        <button class="lc-btn primary" @click="readingArticle = null">关闭</button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { ArrowLeft, Plus, RefreshCw, Rss, Star } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import type { RssArticle, RssSource } from '../../shared/types';
import GlassDialog from '@/components/GlassDialog.vue';

const props = withDefaults(
  defineProps<{
    mode?: 'read' | 'manage';
  }>(),
  { mode: 'read' },
);

const store = useAppStore();
const rssMainRef = ref<HTMLElement | null>(null);
const activeMode = computed({
  get: () => store.rssSession.activeMode,
  set: (v: string) => {
    store.rssSession.activeMode = v;
  },
});
const loading = ref(false);
const sourceQuery = ref('');
const editDialogOpen = ref(false);
const editingSource = ref<RssSource | null>(null);
const draftName = ref('');
const draftUrl = ref('');
const draftGroup = ref('');
const readingArticle = ref<RssArticle | null>(null);
let rssFetchSeq = 0;

const enabledRssSources = computed(() =>
  store.rssSources.filter((s) => s.enabled !== false),
);

const filteredManageSources = computed(() => {
  const q = sourceQuery.value.trim().toLowerCase();
  if (!q) return store.rssSources;
  return store.rssSources.filter(
    (s) =>
      s.sourceName.toLowerCase().includes(q) ||
      s.sourceUrl.toLowerCase().includes(q) ||
      (s.sourceGroup || '').toLowerCase().includes(q),
  );
});

const activeRssSource = computed(
  () => enabledRssSources.value.find((s) => s.sourceUrl === activeMode.value) || null,
);

const displayArticles = computed(() => {
  if (activeMode.value === 'stars') return store.rssStars;
  return store.rssSession.articlesCache[activeMode.value]?.articles || [];
});

function saveRssScroll() {
  if (!rssMainRef.value) return;
  const top = rssMainRef.value.scrollTop;
  store.rssSession.scrollTop = top;
  if (activeMode.value !== 'stars') {
    const cached = store.rssSession.articlesCache[activeMode.value];
    if (cached) cached.scrollTop = top;
  }
}

function restoreRssScroll(targetTop?: number) {
  const top = targetTop ?? store.rssSession.scrollTop;
  void nextTick(() => {
    if (rssMainRef.value) rssMainRef.value.scrollTop = top;
    requestAnimationFrame(() => {
      if (rssMainRef.value) rssMainRef.value.scrollTop = top;
    });
  });
}

function onRssScroll(ev: Event) {
  const el = ev.target as HTMLElement | null;
  if (!el) return;
  store.rssSession.scrollTop = el.scrollTop;
  if (activeMode.value !== 'stars') {
    const cached = store.rssSession.articlesCache[activeMode.value];
    if (cached) cached.scrollTop = el.scrollTop;
  }
}

function selectStars() {
  saveRssScroll();
  activeMode.value = 'stars';
  loading.value = false;
  restoreRssScroll(0);
}

function isStarred(link: string) {
  return store.rssStars.some((a) => a.link === link);
}

async function selectSource(src: RssSource, force = false) {
  saveRssScroll();
  activeMode.value = src.sourceUrl;

  const cached = !force ? store.rssSession.articlesCache[src.sourceUrl] : undefined;
  if (cached) {
    rssFetchSeq++;
    loading.value = false;
    cached.ts = Date.now();
    restoreRssScroll(cached.scrollTop);
    return;
  }

  const mySeq = ++rssFetchSeq;
  loading.value = true;
  try {
    const fetched = await window.legado.fetchRssArticles(src.sourceUrl);
    store.rssSession.articlesCache[src.sourceUrl] = {
      articles: fetched,
      scrollTop: 0,
      ts: Date.now(),
    };
    if (mySeq !== rssFetchSeq) return;
    restoreRssScroll(0);
  } catch (e) {
    if (mySeq !== rssFetchSeq) return;
    store.toast(`抓取失败: ${(e as Error).message}`, 'error');
  } finally {
    if (mySeq === rssFetchSeq) {
      loading.value = false;
    }
  }
}

function openNewSourceDialog() {
  editingSource.value = null;
  draftName.value = '';
  draftUrl.value = '';
  draftGroup.value = '';
  editDialogOpen.value = true;
}

function openEditSourceDialog(src: RssSource) {
  editingSource.value = src;
  draftName.value = src.sourceName;
  draftUrl.value = src.sourceUrl;
  draftGroup.value = src.sourceGroup || '';
  editDialogOpen.value = true;
}

async function saveSourceDialog() {
  const url = draftUrl.value.trim();
  if (!url) return;
  const src: RssSource = editingSource.value
    ? {
        ...editingSource.value,
        sourceName: draftName.value.trim() || url,
        sourceGroup: draftGroup.value.trim() || undefined,
        lastUpdateTime: Date.now(),
      }
    : {
        sourceUrl: url,
        sourceName: draftName.value.trim() || url,
        sourceGroup: draftGroup.value.trim() || undefined,
        enabled: true,
        type: 0,
        customOrder: store.rssSources.length,
        lastUpdateTime: Date.now(),
      };
  store.rssSources = await window.legado.saveRssSources([src]);
  editDialogOpen.value = false;
  store.toast(editingSource.value ? '已更新订阅源' : '已添加订阅源', 'success');
  if (props.mode === 'read' && !editingSource.value) {
    void selectSource(src, true);
  }
}

async function toggleSourceEnabled(src: RssSource) {
  store.rssSources = await window.legado.saveRssSources([{ ...src, enabled: !src.enabled }]);
}

function openSourceAndRead(src: RssSource) {
  store.pushSubPage('rss');
  void selectSource(src, false);
}

async function removeSource(url: string) {
  store.rssSources = await window.legado.deleteRssSource(url);
  delete store.rssSession.articlesCache[url];
  if (activeMode.value === url) activeMode.value = 'stars';
}

async function toggleStar(art: RssArticle) {
  store.rssStars = await window.legado.toggleRssStar(art);
  store.toast(isStarred(art.link) ? '已收藏文章' : '已取消收藏');
}

const sanitizedArticleHtml = computed(() => {
  const raw = readingArticle.value?.content || readingArticle.value?.description || '';
  if (!raw) return '';
  if (!/<[a-z][\s\S]*>/i.test(raw)) {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>');
  }
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
});

function openInBuiltInBrowser(art: RssArticle) {
  if (!art.link) return;
  void window.legado.openSourceLoginBrowser(art.link, art.title || '订阅原文');
}

function openLink(url: string) {
  window.legado.openExternal(url);
}

onMounted(() => {
  if (activeMode.value !== 'stars' && !activeRssSource.value) {
    activeMode.value = 'stars';
  }
  const targetScroll =
    activeMode.value !== 'stars'
      ? store.rssSession.articlesCache[activeMode.value]?.scrollTop ?? store.rssSession.scrollTop
      : store.rssSession.scrollTop;
  if (targetScroll > 0) restoreRssScroll(targetScroll);
});

onBeforeUnmount(() => {
  saveRssScroll();
  rssFetchSeq++;
});
</script>

<style scoped>
.rss-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 18px 18px;
}

.sub-header {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

.sh-left,
.sh-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sh-left h2 {
  margin: 0;
  font-size: 16px;
}

.rss-manage-list {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 4px;
}

.src-row {
  padding: 11px 14px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.src-info {
  flex: 1;
  min-width: 0;
}

.src-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.src-name {
  font-weight: 700;
  font-size: 14px;
}

.src-grp {
  font-size: 11.5px;
  color: var(--lc-accent);
  background: var(--lc-accent-soft);
  padding: 1px 7px;
  border-radius: 999px;
}

.src-url {
  margin-top: 3px;
  font-size: 12px;
  color: var(--lc-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.src-ops {
  display: flex;
  align-items: center;
  gap: 6px;
}

.rss-page {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 12px;
}

.rss-sidebar {
  width: 240px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rss-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.rss-head h3 {
  margin: 0;
  font-size: 15px;
}

.rss-side-empty {
  padding: 14px 8px;
  font-size: 12px;
  color: var(--lc-text-muted);
  text-align: center;
}

.rss-item {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 10px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 13px;
}

.rss-item:hover {
  background: var(--lc-accent-soft);
}

.rss-item.active {
  background: var(--lc-accent);
  color: #fff;
}

.rss-name {
  flex: 1;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rss-del {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.65;
  cursor: pointer;
  font-size: 15px;
}

.rss-divider {
  height: 1px;
  background: var(--lc-border);
  margin: 4px 0;
}

.rss-main {
  flex: 1;
  padding: 14px;
}

.rss-main-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 10px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--lc-border);
}

.rss-main-title {
  font-size: 14.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.article-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.art-card {
  padding: 12px 14px;
  display: flex;
  gap: 14px;
  cursor: pointer;
}

.art-card:hover {
  border-color: var(--lc-accent);
}

.art-body {
  flex: 1;
  min-width: 0;
}

.art-title {
  margin: 0 0 6px;
  font-size: 14.5px;
}

.art-desc {
  margin: 0 0 6px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.art-meta {
  font-size: 11.5px;
  color: var(--lc-text-muted);
}

.art-thumb {
  width: 96px;
  height: 68px;
  object-fit: cover;
  border-radius: 8px;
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
}

.art-reader-meta {
  font-size: 12px;
  color: var(--lc-text-muted);
  margin-bottom: 12px;
}

.art-reader-hero {
  width: 100%;
  max-height: 280px;
  object-fit: cover;
  border-radius: 10px;
  margin-bottom: 12px;
}

.art-reader-content {
  font-size: 14.5px;
  line-height: 1.75;
  color: var(--lc-text);
  word-break: break-word;
}

.art-reader-content :deep(img) {
  max-width: 100%;
  border-radius: 8px;
  margin: 8px 0;
}
</style>
