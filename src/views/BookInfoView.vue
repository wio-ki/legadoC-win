<template>
  <div class="book-info-page">
    <!-- 顶部透明栏（1:1 复刻 BookInfoActivity / activity_book_info.xml） -->
    <header class="bi-topbar">
      <div class="bi-tb-left">
        <button class="lc-icon-btn" title="返回" @click="store.closeSubPage()">
          <ArrowLeft :size="20" />
        </button>
        <span class="bi-tb-title">书籍信息</span>
      </div>

      <div class="bi-tb-right">
        <button class="lc-icon-btn" title="编辑书籍信息" @click="openEditBook">
          <Pencil :size="18" />
        </button>
        <button class="lc-icon-btn" title="分享 / 复制信息" @click="shareBookInfo">
          <Share2 :size="18" />
        </button>
        <button class="lc-icon-btn" title="更多操作" @click.stop="moreOpen = !moreOpen">
          <MoreVertical :size="19" />
        </button>
      </div>

      <div v-if="moreOpen" class="bi-menu lc-surface" @click.stop>
        <button class="bi-menu-item" @click="doRefreshInfo">刷新详情与目录</button>
        <button v-if="!isLocal" class="bi-menu-item" @click="openLogin">登录书源</button>
        <button class="bi-menu-item" @click="toggleTop">
          <span>置顶书籍</span>
          <Check v-if="(book.order || 0) < 0" :size="15" />
        </button>
        <button class="bi-menu-item" @click="toggleCanUpdate">
          <span>允许更新</span>
          <Check v-if="book.canUpdate !== false" :size="15" />
        </button>
        <div class="bi-menu-sep" />
        <button v-if="!isLocal" class="bi-menu-item" @click="openSourceVarDialog">设置源变量</button>
        <button class="bi-menu-item" @click="openBookVarDialog">设置书籍变量</button>
        <button v-if="!isLocal" class="bi-menu-item" @click="copyText(book.bookUrl, '书籍 URL')">拷贝书籍 URL</button>
        <button v-if="!isLocal && book.tocUrl" class="bi-menu-item" @click="copyText(book.tocUrl, '目录 URL')">
          拷贝目录 URL
        </button>
        <div class="bi-menu-sep" />
        <button class="bi-menu-item" @click="exportBook('txt')">导出 TXT</button>
        <button class="bi-menu-item" @click="exportBook('zip')">导出离线包 (TXT-ZIP)</button>
        <button class="bi-menu-item" @click="clearCache">清理缓存</button>
        <button class="bi-menu-item" @click="moreOpen = false; store.pushSubPage('logs')">日志</button>
      </div>
    </header>

    <!-- 3 张堆叠 10dp 玻璃卡片（1:1 复刻 activity_book_info.xml） -->
    <div ref="biScrollRef" class="bi-scroll lc-scroll" @click="moreOpen = false" @scroll.passive="onBiScroll">
      <div class="bi-container">
        <!-- 卡片 1：封面 + 书名 / 作者 / 最新 / 阅读时长 / LabelsBar -->
        <section class="bi-card lc-surface">
          <div class="bi-hero">
            <div class="bi-cover-wrap" title="单击修改封面，右键预览大图" @click="openEditBook" @contextmenu.prevent="coverPreviewOpen = true">
              <BookCover
                :name="book.name"
                :author="book.author"
                :cover-url="book.customCoverUrl || book.coverUrl"
                :media-type="book.mediaType"
                :is-local="isLocal"
              />
            </div>

            <div class="bi-meta">
              <h1 class="bi-name">{{ book.name }}</h1>
              <div class="bi-line">作者：{{ book.author || '未知' }}</div>
              <div class="bi-line">最新：{{ book.latestChapterTitle || chapters[chapters.length - 1]?.title || '暂无' }}</div>
              <div class="bi-line">阅读时长：{{ readDurationText }}</div>
              <div v-if="labels.length" class="bi-labels">
                <span v-for="lb in labels" :key="lb" class="bi-tag">{{ lb }}</span>
              </div>
            </div>
          </div>
        </section>

        <!-- 卡片 2：分组 + 来源（两行） -->
        <section class="bi-card lc-surface">
          <div class="bi-kv-row">
            <div class="bi-kv-text">
              <span class="bi-kv-k">分组：</span>
              <span class="bi-kv-v">{{ currentGroupName }}</span>
            </div>
            <button class="lc-btn sm" @click="groupPickerOpen = true">设置分组</button>
          </div>
          <div class="bi-kv-sep" />
          <div class="bi-kv-row">
            <div class="bi-kv-text">
              <span class="bi-kv-k">来源：</span>
              <span class="bi-kv-v">{{ book.originName || (isLocal ? '本地书籍' : '未知书源') }}</span>
              <span v-if="originCandidates.length > 1" class="lc-badge" style="margin-left: 6px">
                共 {{ originCandidates.length }} 源
              </span>
            </div>
            <button v-if="!isLocal" class="lc-btn sm" @click="openChangeSource">更换书源</button>
          </div>
        </section>

        <!-- 卡片 3：双胶囊 Tab（简介 / 目录） -->
        <section class="bi-card lc-surface bi-detail-card">
          <div class="bi-tabs">
            <button class="bi-tab" :class="{ active: detailTab === 'intro' }" @click="detailTab = 'intro'">
              简介
            </button>
            <button class="bi-tab" :class="{ active: detailTab === 'toc' }" @click="detailTab = 'toc'">
              目录 ({{ chapters.length || book.totalChapterNum || 0 }})
            </button>
          </div>

          <div v-if="detailTab === 'intro'" class="bi-intro-body">
            <div v-if="introActionButtons.length" class="bi-intro-actions">
              <button
                v-for="(btn, idx) in introActionButtons"
                :key="idx"
                class="lc-btn sm primary"
                @click="runIntroAction(btn.action)"
              >
                {{ btn.label }}
              </button>
            </div>
            <p class="bi-intro-text">{{ cleanIntroText || '暂无书籍简介' }}</p>
            <div v-if="loadingInfo" class="bi-loading-tip">正在同步最新详情与目录...</div>
          </div>

          <div v-else class="bi-toc-body">
            <div class="bi-toc-tools">
              <span class="bi-toc-stat">
                共 {{ chapters.length }} 章 · 当前第 {{ (book.durChapterIndex || 0) + 1 }} 章
              </span>
              <div class="bi-toc-btns">
                <button class="lc-btn sm" @click="tocReversed = !tocReversed">
                  {{ tocReversed ? '倒序' : '正序' }}
                </button>
                <button v-if="!isLocal" class="lc-btn sm" :disabled="loadingToc" @click="refreshToc">
                  {{ loadingToc ? '刷新中...' : '刷新目录' }}
                </button>
              </div>
            </div>

            <div v-if="loadingToc && !chapters.length" class="lc-empty" style="padding: 28px">
              正在获取目录...
            </div>
            <div v-else-if="!chapters.length" class="lc-empty" style="padding: 28px">
              暂无目录，点击「刷新目录」或直接点击底部「阅读」加载
            </div>
            <div v-else ref="tocListRef" class="bi-toc-list lc-scroll" @scroll.passive="onTocScroll">
              <button
                v-for="ch in displayedChapters"
                :key="ch.index"
                class="bi-toc-row"
                :class="{ active: ch.index === (book.durChapterIndex || 0) }"
                @click="startReadingAt(ch.index)"
              >
                <span class="bi-toc-title">{{ ch.title }}</span>
                <span v-if="ch.isVip" class="bi-toc-vip">VIP</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- 底部固定双按钮（左：放入书架 / 删除书籍；右主按钮：阅读） -->
    <footer class="bi-bottom-bar lc-surface">
      <div class="bi-bottom-inner">
        <button
          v-if="inShelf"
          class="bi-bot-btn danger"
          @click="removeFromShelf"
        >
          <Trash2 :size="17" />
          <span>删除书籍</span>
        </button>
        <button
          v-else
          class="bi-bot-btn"
          @click="addToShelfOnly"
        >
          <BookmarkPlus :size="17" />
          <span>放入书架</span>
        </button>

        <button class="bi-bot-btn primary" @click="startReadingAt(book.durChapterIndex || 0)">
          <BookOpen :size="17" />
          <span>{{ primaryActionLabel }}</span>
        </button>
      </div>
    </footer>

    <!-- 设置分组弹窗（支持多选同时加入多个分组 + 弹窗内直接新增根目录/子目录） -->
    <GlassDialog
      v-model:open="groupPickerOpen"
      title="设置分组"
      width="440px"
      @update:open="(v) => { if (!v) newDirFormOpen = false; }"
    >
      <div class="grp-hint">支持多选：一本书/短剧可同时加入多个分组目录</div>
      <div class="grp-list lc-scroll">
        <button
          class="grp-row lc-surface"
          :class="{ active: bookGroupIds.length === 0 }"
          @click="clearBookGroups"
        >
          <span>未分组</span>
          <Check v-if="bookGroupIds.length === 0" :size="16" />
        </button>
        <button
          v-for="g in customGroupOptions"
          :key="g.groupId"
          class="grp-row lc-surface"
          :class="{ active: bookGroupIds.includes(g.groupId) }"
          @click="toggleBookGroup(g.groupId)"
        >
          <span class="grp-row-label">
            <Folder :size="14" />
            <span>{{ g.groupName }}</span>
          </span>
          <Check v-if="bookGroupIds.includes(g.groupId)" :size="16" />
        </button>
      </div>

      <!-- 内嵌新增目录/子目录表单 -->
      <div v-if="newDirFormOpen" class="new-dir-box lc-surface">
        <div class="new-dir-head">
          <strong>新增目录 / 子目录</strong>
          <button class="lc-btn sm ghost" @click="newDirFormOpen = false">收起</button>
        </div>
        <label class="new-dir-field">
          <span>目录名称</span>
          <input
            v-model="newDirName"
            class="lc-input"
            placeholder="如：武侠、金庸、甜文..."
            autofocus
            @keydown.enter="createAndAssignGroupDir"
          />
        </label>
        <label class="new-dir-field">
          <span>上级目录</span>
          <select v-model.number="newDirParentId" class="lc-select">
            <option :value="0">已有分组（根目录）</option>
            <option
              v-for="g in customGroupOptions"
              :key="g.groupId"
              :value="g.groupId"
            >
              {{ g.groupName }}
            </option>
          </select>
        </label>
        <div class="new-dir-actions">
          <button
            class="lc-btn sm primary"
            :disabled="!newDirName.trim()"
            @click="createAndAssignGroupDir"
          >
            创建并加入此目录
          </button>
        </div>
      </div>

      <template #footer>
        <button class="lc-btn" @click="openInlineNewDir">
          <FolderPlus :size="15" />
          <span>新增目录</span>
        </button>
        <button class="lc-btn primary" @click="groupPickerOpen = false">完成</button>
      </template>
    </GlassDialog>

    <!-- 更换书源弹窗 -->
    <GlassDialog v-model:open="changeSourceOpen" title="更换书源" width="580px">
      <div v-if="searchingOrigins" class="lc-empty">正在搜索可用书源...</div>
      <div v-else-if="!originCandidates.length" class="lc-empty">未找到其他书源</div>
      <div v-else class="grp-list">
        <button
          v-for="cand in originCandidates"
          :key="cand.origin + cand.bookUrl"
          class="grp-row lc-surface"
          :class="{ active: cand.bookUrl === book.bookUrl && cand.origin === book.origin }"
          @click="switchOrigin(cand)"
        >
          <div style="text-align: left">
            <div style="font-weight: 700; font-size: 13.5px">{{ cand.originName }}</div>
            <div style="font-size: 12px; color: var(--lc-text-secondary)">
              {{ cand.latestChapterTitle || '未知最新章' }} · {{ cand.author || book.author }}
            </div>
          </div>
          <Check v-if="cand.bookUrl === book.bookUrl && cand.origin === book.origin" :size="16" />
        </button>
      </div>
      <template #footer>
        <button class="lc-btn" @click="searchMoreOrigins">全书源搜同名</button>
        <button class="lc-btn" @click="changeSourceOpen = false">关闭</button>
      </template>
    </GlassDialog>

    <!-- 编辑书籍信息弹窗 -->
    <GlassDialog v-model:open="editOpen" title="编辑书籍信息" width="520px">
      <div class="edit-form">
        <label>
          <span>书名</span>
          <input v-model="editForm.name" class="lc-input" />
        </label>
        <label>
          <span>作者</span>
          <input v-model="editForm.author" class="lc-input" />
        </label>
        <label>
          <span>自定义封面 URL</span>
          <input v-model="editForm.customCoverUrl" class="lc-input" placeholder="留空使用书源封面" />
        </label>
        <label>
          <span>简介</span>
          <textarea v-model="editForm.customIntro" class="lc-textarea" rows="5" />
        </label>
      </div>
      <template #footer>
        <button class="lc-btn" @click="editOpen = false">取消</button>
        <button class="lc-btn primary" @click="saveBookEdit">保存</button>
      </template>
    </GlassDialog>

    <!-- 变量设置弹窗 -->
    <GlassDialog v-model:open="varDialogOpen" :title="varDialogMode === 'source' ? '设置源变量' : '设置书籍变量'" width="460px">
      <textarea v-model="varInput" class="lc-textarea" rows="5" placeholder="输入 JSON 或文本变量..." />
      <template #footer>
        <button class="lc-btn" @click="varDialogOpen = false">取消</button>
        <button class="lc-btn primary" @click="saveVariable">保存</button>
      </template>
    </GlassDialog>

    <!-- 封面大图预览 -->
    <div v-if="coverPreviewOpen" class="cover-lightbox" @click="coverPreviewOpen = false">
      <img
        v-if="book.customCoverUrl || book.coverUrl"
        :src="book.customCoverUrl || book.coverUrl"
        alt=""
        @click.stop
      />
      <div v-else class="lc-empty" style="color: #fff">暂无封面图片</div>
    </div>

    <SourceLoginDialog
      v-model:open="loginDialogOpen"
      :source="currentSource"
      @logged-in="doRefreshInfo"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  ArrowLeft,
  BookmarkPlus,
  BookOpen,
  Check,
  Folder,
  FolderPlus,
  MoreVertical,
  Pencil,
  Share2,
  Trash2,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import {
  getBookGroupIds,
  withBookGroupIds,
  type Book,
  type BookChapter,
  type SearchResultBook,
} from '../../shared/types';
import BookCover from '@/components/BookCover.vue';
import GlassDialog from '@/components/GlassDialog.vue';
import SourceLoginDialog from '@/components/SourceLoginDialog.vue';

