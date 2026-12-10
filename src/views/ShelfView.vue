<template>
  <div
    class="shelf-page"
    :class="{ 'drag-over': isDragOver }"
    @click="shelfMenuOpen = false"
    @dragover.prevent="isDragOver = true"
    @dragleave.prevent="isDragOver = false"
    @drop.prevent="onDropFiles"
  >
    <!-- 顶部栏：普通态 / 批量聚合管理态 / 合集内部面包屑 -->
    <div class="shelf-header lc-surface">
      <div class="sh-left">
        <template v-if="currentCollection">
          <button class="lc-icon-btn" title="返回上级" @click="goParentCollection">
            <ArrowLeft :size="18" />
          </button>
          <h2 class="sh-title clickable" title="点击改名" @click="openRenameCollection">
            {{ currentCollection.name }}
            <span class="sh-count">({{ visibleBooks.length + childCollections.length }})</span>
          </h2>
        </template>
        <template v-else>
          <select v-model.number="primaryMediaFilter" class="media-select" aria-label="主分类">
            <option :value="-1">全部类型</option>
            <option :value="0">小说</option>
            <option :value="1">有声</option>
            <option :value="2">漫画</option>
            <option :value="3">视频</option>
          </select>
        </template>
      </div>

      <!-- 多选聚合动作栏（顶栏：融合 / 全选 / 快捷方式 / 完成；底栏 72dp 4键：详情页/加入合集/加入分组/删除书籍） -->
      <div v-if="selectMode" class="sh-actions">
        <button
          class="lc-btn sm"
          :class="{ primary: canFuse }"
          :disabled="!canFuse && !canUnfuse"
          title="选择 1 本有声书 + 1 本文本书即可融合段评"
          @click="handleFusionAction"
        >
          <Layers :size="14" />
          <span>{{ canUnfuse ? '取消融合' : '融合' }}</span>
        </button>
        <button class="lc-btn sm" :disabled="!selectedUrls.size" @click="createShortcutsForSelected">
          <CornerUpRight :size="14" />
          <span>快捷方式</span>
        </button>
        <button class="lc-btn sm" @click="toggleSelectAll">
          <span>{{ selectedUrls.size === visibleBooks.length && visibleBooks.length ? '取消全选' : '全选' }}</span>
        </button>
        <button class="lc-btn sm primary" @click="exitSelectMode">完成</button>
      </div>

      <div v-else class="sh-actions" style="position: relative">
        <input
          v-model="filterText"
          class="lc-input shelf-filter"
          placeholder="筛选书架..."
          aria-label="筛选书架"
        />
        <button class="lc-icon-btn" title="更新目录" :disabled="refreshing" @click="refreshAllBooks">
          <RefreshCw :size="17" :class="{ spin: refreshing }" />
        </button>
        <button class="lc-icon-btn" title="更多菜单" @click.stop="shelfMenuOpen = !shelfMenuOpen">
          <MoreVertical :size="18" />
        </button>

        <!-- 书架 ⋮ 菜单（1:1 复刻 BookshelfFragment1 11 项菜单） -->
        <div v-if="shelfMenuOpen" class="shelf-overflow lc-surface" @click.stop>
          <button class="so-item" @click="shelfMenuOpen = false; refreshAllBooks()">更新目录</button>
          <button class="so-item" @click="shelfMenuOpen = false; pickLocalBooks()">添加本地</button>
          <button class="so-item" @click="shelfMenuOpen = false; enterSelectMode()">书架管理</button>
          <button class="so-item" @click="shelfMenuOpen = false; openCreateCollection()">新建合集</button>
          <button class="so-item" @click="shelfMenuOpen = false; newGroupDialog = true">分组管理</button>
          <button class="so-item" @click="shelfMenuOpen = false; toggleLayout()">
            书架布局（当前：{{ store.settings.bookshelfLayout === 'grid' ? '网格' : '列表' }}）
          </button>
          <button class="so-item" @click="shelfMenuOpen = false; openSubPage('cache')">缓存 / 导出</button>
          <button class="so-item" @click="shelfMenuOpen = false; openSubPage('logs')">日志</button>
        </div>
      </div>
    </div>

    <!-- 二级分组 Tab 条 -->
    <div v-if="!currentCollection" class="group-bar">
      <button
        v-for="g in store.bookGroups"
        :key="g.groupId"
        class="lc-chip"
        :class="{ active: activeGroupId === g.groupId }"
        @click="activeGroupId = g.groupId"
      >
        {{ g.groupName }}
      </button>
      <button class="lc-chip add-group" title="新建分组" @click="newGroupDialog = true">
        <Plus :size="13" />
        <span>分组</span>
      </button>
    </div>

    <!-- 主内容区域：合集 + 书籍 -->
    <div ref="shelfScrollRef" class="shelf-content lc-scroll" @scroll.passive="onShelfScroll">
      <div
        v-if="childCollections.length === 0 && visibleBooks.length === 0"
        class="lc-empty shelf-empty"
      >
        <BookOpen :size="48" stroke-width="1.4" />
        <div class="empty-title">{{ currentCollection ? '当前合集暂无书籍' : '书架还是空的' }}</div>
        <div class="empty-sub">
          直接拖拽 <strong>TXT / EPUB / CBZ</strong> 文件到这里，或点击右下角搜索球在线搜书
        </div>
        <div class="empty-actions">
          <button class="lc-btn primary" @click="pickLocalBooks">导入本地书籍</button>
          <button class="lc-btn" @click="store.openSearch()">在线搜书</button>
          <button class="lc-btn" @click="openSubPage('sources')">导入书源</button>
        </div>
      </div>

      <!-- 网格视图 -->
      <div v-else-if="store.settings.bookshelfLayout === 'grid'" class="shelf-grid">
        <!-- 嵌套合集卡片（4 图拼贴封面 + 支持直接拖拽书籍移入） -->
        <div
          v-for="col in childCollections"
          :key="col.id"
          class="col-card"
          :class="{ 'drop-target': dragHoverColId === col.id }"
          @click="enterCollection(col.id)"
          @contextmenu.prevent="openCollectionMenu(col)"
          @dragover.prevent="dragHoverColId = col.id"
          @dragleave="dragHoverColId === col.id && (dragHoverColId = null)"
          @drop.prevent.stop="onDropBookToCollection(col.id)"
        >
          <div class="col-collage lc-surface">
            <div v-for="(coverBook, idx) in getCollectionPreviewBooks(col)" :key="idx" class="mini-cover">
              <BookCover
                :name="coverBook.name"
                :author="coverBook.author"
                :cover-url="coverBook.customCoverUrl || coverBook.coverUrl"
                :media-type="coverBook.mediaType"
              />
            </div>
            <div v-if="getCollectionPreviewBooks(col).length === 0" class="mini-empty">
              <Folder :size="28" />
            </div>
          </div>
          <div class="card-title">{{ col.name }}</div>
          <div class="card-sub">{{ countCollectionBooks(col) }} 本</div>
        </div>

        <!-- 书籍卡片（支持拖入合集 / 拖到另一本书合并建合集） -->
        <div
          v-for="item in visibleBooks"
          :key="item.shelfKey"
          class="book-card"
          :class="{
            selected: selectedUrls.has(item.book.bookUrl),
            'drop-target': dragHoverBookUrl === item.book.bookUrl,
          }"
          draggable="true"
          @dragstart="onBookDragStart(item.book.bookUrl, $event)"
          @dragend="onBookDragEnd"
          @dragover.prevent="draggingBookUrl && draggingBookUrl !== item.book.bookUrl && (dragHoverBookUrl = item.book.bookUrl)"
          @dragleave="dragHoverBookUrl === item.book.bookUrl && (dragHoverBookUrl = null)"
          @drop.prevent.stop="onDropBookOnBook(item.book.bookUrl)"
          @click="onBookClick(item)"
          @contextmenu.prevent="openBookDetail(item.book)"
        >
          <div class="cover-wrap">
            <BookCover
              :name="item.book.name"
              :author="item.book.author"
              :cover-url="item.book.customCoverUrl || item.book.coverUrl"
              :media-type="item.book.mediaType"
              :is-local="item.book.origin === 'loc_book'"
              :is-shortcut="item.shortcutId > 0"
              :unread-count="Math.max(0, (item.book.totalChapterNum || 0) - (item.book.durChapterIndex || 0) - 1)"
            />
            <div v-if="selectMode" class="select-ring" :class="{ checked: selectedUrls.has(item.book.bookUrl) }">
              <Check v-if="selectedUrls.has(item.book.bookUrl)" :size="13" />
            </div>
          </div>
          <div class="card-title" :title="item.book.name">{{ item.book.name }}</div>
          <div class="card-sub">
            {{ item.book.durChapterTitle || item.book.author || item.book.originName }}
          </div>
        </div>
      </div>

      <!-- 列表视图 -->
      <div v-else class="shelf-list">
        <div
          v-for="col in childCollections"
          :key="col.id"
          class="list-row lc-surface"
          @click="enterCollection(col.id)"
        >
          <div class="list-folder-icon">
            <Folder :size="24" />
          </div>
          <div class="list-meta">
            <div class="list-title">{{ col.name }}</div>
            <div class="list-sub">合集 · 共 {{ countCollectionBooks(col) }} 本书</div>
          </div>
          <button class="lc-btn sm ghost" @click.stop="openCollectionMenu(col)">管理</button>
        </div>

        <div
          v-for="item in visibleBooks"
          :key="item.shelfKey"
          class="list-row lc-surface"
          :class="{ selected: selectedUrls.has(item.book.bookUrl) }"
          @click="onBookClick(item)"
        >
          <BookCover
            compact
            :name="item.book.name"
            :author="item.book.author"
            :cover-url="item.book.customCoverUrl || item.book.coverUrl"
            :media-type="item.book.mediaType"
            :is-local="item.book.origin === 'loc_book'"
            :is-shortcut="item.shortcutId > 0"
          />
          <div class="list-meta">
            <div class="list-title">{{ item.book.name }}</div>
            <div class="list-sub">
              {{ item.book.author || '未知作者' }} · {{ item.book.originName }}
            </div>
            <div class="list-progress">
              读至：{{ item.book.durChapterTitle || `第 ${(item.book.durChapterIndex || 0) + 1} 章` }}
              / 共 {{ item.book.totalChapterNum || '?' }} 章
            </div>
          </div>
          <button class="lc-btn sm" @click.stop="openBookDetail(item.book)">详情</button>
        </div>
      </div>
    </div>

    <!-- 多选态底部 72px 四键操作条（1:1 复刻 BookshelfFragment1 docs/1.png / 2.png：详情页 / 加入合集 / 加入分组 / 删除书籍） -->
    <footer v-if="selectMode" class="select-bottom-bar lc-glass-pill">
      <button
        class="sbb-btn"
        :disabled="selectedBooks.length !== 1"
        @click="openSelectedBookInfo"
      >
        <Info :size="20" />
        <span>详情页</span>
      </button>
      <button
        v-if="currentCollection"
        class="sbb-btn"
        :disabled="!selectedUrls.size"
        @click="moveSelectedToRoot"
      >
        <Home :size="20" />
        <span>放回主页</span>
      </button>
      <button
        v-else
        class="sbb-btn"
        :disabled="!selectedUrls.size"
        @click="openMoveToCollectionDialog"
      >
        <FolderPlus :size="20" />
        <span>加入合集</span>
      </button>
      <button
        class="sbb-btn"
        :disabled="!selectedUrls.size"
        @click="batchGroupDialogOpen = true"
      >
        <Folder :size="20" />
        <span>加入分组</span>
      </button>
      <button
        class="sbb-btn danger"
        :disabled="!selectedUrls.size"
        @click="deleteSelectedBooks"
      >
        <Trash2 :size="20" />
        <span>删除书籍</span>
      </button>
    </footer>

    <!-- 批量加入分组弹窗 -->
    <GlassDialog v-model:open="batchGroupDialogOpen" title="加入分组" width="380px">
      <div class="col-picker-list">
        <button class="col-pick-row lc-surface" @click="applyBatchGroup(0)">未分组</button>
        <button
          v-for="g in store.bookGroups.filter((x) => x.groupId > 0)"
          :key="g.groupId"
          class="col-pick-row lc-surface"
          @click="applyBatchGroup(g.groupId)"
        >
          {{ g.groupName }}
        </button>
      </div>
      <template #footer>
        <button class="lc-btn" @click="batchGroupDialogOpen = false">取消</button>
      </template>
    </GlassDialog>

    <!-- 拖拽导入提示遮罩 -->
    <div v-if="isDragOver" class="drop-overlay">
      <div class="drop-box lc-glass-pill">
        <Upload :size="28" />
        <span>松手导入本地 TXT / EPUB / CBZ 书籍</span>
      </div>
    </div>

    <!-- 无头弹窗：新建/改名合集 -->
    <GlassDialog v-model:open="collectionDialogOpen" :title="editingCollection ? '重命名 / 管理合集' : '新建合集'" width="420px">
      <input
        v-model="collectionNameInput"
        class="lc-input"
        placeholder="输入合集名称..."
        autofocus
        @keydown.enter="confirmCollectionDialog"
      />
      <template #footer>
        <button
          v-if="editingCollection"
          class="lc-btn danger"
          @click="deleteEditingCollection"
        >
          解散合集（释放书籍）
        </button>
        <button class="lc-btn" @click="collectionDialogOpen = false">取消</button>
        <button class="lc-btn primary" @click="confirmCollectionDialog">保存</button>
      </template>
    </GlassDialog>

    <!-- 无头弹窗：加入合集 -->
    <GlassDialog v-model:open="moveColDialogOpen" title="加入合集" width="440px">
      <div class="col-picker-list">
        <button
          v-for="c in store.collections"
          :key="c.id"
          class="col-pick-row lc-surface"
          @click="moveSelectedIntoCollection(c.id)"
        >
          <Folder :size="18" />
          <div class="col-pick-info">
            <div class="col-pick-name">{{ c.name }}</div>
            <div class="col-pick-cnt">共 {{ c.bookUrls.length }} 本</div>
          </div>
        </button>
        <div v-if="store.collections.length === 0" class="lc-empty" style="padding: 20px">
          暂无合集，可点击下方按钮新建并移入
        </div>
      </div>
      <template #footer>
        <button class="lc-btn" @click="createNewColWithSelected">新建合集并移入</button>
        <button class="lc-btn" @click="moveColDialogOpen = false">关闭</button>
      </template>
    </GlassDialog>

    <!-- 无头弹窗：新建分组 -->
    <GlassDialog v-model:open="newGroupDialog" title="新建自定义分组" width="380px">
      <input
        v-model="newGroupName"
        class="lc-input"
        placeholder="分组名称（如：追更中、完结经典）"
        autofocus
        @keydown.enter="createCustomGroup"
      />
      <template #footer>
        <button class="lc-btn" @click="newGroupDialog = false">取消</button>
        <button class="lc-btn primary" @click="createCustomGroup">创建</button>
      </template>
    </GlassDialog>

    <!-- 无头弹窗：书籍详情 -->
    <GlassDialog v-model:open="detailDialogOpen" :title="detailBook?.name || '书籍详情'" width="540px">
      <div v-if="detailBook" class="detail-body">
        <div class="detail-top">
          <BookCover
            style="width: 100px"
            :name="detailBook.name"
            :author="detailBook.author"
            :cover-url="detailBook.customCoverUrl || detailBook.coverUrl"
            :media-type="detailBook.mediaType"
            :is-local="detailBook.origin === 'loc_book'"
          />
          <div class="detail-meta">
            <div><strong>作者：</strong>{{ detailBook.author || '未知' }}</div>
            <div><strong>来源：</strong>{{ detailBook.originName }}</div>
            <div><strong>进度：</strong>第 {{ (detailBook.durChapterIndex || 0) + 1 }} / {{ detailBook.totalChapterNum || '?' }} 章</div>
            <div><strong>最新：</strong>{{ detailBook.latestChapterTitle || '未知' }}</div>
            <div class="detail-group-row">
              <strong>分组：</strong>
              <select
                :value="detailBook.group"
                class="lc-select"
                style="width: auto; padding: 4px 8px"
                @change="updateBookGroup(detailBook, Number(($event.target as HTMLSelectElement).value))"
              >
                <option :value="0">未分组</option>
                <option
                  v-for="g in store.bookGroups.filter((x) => x.groupId > 0)"
                  :key="g.groupId"
                  :value="g.groupId"
                >
                  {{ g.groupName }}
                </option>
              </select>
            </div>
          </div>
        </div>
        <p class="detail-intro">{{ detailBook.customIntro || detailBook.intro || '暂无简介' }}</p>
      </div>
      <template #footer>
        <button v-if="detailBook" class="lc-btn danger" @click="removeSingleBook(detailBook)">
          移出书架
        </button>
        <button v-if="detailBook" class="lc-btn" @click="exportSingleBook(detailBook, 'txt')">
          导出 TXT
        </button>
        <button v-if="detailBook" class="lc-btn" @click="exportSingleBook(detailBook, 'zip')">
          导出 TXT-ZIP
        </button>
        <button v-if="detailBook" class="lc-btn" @click="cacheNext50(detailBook)">
          缓存后 50 章
        </button>
        <button class="lc-btn" @click="detailDialogOpen = false">关闭</button>
        <button
          v-if="detailBook"
          class="lc-btn primary"
          @click="detailDialogOpen = false; store.openReader(detailBook.bookUrl)"
        >
          开始阅读
        </button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CornerUpRight,
  Folder,
  FolderPlus,
  Home,
  Info,
  Layers,
  MoreVertical,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import { BuiltinGroupIds, type Book, type BookCollection } from '../../shared/types';