const store = useAppStore();

function normalizeToBook(raw: Book | SearchResultBook | null): Book {
  if (!raw) {
    return {
      bookUrl: '',
      tocUrl: '',
      origin: '',
      originName: '',
      name: '未知书籍',
      author: '',
      type: 8,
      mediaType: 0,
      group: 0,
      latestChapterTime: Date.now(),
      lastCheckTime: Date.now(),
      lastCheckCount: 0,
      totalChapterNum: 0,
      durChapterIndex: 0,
      durChapterPos: 0,
      durChapterTime: Date.now(),
      canUpdate: true,
      order: 0,
      originOrder: 0,
    };
  }
  const existing = store.books.find(
    (b) => b.bookUrl === raw.bookUrl || (b.name === raw.name && b.author === raw.author),
  );
  if (existing) return { ...existing };
  return {
    bookUrl: raw.bookUrl,
    tocUrl: raw.tocUrl || '',
    origin: raw.origin,
    originName: raw.originName,
    name: raw.name,
    author: raw.author,
    kind: raw.kind,
    coverUrl: raw.coverUrl,
    intro: raw.intro,
    type: raw.type,
    mediaType: raw.mediaType,
    group: 0,
    latestChapterTitle: raw.latestChapterTitle,
    latestChapterTime: Date.now(),
    lastCheckTime: Date.now(),
    lastCheckCount: 0,
    totalChapterNum: 0,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: Date.now(),
    wordCount: raw.wordCount,
    canUpdate: true,
    order: 0,
    originOrder: 0,
    variable: raw.variable,
  };
}