import BookCover from '@/components/BookCover.vue';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();
const shelfScrollRef = ref<HTMLElement | null>(null);

const primaryMediaFilter = computed({
  get: () => store.shelfSession.primaryMediaFilter,
  set: (v: number) => {
    store.shelfSession.primaryMediaFilter = v;
  },
});
const activeGroupId = computed({
  get: () => store.shelfSession.activeGroupId,
  set: (v: number) => {
    store.shelfSession.activeGroupId = v;
  },
});
const currentCollectionId = computed({
  get: () => store.shelfSession.currentCollectionId,
  set: (v: string | null) => {
    store.shelfSession.currentCollectionId = v;
  },
});
const filterText = computed({
  get: () => store.shelfSession.filterText,
  set: (v: string) => {
    store.shelfSession.filterText = v;
  },
});
const selectMode = ref(false);
const shelfMenuOpen = ref(false);
const batchGroupDialogOpen = ref(false);
const selectedUrls = ref<Set<string>>(new Set());
const refreshing = ref(false);
const isDragOver = ref(false);

const collectionDialogOpen = ref(false);
const editingCollection = ref<BookCollection | null>(null);
const collectionNameInput = ref('');
const moveColDialogOpen = ref(false);
const newGroupDialog = ref(false);
const newGroupName = ref('');
const detailDialogOpen = ref(false);
const detailBook = ref<Book | null>(null);
const draggingBookUrl = ref<string | null>(null);
const dragHoverColId = ref<string | null>(null);
const dragHoverBookUrl = ref<string | null>(null);

const currentCollection = computed(() =>
  currentCollectionId.value
    ? store.collections.find((c) => c.id === currentCollectionId.value) || null
    : null,
);

const childCollections = computed(() =>
  store.collections
    .filter((c) => (c.parentId || null) === currentCollectionId.value)
    .sort((a, b) => a.order - b.order),
);

const allBooksInAnyCollection = computed(() => {
  const s = new Set<string>();
  for (const c of store.collections) {
    for (const u of c.bookUrls) s.add(u);
  }
  return s;
});

interface ShelfBookItem {
  shelfKey: string;
  book: Book;
  shortcutId: number;
}

const visibleBooks = computed<ShelfBookItem[]>(() => {
  const q = filterText.value.trim().toLowerCase();
  const list: ShelfBookItem[] = [];

  if (currentCollection.value) {
    for (const url of currentCollection.value.bookUrls) {
      const b = store.books.find((x) => x.bookUrl === url);
      if (b) list.push({ shelfKey: b.bookUrl, book: b, shortcutId: 0 });
    }
    for (const sh of store.shortcuts.filter((s) => s.collectionId === currentCollection.value!.id)) {
      const b = store.books.find((x) => x.bookUrl === sh.bookUrl);
      if (b) list.push({ shelfKey: `shortcut:${sh.id}`, book: b, shortcutId: sh.id });
    }
  } else {
    for (const b of store.books) {
      if (allBooksInAnyCollection.value.has(b.bookUrl) && !q) continue;
      if (primaryMediaFilter.value !== -1 && b.mediaType !== primaryMediaFilter.value) continue;

      if (activeGroupId.value === BuiltinGroupIds.IdLocal && b.origin !== 'loc_book') continue;
      if (activeGroupId.value === BuiltinGroupIds.IdAudio && b.mediaType !== 1) continue;
      if (activeGroupId.value === BuiltinGroupIds.IdImage && b.mediaType !== 2) continue;
      if (activeGroupId.value === BuiltinGroupIds.IdUngrouped && b.group > 0) continue;
      if (activeGroupId.value > 0 && b.group !== activeGroupId.value) continue;

      list.push({ shelfKey: b.bookUrl, book: b, shortcutId: 0 });
    }
    for (const sh of store.shortcuts.filter((s) => s.collectionId === null)) {
      const b = store.books.find((x) => x.bookUrl === sh.bookUrl);
      if (b) list.push({ shelfKey: `shortcut:${sh.id}`, book: b, shortcutId: sh.id });
    }
  }

  return list
    .filter((item) => {
      if (!q) return true;
      return (
        item.book.name.toLowerCase().includes(q) ||
        (item.book.author || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (b.book.durChapterTime || 0) - (a.book.durChapterTime || 0));
});

const selectedBooks = computed(() =>
  Array.from(selectedUrls.value)
    .map((u) => store.books.find((b) => b.bookUrl === u))
    .filter((b): b is Book => Boolean(b)),
);

const canFuse = computed(() => {
  if (selectedBooks.value.length !== 2) return false;
  const hasAudio = selectedBooks.value.some((b) => b.mediaType === 1);
  const hasText = selectedBooks.value.some((b) => b.mediaType === 0);
  return hasAudio && hasText;
});

const canUnfuse = computed(
  () => selectedBooks.value.length === 1 && selectedBooks.value[0].mediaType === 1,
);

function getCollectionPreviewBooks(col: BookCollection): Book[] {
  return col.bookUrls
    .slice(0, 4)
    .map((u) => store.books.find((b) => b.bookUrl === u))
    .filter((b): b is Book => Boolean(b));
}

function countCollectionBooks(col: BookCollection): number {
  let total = col.bookUrls.length;
  for (const child of store.collections.filter((c) => c.parentId === col.id)) {
    total += countCollectionBooks(child);
  }
  return total;
}

function enterCollection(id: string) {
  currentCollectionId.value = id;
  selectedUrls.value = new Set();
}

function goParentCollection() {
  currentCollectionId.value = currentCollection.value?.parentId || null;
  selectedUrls.value = new Set();
}

function onBookClick(item: ShelfBookItem) {
  if (selectMode.value) {
    const next = new Set(selectedUrls.value);
    if (next.has(item.book.bookUrl)) next.delete(item.book.bookUrl);
    else next.add(item.book.bookUrl);
    selectedUrls.value = next;
    return;
  }
  store.openReader(item.book.bookUrl);
}

function toggleSelectAll() {
  if (selectedUrls.value.size === visibleBooks.value.length) {
    selectedUrls.value = new Set();
  } else {
    selectedUrls.value = new Set(visibleBooks.value.map((i) => i.book.bookUrl));
  }
}

function enterSelectMode() {
  selectMode.value = true;
  store.shelfMultiSelect = true;
}

function exitSelectMode() {
  selectMode.value = false;
  store.shelfMultiSelect = false;
  selectedUrls.value = new Set();
}

function openSelectedBookInfo() {
  if (selectedBooks.value.length !== 1) return;
  const target = selectedBooks.value[0];
  exitSelectMode();
  store.openBookInfo(target);
}

async function applyBatchGroup(groupId: number) {
  for (const b of selectedBooks.value) {
    await window.legado.saveBook({ ...b, group: groupId });
  }
  await store.reloadBooks();
  batchGroupDialogOpen.value = false;
  store.toast(`已将 ${selectedBooks.value.length} 本书移入分组`, 'success');
  exitSelectMode();
}

function saveShelfScroll() {
  if (shelfScrollRef.value) {
    store.shelfSession.scrollTop = shelfScrollRef.value.scrollTop;
  }
}

function onShelfScroll(ev: Event) {
  const el = ev.target as HTMLElement | null;
  if (el) store.shelfSession.scrollTop = el.scrollTop;
}

function openSubPage(target: 'cache' | 'logs' | 'sources') {
  saveShelfScroll();
  store.pushSubPage(target);
}

onMounted(() => {
  // 若记住的合集已被删除，自动回退到根目录
  if (
    currentCollectionId.value &&
    !store.collections.some((c) => c.id === currentCollectionId.value)
  ) {
    currentCollectionId.value = null;
  }
  const savedScroll = store.shelfSession.scrollTop;
  if (savedScroll > 0) {
    void nextTick(() => {
      if (shelfScrollRef.value) shelfScrollRef.value.scrollTop = savedScroll;
      requestAnimationFrame(() => {
        if (shelfScrollRef.value) shelfScrollRef.value.scrollTop = savedScroll;
      });
    });
  }
});

onBeforeUnmount(() => {
  saveShelfScroll();
  store.shelfMultiSelect = false;
});

function toggleLayout() {
  store.saveSettings({
    bookshelfLayout: store.settings.bookshelfLayout === 'grid' ? 'list' : 'grid',
  });
}

async function pickLocalBooks() {
  const paths = await window.legado.pickFiles({
    title: '选择本地电子书（TXT / EPUB / CBZ 漫画 / 阅读C TXT-ZIP 归档）',
    multi: true,
    filters: [{ name: '电子书 / 漫画 / 归档', extensions: ['txt', 'epub', 'cbz', 'zip'] }],
  });
  if (!paths.length) return;
  let count = 0;
  try {
    for (const p of paths) {
      if (p.toLowerCase().endsWith('.zip')) {
        try {
          await window.legado.importBookArchiveZip(p);
          count++;
          continue;
        } catch {
          // fallback to CBZ manga zip importer
        }
      }
      await window.legado.importLocalBooks([p]);
      count++;
    }
    await store.reloadBooks();
    store.toast(`成功导入 ${count} 本本地书籍`, 'success');
  } catch (e) {
    store.toast(`导入失败: ${(e as Error).message}`, 'error');
  }
}

function onBookDragStart(bookUrl: string, ev: DragEvent) {
  draggingBookUrl.value = bookUrl;
  ev.dataTransfer?.setData('text/plain', bookUrl);
}

function onBookDragEnd() {
  draggingBookUrl.value = null;
  dragHoverColId.value = null;
  dragHoverBookUrl.value = null;
}

async function onDropBookToCollection(colId: string) {
  const srcUrl = draggingBookUrl.value;
  onBookDragEnd();
  if (!srcUrl) return;
  const targets = selectedUrls.value.has(srcUrl) ? Array.from(selectedUrls.value) : [srcUrl];
  await window.legado.moveBooksToCollection(targets, colId);
  await store.reloadBooks();
  store.toast(`已拖入合集 (${targets.length} 本)`, 'success');
}

async function onDropBookOnBook(targetBookUrl: string) {
  const srcUrl = draggingBookUrl.value;
  onBookDragEnd();
  if (!srcUrl || srcUrl === targetBookUrl) return;
  const col: BookCollection = {
    id: `col_${Date.now()}`,
    name: `合集 ${store.collections.length + 1}`,
    parentId: currentCollectionId.value,
    order: store.collections.length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    bookUrls: [],
  };
  await window.legado.saveCollection(col);
  await window.legado.moveBooksToCollection([srcUrl, targetBookUrl], col.id);
  await store.reloadBooks();
  store.toast(`已合并创建「${col.name}」`, 'success');
}

async function exportSingleBook(book: Book, format: 'txt' | 'zip') {
  const safeName = book.name.replace(/[\\/:*?"<>|]/g, '_');
  const dest = await window.legado.pickSaveFile({
    title: format === 'zip' ? '导出阅读C 完整归档 TXT-ZIP' : '导出纯文本 TXT',
    defaultName: `${safeName}.${format}`,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  });
  if (!dest) return;
  try {
    const res = await window.legado.exportBookFile(book.bookUrl, dest, format);
    store.toast(
      `导出完成：成功 ${res.exported}/${res.planned} 章（${Math.round(res.size / 1024)} KB）`,
      'success',
      3800,
    );
  } catch (e) {
    store.toast(`导出失败: ${(e as Error).message}`, 'error');
  }
}

async function onDropFiles(ev: DragEvent) {
  isDragOver.value = false;
  const files = Array.from(ev.dataTransfer?.files || []);
  const paths = files
    .map((f) => (f as File & { path?: string }).path)
    .filter((p): p is string => Boolean(p));
  if (!paths.length) return;
  try {
    const imported = await window.legado.importLocalBooks(paths);
    await store.reloadBooks();
    store.toast(`成功拖入 ${imported.length} 本本地书籍`, 'success');
  } catch (e) {
    store.toast(`导入失败: ${(e as Error).message}`, 'error');
  }
}

async function refreshAllBooks() {
  refreshing.value = true;
  let updated = 0;
  try {
    for (const b of store.books.filter((x) => x.origin !== 'loc_book' && x.canUpdate)) {
      try {
        await window.legado.refreshChapters(b.bookUrl);
        updated++;
      } catch {
        // continue
      }
    }
    await store.reloadBooks();
    store.toast(`书架更新完成（已检查 ${updated} 本在线书）`, 'success');
  } finally {
    refreshing.value = false;
  }
}

function openCreateCollection() {
  editingCollection.value = null;
  collectionNameInput.value = '';
  collectionDialogOpen.value = true;
}

function openRenameCollection() {
  if (!currentCollection.value) return;
  editingCollection.value = currentCollection.value;
  collectionNameInput.value = currentCollection.value.name;
  collectionDialogOpen.value = true;
}

function openCollectionMenu(col: BookCollection) {
  editingCollection.value = col;
  collectionNameInput.value = col.name;
  collectionDialogOpen.value = true;
}

async function confirmCollectionDialog() {
  const name = collectionNameInput.value.trim();
  if (!name) return;
  const col: BookCollection = editingCollection.value
    ? { ...editingCollection.value, name }
    : {
        id: `col_${Date.now()}`,
        name,
        parentId: currentCollectionId.value,
        order: store.collections.length,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        bookUrls: [],
      };
  await window.legado.saveCollection(col);
  await store.reloadBooks();
  collectionDialogOpen.value = false;
  store.toast(editingCollection.value ? '合集已更新' : `已创建合集「${name}」`, 'success');
}

async function deleteEditingCollection() {
  if (!editingCollection.value) return;
  const id = editingCollection.value.id;
  if (currentCollectionId.value === id) currentCollectionId.value = editingCollection.value.parentId;
  await window.legado.deleteCollection(id);
  await store.reloadBooks();
  collectionDialogOpen.value = false;
  store.toast('已解散合集，内部书籍已释放回上级书架', 'success');
}

function openMoveToCollectionDialog() {
  moveColDialogOpen.value = true;
}

async function moveSelectedIntoCollection(colId: string) {
  await window.legado.moveBooksToCollection(Array.from(selectedUrls.value), colId);
  await store.reloadBooks();
  moveColDialogOpen.value = false;
  exitSelectMode();
  store.toast('已将选中书籍移入合集', 'success');
}

async function createNewColWithSelected() {
  const col: BookCollection = {
    id: `col_${Date.now()}`,
    name: `合集 ${store.collections.length + 1}`,
    parentId: currentCollectionId.value,
    order: store.collections.length,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    bookUrls: [],
  };
  await window.legado.saveCollection(col);
  await window.legado.moveBooksToCollection(Array.from(selectedUrls.value), col.id);
  await store.reloadBooks();
  moveColDialogOpen.value = false;
  exitSelectMode();
  store.toast(`已创建「${col.name}」并移入选中书籍`, 'success');
}

async function moveSelectedToRoot() {
  await window.legado.moveBooksToCollection(Array.from(selectedUrls.value), null);
  await store.reloadBooks();
  exitSelectMode();
  store.toast('已放回书架主页', 'success');
}

async function createShortcutsForSelected() {
  for (const url of selectedUrls.value) {
    await window.legado.createShortcut(url, currentCollectionId.value);
  }
  await store.reloadBooks();
  exitSelectMode();
  store.toast('已创建快捷方式', 'success');
}

async function handleFusionAction() {
  try {
    if (canUnfuse.value) {
      const cnt = await window.legado.clearAudioTextFusion(selectedBooks.value[0].bookUrl);
      store.toast(`已取消书源融合（清除 ${cnt} 章评论 overlay）`, 'success');
      exitSelectMode();
      return;
    }
    if (!canFuse.value) return;
    const audio = selectedBooks.value.find((b) => b.mediaType === 1)!;
    const text = selectedBooks.value.find((b) => b.mediaType === 0)!;
    const res = await window.legado.fuseAudioAndTextBooks(audio.bookUrl, text.bookUrl);
    store.toast(
      `书源融合完成：匹配 ${res.matchedChapters} 章，注入 ${res.fusedBubbles} 个段评气泡`,
      'success',
    );
    exitSelectMode();
  } catch (e) {
    store.toast(`融合失败: ${(e as Error).message}`, 'error');
  }
}

async function deleteSelectedBooks() {
  for (const u of selectedUrls.value) {
    await window.legado.deleteBook(u);
  }
  await store.reloadBooks();
  exitSelectMode();
  store.toast('已移出选中书籍', 'info');
}

async function createCustomGroup() {
  const name = newGroupName.value.trim();
  if (!name) return;
  const maxId = Math.max(0, ...store.bookGroups.map((g) => g.groupId));
  await window.legado.saveBookGroup({
    groupId: maxId + 1,
    groupName: name,
    order: store.bookGroups.length,
    enableRefresh: true,
    show: true,
    bookSort: -1,
  });
  await store.reloadBooks();
  newGroupName.value = '';
  newGroupDialog.value = false;
  store.toast(`已创建分组「${name}」`, 'success');
}

function openBookDetail(book: Book) {
  store.openBookInfo(book);
}

async function updateBookGroup(book: Book, groupId: number) {
  await window.legado.saveBook({ ...book, group: groupId });
  await store.reloadBooks();
  detailBook.value = store.books.find((b) => b.bookUrl === book.bookUrl) || null;
}

async function removeSingleBook(book: Book) {
  await window.legado.deleteBook(book.bookUrl);
  await store.reloadBooks();
  detailDialogOpen.value = false;
  store.toast(`已移除《${book.name}》`);
}

async function cacheNext50(book: Book) {
  store.toast(`正在后台缓存《${book.name}》后 50 章...`);
  try {
    const res = await window.legado.cacheChaptersBatch(
      book.bookUrl,
      book.durChapterIndex || 0,
      (book.durChapterIndex || 0) + 49,
    );
    store.toast(`缓存完成：成功 ${res.done} 章，失败 ${res.failed} 章`, 'success');
  } catch (e) {
    store.toast(`缓存失败: ${(e as Error).message}`, 'error');
  }
}
</script>

<style scoped>
.shelf-page {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 18px 86px;
}

.shelf-header {
  position: relative;
  z-index: 40;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.sh-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.media-select {
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 17px;
  font-weight: 700;
  cursor: pointer;
  outline: none;
}

.sh-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.sh-title.clickable {
  cursor: pointer;
}

.sh-count {
  font-size: 13px;
  color: var(--lc-text-muted);
  font-weight: 500;
}

.sh-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.shelf-filter {
  width: 170px;
  height: 30px;
  padding: 4px 10px;
  font-size: 12.5px;
}

.group-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.add-group {
  border-style: dashed;
}

.shelf-content {
  flex: 1;
  padding-right: 4px;
}

.shelf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
  gap: 18px 16px;
  padding: 6px 2px 24px;
}

.book-card,
.col-card {
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: transform 0.16s ease;
}

.book-card:hover,
.col-card:hover {
  transform: translateY(-3px);
}

.book-card.drop-target,
.col-card.drop-target {
  outline: 2px solid var(--lc-accent);
  outline-offset: 4px;
  border-radius: 12px;
  transform: scale(1.03);
}

.cover-wrap {
  position: relative;
}

.select-ring {
  position: absolute;
  right: 8px;
  top: 8px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid var(--lc-accent);
  background: rgba(255, 255, 255, 0.86);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
}

.select-ring.checked {
  background: var(--lc-accent);
}

.col-collage {
  width: 100%;
  aspect-ratio: 3 / 4.1;
  padding: 8px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr;
  gap: 6px;
}

.mini-cover {
  overflow: hidden;
  border-radius: 5px;
}

.mini-empty {
  grid-column: 1 / -1;
  grid-row: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--lc-text-muted);
}

.card-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-sub {
  font-size: 11.5px;
  color: var(--lc-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.shelf-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.list-row {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  gap: 14px;
  cursor: pointer;
}

.list-row.selected {
  border-color: var(--lc-accent);
}

.list-folder-icon {
  width: 56px;
  height: 76px;
  border-radius: 8px;
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
  display: flex;
  align-items: center;
  justify-content: center;
}

.list-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.list-title {
  font-size: 14.5px;
  font-weight: 700;
}

.list-sub,
.list-progress {
  font-size: 12px;
  color: var(--lc-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.empty-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--lc-text);
}

.empty-sub {
  font-size: 13px;
}

.empty-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

.drop-overlay {
  position: absolute;
  inset: 12px;
  border-radius: 16px;
  border: 2px dashed var(--lc-accent);
  background: rgba(10, 132, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 60;
  pointer-events: none;
}

.drop-box {
  padding: 18px 28px;
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 15px;
  font-weight: 700;
  color: var(--lc-accent);
}

.col-picker-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.col-pick-row {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  gap: 12px;
  cursor: pointer;
  text-align: left;
  color: var(--lc-text);
}

.col-pick-name {
  font-weight: 600;
  font-size: 13.5px;
}

.col-pick-cnt {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.detail-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.detail-top {
  display: flex;
  gap: 16px;
}

.detail-meta {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

.detail-group-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.detail-intro {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--lc-text-secondary);
  white-space: pre-wrap;
}

.shelf-overflow {
  position: absolute;
  right: 0;
  top: 42px;
  min-width: 196px;
  padding: 6px;
  z-index: 80;
  background: rgba(var(--lc-surface-rgb), 0.96);
  box-shadow: var(--lc-shadow-md);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.so-item {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 9px 12px;
  border-radius: 9px;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.so-item:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.select-bottom-bar {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 60;
  height: 70px;
  min-width: min(520px, 92vw);
  padding: 0 18px;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  align-items: center;
  gap: 6px;
}

.sbb-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  height: 54px;
  border-radius: 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.sbb-btn:hover:not(:disabled) {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.sbb-btn.danger:hover:not(:disabled) {
  color: var(--lc-danger);
}

.sbb-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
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