const book = ref<Book>(normalizeToBook(store.activeBookInfo));
const isSameBookSession =
  Boolean(book.value.bookUrl) && store.bookInfoSession.bookUrl === book.value.bookUrl;
const biScrollRef = ref<HTMLElement | null>(null);
const tocListRef = ref<HTMLElement | null>(null);
const chapters = ref<BookChapter[]>(isSameBookSession ? store.bookInfoSession.chapters : []);
const detailTab = ref<'intro' | 'toc'>(isSameBookSession ? store.bookInfoSession.detailTab : 'intro');
const tocReversed = ref(isSameBookSession ? store.bookInfoSession.tocReversed : false);
const loadingInfo = ref(false);
const loadingToc = ref(false);
const moreOpen = ref(false);
const groupPickerOpen = ref(false);
const newDirFormOpen = ref(false);
const newDirName = ref('');
const newDirParentId = ref(0);
const changeSourceOpen = ref(false);
const searchingOrigins = ref(false);
const originCandidates = ref<SearchResultBook[]>(
  (store.activeBookInfo as SearchResultBook | null)?.origins || [],
);
const editOpen = ref(false);
const editForm = reactive({ name: '', author: '', customCoverUrl: '', customIntro: '' });
const varDialogOpen = ref(false);
const varDialogMode = ref<'source' | 'book'>('book');
const varInput = ref('');
const coverPreviewOpen = ref(false);
const loginDialogOpen = ref(false);

const isLocal = computed(() => book.value.origin === 'loc_book');
const inShelf = computed(() => store.books.some((b) => b.bookUrl === book.value.bookUrl));
const primaryActionLabel = computed(() => {
  const resumed = inShelf.value && (book.value.durChapterIndex || 0) > 0;
  if (book.value.mediaType === 1) return resumed ? '继续听书' : '开始听书';
  if (book.value.mediaType === 2) return resumed ? '继续看漫' : '开始看漫';
  if (book.value.mediaType === 3) return resumed ? '继续播放' : '开始播放';
  return resumed ? '继续阅读' : '阅读';
});
const currentSource = computed(() =>
  store.bookSources.find((s) => s.bookSourceUrl === book.value.origin) || null,
);

const labels = computed(() => {
  const arr: string[] = [];
  if (book.value.kind) {
    arr.push(...book.value.kind.split(/[,，、/|]/).map((s) => s.trim()).filter(Boolean));
  }
  if (book.value.wordCount) arr.push(book.value.wordCount);
  return arr.slice(0, 8);
});

const readDurationText = computed(() => {
  const rec = store.readRecords.find((r) => r.bookName === book.value.name);
  if (!rec || !rec.readTime) return '未阅读';
  const mins = Math.round(rec.readTime / 60000);
  if (mins < 60) return `${Math.max(1, mins)} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} 小时 ${m} 分钟`;
});

const customGroupIdSet = computed(
  () => new Set(store.bookGroups.filter((g) => g.groupId > 0).map((g) => g.groupId)),
);

function formatGroupPath(groupId: number): string {
  const custom = store.bookGroups.filter((g) => g.groupId > 0);
  const parts: string[] = [];
  const visited = new Set<number>();
  let cur: number | null = groupId;
  while (cur !== null && cur > 0 && !visited.has(cur)) {
    visited.add(cur);
    const g = custom.find((x) => x.groupId === cur);
    if (!g) break;
    parts.unshift(g.groupName);
    cur = g.parentId && g.parentId > 0 && customGroupIdSet.value.has(g.parentId) ? g.parentId : null;
  }
  return parts.join(' / ');
}

const customGroupOptions = computed(() =>
  store.bookGroups
    .filter((g) => g.groupId > 0)
    .map((g) => ({ groupId: g.groupId, groupName: formatGroupPath(g.groupId) || g.groupName }))
    .sort((a, b) => a.groupName.localeCompare(b.groupName, 'zh-Hans-CN')),
);

const bookGroupIds = computed(() => getBookGroupIds(book.value, customGroupIdSet.value));

const currentGroupName = computed(() => {
  if (bookGroupIds.value.length === 0) return '未分组';
  return bookGroupIds.value
    .map((id) => formatGroupPath(id))
    .filter(Boolean)
    .join('、') || '未分组';
});

const displayedChapters = computed(() =>
  tocReversed.value ? [...chapters.value].reverse() : chapters.value,
);

let userKeptOrOpened = false;
let activeRefreshPromise: Promise<void> | null = null;

async function ensureBookSaved(): Promise<Book> {
  userKeptOrOpened = true;
  if (activeRefreshPromise) {
    try {
      await activeRefreshPromise;
    } catch {
      // ignore refresh failure, proceed with current book
    }
  }
  await window.legado.saveBook({ ...book.value });
  await store.reloadBooks();
  return book.value;
}

async function addToShelfOnly() {
  userKeptOrOpened = true;
  await window.legado.saveBook({ ...book.value });
  await store.reloadBooks();
  store.toast(`《${book.value.name}》已放入书架`, 'success');
}

async function removeFromShelf() {
  await window.legado.deleteBook(book.value.bookUrl);
  await store.reloadBooks();
  store.toast(`已从书架移除《${book.value.name}》`);
}

async function startReadingAt(chapterIdx: number) {
  await ensureBookSaved();
  if (chapterIdx !== book.value.durChapterIndex) {
    book.value = {
      ...book.value,
      durChapterIndex: chapterIdx,
      durChapterTitle: chapters.value[chapterIdx]?.title || book.value.durChapterTitle,
    };
    await window.legado.saveBook({ ...book.value });
    await store.reloadBooks();
  }
  store.openReader(book.value.bookUrl);
}

const rawIntroText = computed(() => book.value.customIntro || book.value.intro || '');

const introActionButtons = computed(() => {
  const raw = rawIntroText.value;
  if (!raw) return [] as Array<{ label: string; action: string }>;
  const buttons: Array<{ label: string; action: string }> = [];
  const re = /<button[^>]*>([\s\S]*?)@onclick:([\s\S]*?)<\/button>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const label = m[1].replace(/<[^>]+>/g, '').trim() || '查看';
    const action = m[2].trim();
    if (action) buttons.push({ label, action });
  }
  return buttons;
});

const cleanIntroText = computed(() => {
  const raw = rawIntroText.value;
  if (!raw) return '';
  return raw
    .replace(/<usehtml>([\s\S]*?)<\/usehtml>/gi, (_m, inner: string) =>
      inner
        .replace(/<button[^>]*>[\s\S]*?<\/button>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ''),
    )
    .replace(/&lrm;/gi, '')
    .replace(/^\s*\n+/g, '')
    .trim();
});

async function runIntroAction(actionJs: string) {
  if (!book.value.origin || book.value.origin === 'loc_book') return;
  try {
    const res = await window.legado.runSourceContentAction(book.value.origin, actionJs, {
      bookUrl: book.value.bookUrl,
      chapterIndex: book.value.durChapterIndex || 0,
    });
    if (!res.ok && res.error) {
      store.toast(`操作失败: ${res.error}`, 'error');
    }
  } catch (e) {
    store.toast(`操作失败: ${(e as Error).message}`, 'error');
  }
}

async function doRefreshInfo() {
  moreOpen.value = false;
  if (isLocal.value) {
    chapters.value = await window.legado.getChapters(book.value.bookUrl);
    return;
  }
  if (activeRefreshPromise) return activeRefreshPromise;
  loadingInfo.value = true;
  loadingToc.value = true;
  const run = (async () => {
    try {
      // Save temporarily if needed for IPC fetchBookInfo/refreshChapters, or fetch if in shelf
      const wasInShelf = inShelf.value;
      if (!wasInShelf) {
        await window.legado.saveBook({ ...book.value });
      }
      const updated = await window.legado.fetchBookInfo(book.value.bookUrl);
      book.value = { ...book.value, ...updated };
      chapters.value = await window.legado.refreshChapters(book.value.bookUrl);
      // Re-read book from store so backend-updated book.type / mediaType (e.g. 短剧=video, 听书=audio, 漫画=image) is preserved!
      const allAfter = await window.legado.getBooks();
      const fresh = allAfter.find((b) => b.bookUrl === book.value.bookUrl);
      if (fresh) {
        book.value = { ...book.value, ...fresh };
      }
      if (chapters.value.length) {
        book.value.totalChapterNum = chapters.value.length;
        book.value.latestChapterTitle =
          chapters.value[chapters.value.length - 1]?.title || book.value.latestChapterTitle;
      }
      if (!wasInShelf && !userKeptOrOpened) {
        await window.legado.deleteBook(book.value.bookUrl);
      } else {
        await window.legado.saveBook({ ...book.value });
        await store.reloadBooks();
      }
    } catch (e) {
      store.toast(`刷新详情失败: ${(e as Error).message}`, 'error');
    } finally {
      loadingInfo.value = false;
      loadingToc.value = false;
      activeRefreshPromise = null;
    }
  })();
  activeRefreshPromise = run;
  return run;
}

async function refreshToc() {
  if (isLocal.value) {
    chapters.value = await window.legado.getChapters(book.value.bookUrl);
    return;
  }
  await doRefreshInfo();
}

async function persistBookGroups(nextIds: number[], toastText?: string) {
  book.value = withBookGroupIds(book.value, nextIds);
  if (inShelf.value) {
    await window.legado.saveBook({ ...book.value });
    await store.reloadBooks();
  }
  if (toastText) store.toast(toastText, 'success');
}

async function toggleBookGroup(groupId: number) {
  const cur = bookGroupIds.value;
  const exists = cur.includes(groupId);
  const nextIds = exists ? cur.filter((id) => id !== groupId) : [...cur, groupId];
  await persistBookGroups(nextIds);
}

async function clearBookGroups() {
  if (bookGroupIds.value.length === 0) return;
  await persistBookGroups([], '已设为未分组');
}

function openInlineNewDir() {
  newDirFormOpen.value = !newDirFormOpen.value;
  if (newDirFormOpen.value) {
    newDirName.value = '';
    // 默认把当前已选最后一个分组作为便捷参考，或根目录
    newDirParentId.value = 0;
  }
}

async function createAndAssignGroupDir() {
  const name = newDirName.value.trim();
  if (!name) return;
  const parentId = newDirParentId.value > 0 ? newDirParentId.value : null;
  const maxId = Math.max(0, ...store.bookGroups.map((g) => g.groupId));
  const newId = maxId + 1;
  try {
    await window.legado.saveBookGroup({
      groupId: newId,
      groupName: name,
      parentId,
      order: store.bookGroups.length,
      enableRefresh: true,
      show: true,
      bookSort: -1,
    });
    await store.reloadBooks();
    const nextIds = [...bookGroupIds.value, newId];
    await persistBookGroups(nextIds, `已创建目录「${name}」并加入当前分组`);
    newDirName.value = '';
    newDirFormOpen.value = false;
  } catch (e) {
    store.toast(`创建目录失败: ${(e as Error).message}`, 'error');
  }
}

function openChangeSource() {
  changeSourceOpen.value = true;
  if (originCandidates.value.length <= 1) {
    void searchMoreOrigins();
  }
}

async function searchMoreOrigins() {
  searchingOrigins.value = true;
  try {
    const res = await window.legado.searchBooks(book.value.name);
    const flat: SearchResultBook[] = [];
    for (const item of res) {
      if (item.origins?.length) flat.push(...item.origins);
      else flat.push(item);
    }
    originCandidates.value = flat;
  } catch (e) {
    store.toast(`搜索换源失败: ${(e as Error).message}`, 'error');
  } finally {
    searchingOrigins.value = false;
  }
}

async function switchOrigin(cand: SearchResultBook) {
  const wasInShelf = inShelf.value;
  const oldUrl = book.value.bookUrl;
  book.value = {
    ...book.value,
    bookUrl: cand.bookUrl,
    tocUrl: cand.tocUrl || cand.bookUrl,
    origin: cand.origin,
    originName: cand.originName,
    coverUrl: cand.coverUrl || book.value.coverUrl,
    intro: cand.intro || book.value.intro,
    latestChapterTitle: cand.latestChapterTitle || book.value.latestChapterTitle,
  };
  if (wasInShelf) {
    await window.legado.saveBook({ ...book.value });
    if (oldUrl !== cand.bookUrl) await window.legado.deleteBook(oldUrl);
    await store.reloadBooks();
  }
  changeSourceOpen.value = false;
  store.toast(`已切换书源：${cand.originName}`, 'success');
  await doRefreshInfo();
}

function openEditBook() {
  editForm.name = book.value.name;
  editForm.author = book.value.author;
  editForm.customCoverUrl = book.value.customCoverUrl || '';
  editForm.customIntro = book.value.customIntro || book.value.intro || '';
  editOpen.value = true;
}

async function saveBookEdit() {
  book.value = {
    ...book.value,
    name: editForm.name.trim() || book.value.name,
    author: editForm.author.trim(),
    customCoverUrl: editForm.customCoverUrl.trim() || undefined,
    customIntro: editForm.customIntro.trim() || undefined,
  };
  if (inShelf.value) {
    await window.legado.saveBook({ ...book.value });
    await store.reloadBooks();
  }
  editOpen.value = false;
  store.toast('已保存书籍修改', 'success');
}

async function shareBookInfo() {
  const txt = `《${book.value.name}》\n作者：${book.value.author || '未知'}\n来源：${book.value.originName}\n简介：${book.value.customIntro || book.value.intro || ''}`;
  await navigator.clipboard.writeText(txt);
  store.toast('已复制书籍信息到剪贴板', 'success');
}

function openLogin() {
  moreOpen.value = false;
  loginDialogOpen.value = true;
}

async function toggleTop() {
  moreOpen.value = false;
  book.value.order = (book.value.order || 0) < 0 ? 0 : -1000;
  if (inShelf.value) {
    await window.legado.saveBook({ ...book.value });
    await store.reloadBooks();
  }
  store.toast(book.value.order < 0 ? '已置顶' : '已取消置顶');
}

async function toggleCanUpdate() {
  moreOpen.value = false;
  book.value.canUpdate = book.value.canUpdate === false;
  if (inShelf.value) {
    await window.legado.saveBook({ ...book.value });
    await store.reloadBooks();
  }
  store.toast(book.value.canUpdate ? '已允许更新' : '已禁止更新');
}

function openSourceVarDialog() {
  moreOpen.value = false;
  varDialogMode.value = 'source';
  varInput.value = '';
  varDialogOpen.value = true;
}

function openBookVarDialog() {
  moreOpen.value = false;
  varDialogMode.value = 'book';
  varInput.value = book.value.variable || '';
  varDialogOpen.value = true;
}

async function saveVariable() {
  if (varDialogMode.value === 'source') {
    await window.legado.saveSourceVariable(book.value.origin, varInput.value);
    store.toast('已保存源变量', 'success');
  } else {
    book.value.variable = varInput.value;
    if (inShelf.value) {
      await window.legado.saveBook({ ...book.value });
      await store.reloadBooks();
    }
    store.toast('已保存书籍变量', 'success');
  }
  varDialogOpen.value = false;
}

async function copyText(val: string, label: string) {
  moreOpen.value = false;
  await navigator.clipboard.writeText(val);
  store.toast(`已复制${label}`);
}

async function exportBook(format: 'txt' | 'zip') {
  moreOpen.value = false;
  await ensureBookSaved();
  const dest = await window.legado.pickSaveFile({
    title: format === 'txt' ? '导出 TXT' : '导出 TXT-ZIP 离线包',
    defaultName: `${book.value.name}.${format}`,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  });
  if (!dest) return;
  store.toast('正在导出书籍...');
  const res = await window.legado.exportBookFile(book.value.bookUrl, dest, format);
  store.toast(`导出完成：${res.exported}/${res.planned} 章`, 'success');
}

async function clearCache() {
  moreOpen.value = false;
  await window.legado.clearBookCache(book.value.bookUrl, 'all');
  store.toast('已清理本书缓存', 'success');
}

function saveBookInfoSession() {
  if (!book.value.bookUrl) return;
  store.bookInfoSession = {
    bookUrl: book.value.bookUrl,
    detailTab: detailTab.value,
    tocReversed: tocReversed.value,
    scrollTop: biScrollRef.value?.scrollTop ?? store.bookInfoSession.scrollTop,
    tocScrollTop: tocListRef.value?.scrollTop ?? store.bookInfoSession.tocScrollTop,
    chapters: chapters.value,
  };
}

function onBiScroll(ev: Event) {
  const el = ev.target as HTMLElement | null;
  if (el && store.bookInfoSession.bookUrl === book.value.bookUrl) {
    store.bookInfoSession.scrollTop = el.scrollTop;
  }
}

function onTocScroll(ev: Event) {
  const el = ev.target as HTMLElement | null;
  if (el && store.bookInfoSession.bookUrl === book.value.bookUrl) {
    store.bookInfoSession.tocScrollTop = el.scrollTop;
  }
}

onMounted(async () => {
  if (!book.value.bookUrl) return;
  const restoringSameBook = store.bookInfoSession.bookUrl === book.value.bookUrl;
  const savedScroll = restoringSameBook ? store.bookInfoSession.scrollTop : 0;
  const savedTocScroll = restoringSameBook ? store.bookInfoSession.tocScrollTop : 0;

  const dbChapters = await window.legado.getChapters(book.value.bookUrl);
  if (dbChapters.length > 0) {
    chapters.value = dbChapters;
  } else if (!restoringSameBook) {
    chapters.value = [];
  }

  saveBookInfoSession();
  if (restoringSameBook && (savedScroll > 0 || savedTocScroll > 0)) {
    void nextTick(() => {
      if (biScrollRef.value && savedScroll > 0) biScrollRef.value.scrollTop = savedScroll;
      if (tocListRef.value && savedTocScroll > 0) tocListRef.value.scrollTop = savedTocScroll;
      requestAnimationFrame(() => {
        if (biScrollRef.value && savedScroll > 0) biScrollRef.value.scrollTop = savedScroll;
        if (tocListRef.value && savedTocScroll > 0) tocListRef.value.scrollTop = savedTocScroll;
      });
    });
  }

  if (!isLocal.value && (!chapters.value.length || !book.value.intro)) {
    void doRefreshInfo().then(() => {
      saveBookInfoSession();
    });
  }
});

onBeforeUnmount(() => {
  saveBookInfoSession();
});
</script>

<style scoped>
.book-info-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  position: relative;
}

.bi-topbar {
  position: relative;
  z-index: 40;
  height: 54px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.bi-intro-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.bi-tb-left,
.bi-tb-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.bi-tb-title {
  font-size: 17px;
  font-weight: 700;
}

.bi-menu {
  position: absolute;
  right: 16px;
  top: 52px;
  min-width: 190px;
  padding: 6px;
  z-index: 80;
  background: rgba(var(--lc-surface-rgb), 0.96);
  box-shadow: var(--lc-shadow-md);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bi-menu-item {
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
  text-align: left;
}

.bi-menu-item:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.bi-menu-sep {
  height: 1px;
  background: var(--lc-border);
  margin: 4px 6px;
}

.bi-scroll {
  flex: 1;
  min-height: 0;
  padding: 6px 20px 24px;
}

.bi-container {
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bi-card {
  padding: 16px 18px;
}

.bi-hero {
  display: flex;
  gap: 18px;
  align-items: flex-start;
}

.bi-cover-wrap {
  width: 122px;
  flex-shrink: 0;
  cursor: pointer;
}

.bi-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.bi-name {
  margin: 0;
  font-size: 21px;
  font-weight: 800;
  line-height: 1.3;
}

.bi-line {
  font-size: 13.5px;
  color: var(--lc-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bi-labels {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.bi-tag {
  padding: 3px 9px;
  border-radius: 9px;
  font-size: 11.5px;
  font-weight: 600;
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.bi-kv-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
}

.bi-kv-text {
  font-size: 13.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bi-kv-k {
  color: var(--lc-text-secondary);
}

.bi-kv-v {
  font-weight: 600;
}

.bi-kv-sep {
  height: 1px;
  background: var(--lc-border);
  margin: 10px 0;
}

.bi-detail-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bi-tabs {
  display: inline-flex;
  gap: 6px;
  padding: 4px;
  border-radius: 999px;
  background: rgba(var(--lc-glass-bar-rgb), 0.45);
  align-self: flex-start;
}

.bi-tab {
  border: none;
  background: transparent;
  color: var(--lc-text-secondary);
  padding: 6px 20px;
  border-radius: 999px;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}

.bi-tab.active {
  background: rgba(var(--lc-surface-rgb), 0.96);
  color: var(--lc-accent);
  box-shadow: var(--lc-shadow-sm);
}

.bi-intro-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.8;
  color: var(--lc-text);
  white-space: pre-wrap;
}

.bi-loading-tip {
  margin-top: 10px;
  font-size: 12px;
  color: var(--lc-text-muted);
}

.bi-toc-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.bi-toc-stat {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.bi-toc-btns {
  display: flex;
  gap: 6px;
}

.bi-toc-list {
  max-height: 360px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.bi-toc-row {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 10px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  text-align: left;
  font-size: 13.5px;
  cursor: pointer;
}

.bi-toc-row:hover,
.bi-toc-row.active {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.bi-toc-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bi-toc-vip {
  font-size: 11px;
  color: var(--lc-warn);
  flex-shrink: 0;
}

.bi-bottom-bar {
  flex-shrink: 0;
  border-radius: 0;
  border-left: none;
  border-right: none;
  border-bottom: none;
  padding: 10px 20px;
}

.bi-bottom-inner {
  max-width: 820px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: 1fr 1.4fr;
  gap: 12px;
}

.bi-bot-btn {
  height: 44px;
  border-radius: 12px;
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.78);
  color: var(--lc-text);
  font-size: 14.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
}

.bi-bot-btn.primary {
  background: var(--lc-accent);
  color: #fff;
  border-color: transparent;
}

.bi-bot-btn.danger {
  color: var(--lc-danger);
  border-color: color-mix(in srgb, var(--lc-danger) 35%, transparent);
}

.grp-hint {
  font-size: 12px;
  color: var(--lc-text-muted);
  margin-bottom: 8px;
}

.grp-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 42vh;
  overflow-y: auto;
}

.grp-row {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
}

.grp-row-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  text-align: left;
}

.grp-row.active {
  border-color: var(--lc-accent);
  color: var(--lc-accent);
}

.new-dir-box {
  margin-top: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.new-dir-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
}

.new-dir-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--lc-text-secondary);
}

.new-dir-actions {
  display: flex;
  justify-content: flex-end;
}

.edit-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.edit-form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.cover-lightbox {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(0, 0, 0, 0.86);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.cover-lightbox img {
  max-width: 80vw;
  max-height: 84vh;
  border-radius: 12px;
}
</style>
