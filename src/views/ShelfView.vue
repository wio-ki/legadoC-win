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
          <button class="so-item" @click="shelfMenuOpen = false; openCreateGroupDir(currentGroupDirId)">新增分组目录</button>
          <button class="so-item" @click="shelfMenuOpen = false; openCreateCollection()">新建合集</button>
          <button class="so-item" @click="shelfMenuOpen = false; toggleLayout()">
            书架布局（当前：{{ store.settings.bookshelfLayout === 'grid' ? '网格' : '列表' }}）
          </button>
          <button class="so-item" @click="shelfMenuOpen = false; openSubPage('cache')">缓存 / 导出</button>
          <button class="so-item" @click="shelfMenuOpen = false; openSubPage('logs')">日志</button>
        </div>
      </div>
    </div>

    <!-- 精简 4 分区标签条：最近 / 已有分组 / 未分组 / 更新失败 -->
    <div v-if="!currentCollection" class="group-bar">
      <div class="group-tabs">
        <button
          class="lc-chip"
          :class="{ active: activeSection === 'recent' }"
          @click="switchSection('recent')"
        >
          最近
        </button>
        <button
          class="lc-chip"
          :class="{ active: activeSection === 'groups' }"
          @click="switchSection('groups')"
        >
          已有分组
          <span v-if="customGroups.length" class="chip-cnt">({{ customGroups.length }})</span>
        </button>
        <button
          class="lc-chip"
          :class="{ active: activeSection === 'ungrouped' }"
          @click="switchSection('ungrouped')"
        >
          未分组
          <span v-if="ungroupedCount" class="chip-cnt">({{ ungroupedCount }})</span>
        </button>
        <button
          class="lc-chip"
          :class="{ active: activeSection === 'error', 'chip-danger': errorBooksCount > 0 && activeSection !== 'error' }"
          @click="switchSection('error')"
        >
          更新失败
          <span v-if="errorBooksCount" class="chip-cnt">({{ errorBooksCount }})</span>
        </button>
      </div>

      <!-- 最近视图条数调节 -->
      <div v-if="activeSection === 'recent' && !filterText.trim()" class="bar-extra">
        <span class="bar-hint">最近阅读</span>
        <button
          v-for="opt in RECENT_LIMIT_OPTIONS"
          :key="opt.value"
          class="mini-pill"
          :class="{ active: recentLimit === opt.value }"
          @click="recentLimit = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>

      <!-- 更新失败快捷操作 -->
      <div v-else-if="activeSection === 'error' && errorBooksCount > 0" class="bar-extra">
        <button class="lc-btn sm primary" :disabled="refreshing" @click="retryFailedBooks">
          <RefreshCw :size="13" :class="{ spin: refreshing }" />
          <span>重试失败项</span>
        </button>
        <button class="lc-btn sm ghost" :disabled="refreshing" @click="clearAllUpdateErrors">
          清空标记
        </button>
      </div>
    </div>

    <!-- 「已有分组」文件目录式面包屑与新增目录条 -->
    <div v-if="!currentCollection && activeSection === 'groups'" class="dir-bar lc-surface">
      <div class="dir-crumbs">
        <button
          v-if="currentGroupDirId !== null"
          class="lc-icon-btn sm-btn"
          title="返回上级目录"
          @click="goParentGroupDir"
        >
          <ArrowLeft :size="16" />
        </button>
        <button
          class="crumb-btn"
          :class="{ current: currentGroupDirId === null }"
          @click="enterGroupDir(null)"
        >
          <Folder :size="14" />
          <span>已有分组</span>
        </button>
        <template v-for="(crumb, idx) in groupBreadcrumbs" :key="crumb.groupId">
          <ChevronRight :size="13" class="crumb-sep" />
          <button
            class="crumb-btn"
            :class="{ current: idx === groupBreadcrumbs.length - 1 }"
            @click="enterGroupDir(crumb.groupId)"
          >
            {{ crumb.groupName }}
          </button>
        </template>
      </div>

      <div class="dir-actions">
        <button
          v-if="currentGroupDir"
          class="lc-btn sm ghost"
          @click="openManageGroupDir(currentGroupDir)"
        >
          管理目录
        </button>
        <button class="lc-btn sm primary" @click="openCreateGroupDir(currentGroupDirId)">
          <FolderPlus :size="14" />
          <span>{{ currentGroupDirId ? '新增子目录' : '新增目录' }}</span>
        </button>
      </div>
    </div>

    <!-- 主内容区域：目录 + 合集 + 书籍 -->
    <div ref="shelfScrollRef" class="shelf-content lc-scroll" @scroll.passive="onShelfScroll">
      <div
        v-if="childGroupDirs.length === 0 && childCollections.length === 0 && visibleBooks.length === 0"
        class="lc-empty shelf-empty"
      >
        <BookOpen :size="48" stroke-width="1.4" />
        <div class="empty-title">{{ emptyStateTitle }}</div>
        <div class="empty-sub">{{ emptyStateSub }}</div>
        <div class="empty-actions">
          <button
            v-if="activeSection === 'groups' && !currentCollection"
            class="lc-btn primary"
            @click="openCreateGroupDir(currentGroupDirId)"
          >
            {{ currentGroupDirId ? '新增子目录' : '新增分组目录' }}
          </button>
          <button
            v-else-if="activeSection === 'error'"
            class="lc-btn primary"
            :disabled="refreshing"
            @click="refreshAllBooks"
          >
            检查书架更新
          </button>
          <template v-else>
            <button class="lc-btn primary" @click="pickLocalBooks">导入本地书籍</button>
            <button class="lc-btn" @click="store.openSearch()">在线搜书</button>
            <button class="lc-btn" @click="openSubPage('sources')">导入书源</button>
          </template>
        </div>
      </div>

      <!-- 网格视图 -->
      <div v-else-if="store.settings.bookshelfLayout === 'grid'" class="shelf-grid">
        <!-- 多级分组目录卡片（仅在「已有分组」中显示，支持拖入书籍 & 右键管理） -->
        <div
          v-for="dir in childGroupDirs"
          :key="`dir_${dir.groupId}`"
          class="col-card"
          :class="{ 'drop-target': dragHoverGroupDirId === dir.groupId }"
          @click="enterGroupDir(dir.groupId)"
          @contextmenu.prevent="openManageGroupDir(dir)"
          @dragover.prevent="draggingBookUrl && (dragHoverGroupDirId = dir.groupId)"
          @dragleave="dragHoverGroupDirId === dir.groupId && (dragHoverGroupDirId = null)"
          @drop.prevent.stop="onDropBookToGroupDir(dir.groupId)"
        >
          <div class="col-collage lc-surface dir-folder-card">
            <div v-for="(coverBook, idx) in getGroupDirPreviewBooks(dir.groupId)" :key="idx" class="mini-cover">
              <BookCover
                :name="coverBook.name"
                :author="coverBook.author"
                :cover-url="coverBook.customCoverUrl || coverBook.coverUrl"
                :media-type="coverBook.mediaType"
              />
            </div>
            <div v-if="getGroupDirPreviewBooks(dir.groupId).length === 0" class="mini-empty">
              <Folder :size="30" />
            </div>
            <button
              class="dir-manage-dot"
              title="重命名 / 移动 / 删除目录"
              @click.stop="openManageGroupDir(dir)"
            >
              <MoreVertical :size="14" />
            </button>
          </div>
          <div class="card-title" :title="dir.groupName">{{ dir.groupName }}</div>
          <div class="card-sub">{{ formatGroupDirSub(dir.groupId) }}</div>
        </div>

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
              :unread-count="getUnreadCount(item.book)"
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
          v-for="dir in childGroupDirs"
          :key="`ldir_${dir.groupId}`"
          class="list-row lc-surface"
          :class="{ 'drop-target': dragHoverGroupDirId === dir.groupId }"
          @click="enterGroupDir(dir.groupId)"
          @contextmenu.prevent="openManageGroupDir(dir)"
          @dragover.prevent="draggingBookUrl && (dragHoverGroupDirId = dir.groupId)"
          @dragleave="dragHoverGroupDirId === dir.groupId && (dragHoverGroupDirId = null)"
          @drop.prevent.stop="onDropBookToGroupDir(dir.groupId)"
        >
          <div class="list-folder-icon">
            <Folder :size="24" />
          </div>
          <div class="list-meta">
            <div class="list-title">{{ dir.groupName }}</div>
            <div class="list-sub">分组目录 · {{ formatGroupDirSub(dir.groupId) }}</div>
          </div>
          <button class="lc-btn sm ghost" @click.stop="openManageGroupDir(dir)">管理</button>
        </div>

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
          <span
            v-if="getUnreadCount(item.book) > 0"
            class="list-unread-badge"
            :title="`未读 ${getUnreadCount(item.book)}`"
          >
            {{ getUnreadCount(item.book) }}
          </span>
          <button class="lc-btn sm" @click.stop="openBookDetail(item.book)">详情</button>
        </div>
      </div>

      <div
        v-if="activeSection === 'recent' && !filterText.trim() && recentLimit > 0 && recentTotalCount > visibleBooks.length"
        class="recent-more-wrap"
      >
        <button class="lc-btn sm" @click="recentLimit = 0">
          展开全部最近记录 ({{ recentTotalCount }})
        </button>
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
        @click="openBatchGroupDialog"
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

    <!-- 批量加入分组弹窗（支持多选加入多个分组目录 + 新增根目录/子目录） -->
    <GlassDialog v-model:open="batchGroupDialogOpen" title="加入分组目录（支持多选）" width="460px">
      <div class="batch-grp-hint">勾选目标目录后可「追加加入」（保留原有分组）或「覆盖为所选」</div>
      <div class="col-picker-list lc-scroll">
        <button
          v-for="item in flatGroupOptions"
          :key="item.groupId"
          class="col-pick-row lc-surface"
          :class="{ active: batchSelectedGroupIds.has(item.groupId) }"
          @click="toggleBatchTargetGroup(item.groupId)"
        >
          <Folder :size="15" />
          <span class="batch-grp-name">{{ item.label }}</span>
          <Check v-if="batchSelectedGroupIds.has(item.groupId)" :size="15" />
        </button>
        <div v-if="flatGroupOptions.length === 0" class="lc-empty" style="padding: 20px">
          暂无分组目录，点击下方「新增目录」创建
        </div>
      </div>
      <template #footer>
        <button class="lc-btn" @click="openCreateGroupDirFromBatch">
          <FolderPlus :size="14" />
          <span>新增目录</span>
        </button>
        <button
          v-if="activeSection === 'groups' && currentGroupDir"
          class="lc-btn"
          @click="removeSelectedFromCurrentGroupDir"
        >
          移出「{{ currentGroupDir.groupName }}」
        </button>
        <button class="lc-btn" @click="applyBatchGroups([], 'replace')">设为未分组</button>
        <button
          class="lc-btn"
          :disabled="!batchSelectedGroupIds.size"
          @click="applyBatchGroups(Array.from(batchSelectedGroupIds), 'replace')"
        >
          覆盖为所选
        </button>
        <button
          class="lc-btn primary"
          :disabled="!batchSelectedGroupIds.size"
          @click="applyBatchGroups(Array.from(batchSelectedGroupIds), 'append')"
        >
          追加加入 ({{ batchSelectedGroupIds.size }})
        </button>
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

    <!-- 无头弹窗：新建 / 编辑多级分组目录 -->
    <GlassDialog
      v-model:open="groupDirDialogOpen"
      :title="editingGroupDir ? '管理分组目录' : '新增分组目录'"
      width="420px"
    >
      <div class="dir-form-stack">
        <label class="dir-field">
          <span>目录名称</span>
          <input
            v-model="groupDirNameInput"
            class="lc-input"
            placeholder="如：追更中、短剧、甜文..."
            autofocus
            @keydown.enter="confirmGroupDirDialog"
          />
        </label>
        <label class="dir-field">
          <span>上级目录</span>
          <select v-model.number="groupDirParentInput" class="lc-select">
            <option :value="0">已有分组（根目录）</option>
            <option
              v-for="opt in validParentGroupOptions"
              :key="opt.groupId"
              :value="opt.groupId"
            >
              {{ opt.label }}
            </option>
          </select>
        </label>
      </div>
      <template #footer>
        <button
          v-if="editingGroupDir"
          class="lc-btn danger"
          @click="deleteEditingGroupDir"
        >
          删除目录
        </button>
        <button class="lc-btn" @click="reopenBatchAfterCreateDir = false; groupDirDialogOpen = false">取消</button>
        <button class="lc-btn primary" @click="confirmGroupDirDialog">
          {{ editingGroupDir ? '保存' : '创建' }}
        </button>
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
              <div class="detail-group-chips">
                <button
                  v-for="opt in flatGroupOptions"
                  :key="opt.groupId"
                  class="mini-pill"
                  :class="{ active: getBookGroupIds(detailBook, customGroupIdSet).includes(opt.groupId) }"
                  @click="toggleDetailBookGroup(detailBook, opt.groupId)"
                >
                  {{ opt.label }}
                </button>
                <button class="mini-pill" @click="openCreateGroupDir(null)">+ 新增目录</button>
              </div>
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
  ChevronRight,
  CornerUpRight,
  Folder,
  FolderPlus,
  Home,
  Info,
  Layers,
  MoreVertical,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-vue-next';
import { useAppStore, type ShelfSection } from '@/stores/appStore';
import {
  BookType,
  getBookGroupIds,
  withBookGroupIds,
  type Book,
  type BookCollection,
  type BookGroup,
} from '../../shared/types';
import BookCover from '@/components/BookCover.vue';
import GlassDialog from '@/components/GlassDialog.vue';

const RECENT_LIMIT_OPTIONS = [
  { value: 8, label: '8' },
  { value: 12, label: '12' },
  { value: 24, label: '24' },
  { value: 0, label: '全部' },
] as const;

const store = useAppStore();
const shelfScrollRef = ref<HTMLElement | null>(null);

const primaryMediaFilter = computed({
  get: () => store.shelfSession.primaryMediaFilter,
  set: (v: number) => {
    store.shelfSession.primaryMediaFilter = v;
  },
});
const activeSection = computed<ShelfSection>({
  get: () => store.shelfSession.activeSection,
  set: (v: ShelfSection) => {
    store.shelfSession.activeSection = v;
  },
});
const currentGroupDirId = computed<number | null>({
  get: () => store.shelfSession.currentGroupDirId,
  set: (v: number | null) => {
    store.shelfSession.currentGroupDirId = v;
  },
});
const recentLimit = computed<number>({
  get: () => store.shelfSession.recentLimit,
  set: (v: number) => {
    store.shelfSession.recentLimit = v;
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
const batchSelectedGroupIds = ref<Set<number>>(new Set());
const reopenBatchAfterCreateDir = ref(false);
const selectedUrls = ref<Set<string>>(new Set());
const refreshing = ref(false);
const isDragOver = ref(false);

const collectionDialogOpen = ref(false);
const editingCollection = ref<BookCollection | null>(null);
const collectionNameInput = ref('');
const moveColDialogOpen = ref(false);
const groupDirDialogOpen = ref(false);
const editingGroupDir = ref<BookGroup | null>(null);
const groupDirNameInput = ref('');
const groupDirParentInput = ref<number>(0);
const detailDialogOpen = ref(false);
const detailBook = ref<Book | null>(null);
const draggingBookUrl = ref<string | null>(null);
const dragHoverColId = ref<string | null>(null);
const dragHoverGroupDirId = ref<number | null>(null);
const dragHoverBookUrl = ref<string | null>(null);

const customGroups = computed(() =>
  store.bookGroups
    .filter((g) => g.groupId > 0)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.groupId - b.groupId),
);

const customGroupIdSet = computed(() => new Set(customGroups.value.map((g) => g.groupId)));

const currentGroupDir = computed(() =>
  currentGroupDirId.value !== null
    ? customGroups.value.find((g) => g.groupId === currentGroupDirId.value) || null
    : null,
);

const groupBreadcrumbs = computed<BookGroup[]>(() => {
  const trail: BookGroup[] = [];
  const visited = new Set<number>();
  let cur = currentGroupDirId.value;
  while (cur !== null && cur > 0 && !visited.has(cur)) {
    visited.add(cur);
    const g = customGroups.value.find((x) => x.groupId === cur);
    if (!g) break;
    trail.unshift(g);
    cur = g.parentId && g.parentId > 0 && customGroupIdSet.value.has(g.parentId) ? g.parentId : null;
  }
  return trail;
});

function getUnreadCount(book: Book): number {
  return Math.max(0, (book.totalChapterNum || 0) - (book.durChapterIndex || 0) - 1);
}

function getNormalizedParentId(g: BookGroup): number | null {
  if (!g.parentId || g.parentId <= 0 || !customGroupIdSet.value.has(g.parentId)) return null;
  return g.parentId;
}

function getGroupPathLabel(groupId: number): string {
  const parts: string[] = [];
  const visited = new Set<number>();
  let cur: number | null = groupId;
  while (cur !== null && cur > 0 && !visited.has(cur)) {
    visited.add(cur);
    const g = customGroups.value.find((x) => x.groupId === cur);
    if (!g) break;
    parts.unshift(g.groupName);
    cur = getNormalizedParentId(g);
  }
  return parts.join(' / ');
}

function isGroupDescendantOrSelf(ancestorId: number, candidateId: number): boolean {
  let cur: number | null = candidateId;
  const visited = new Set<number>();
  while (cur !== null && cur > 0 && !visited.has(cur)) {
    if (cur === ancestorId) return true;
    visited.add(cur);
    const g = customGroups.value.find((x) => x.groupId === cur);
    cur = g ? getNormalizedParentId(g) : null;
  }
  return false;
}

const flatGroupOptions = computed(() =>
  customGroups.value
    .map((g) => ({
      groupId: g.groupId,
      label: getGroupPathLabel(g.groupId),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN')),
);

const validParentGroupOptions = computed(() => {
  const editing = editingGroupDir.value;
  if (!editing) return flatGroupOptions.value;
  return flatGroupOptions.value.filter(
    (opt) => !isGroupDescendantOrSelf(editing.groupId, opt.groupId),
  );
});

const childGroupDirs = computed<BookGroup[]>(() => {
  if (currentCollection.value || activeSection.value !== 'groups') return [];
  const q = filterText.value.trim().toLowerCase();
  const targetParent = currentGroupDirId.value;
  return customGroups.value.filter((g) => {
    if (getNormalizedParentId(g) !== targetParent) return false;
    if (!q) return true;
    return g.groupName.toLowerCase().includes(q);
  });
});

function collectSubtreeGroupIds(rootId: number): Set<number> {
  const ids = new Set<number>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const g of customGroups.value) {
      const pid = getNormalizedParentId(g);
      if (pid !== null && ids.has(pid) && !ids.has(g.groupId)) {
        ids.add(g.groupId);
        changed = true;
      }
    }
  }
  return ids;
}

function getGroupDirPreviewBooks(groupId: number): Book[] {
  const ids = collectSubtreeGroupIds(groupId);
  return store.books
    .filter((b) => getBookGroupIds(b, customGroupIdSet.value).some((id) => ids.has(id)))
    .sort((a, b) => (b.durChapterTime || 0) - (a.durChapterTime || 0))
    .slice(0, 4);
}

function countGroupDirSubDirs(groupId: number): number {
  return customGroups.value.filter((g) => getNormalizedParentId(g) === groupId).length;
}

function countGroupDirBooks(groupId: number): number {
  const ids = collectSubtreeGroupIds(groupId);
  return store.books.filter(
    (b) =>
      getBookGroupIds(b, customGroupIdSet.value).some((id) => ids.has(id)) &&
      (primaryMediaFilter.value === -1 || b.mediaType === primaryMediaFilter.value),
  ).length;
}

function formatGroupDirSub(groupId: number): string {
  const subDirs = countGroupDirSubDirs(groupId);
  const bookCount = countGroupDirBooks(groupId);
  if (subDirs > 0) return `${subDirs} 子目录 · ${bookCount} 本`;
  return `${bookCount} 本`;
}

function isBookUpdateError(b: Book): boolean {
  return b.origin !== 'loc_book' && ((b.type || 0) & BookType.updateError) !== 0;
}

function isBookUngrouped(b: Book): boolean {
  const hasValidGroup = getBookGroupIds(b, customGroupIdSet.value).length > 0;
  return !hasValidGroup && !allBooksInAnyCollection.value.has(b.bookUrl);
}

const currentCollection = computed(() =>
  currentCollectionId.value
    ? store.collections.find((c) => c.id === currentCollectionId.value) || null
    : null,
);

const childCollections = computed(() => {
  if (currentCollection.value) {
    return store.collections
      .filter((c) => (c.parentId || null) === currentCollectionId.value)
      .sort((a, b) => a.order - b.order);
  }
  // 已有分组根目录兼容显示历史嵌套合集，其他分区保持干净
  if (activeSection.value === 'groups' && currentGroupDirId.value === null) {
    return store.collections
      .filter((c) => (c.parentId || null) === null)
      .sort((a, b) => a.order - b.order);
  }
  return [];
});

const allBooksInAnyCollection = computed(() => {
  const s = new Set<string>();
  for (const c of store.collections) {
    for (const u of c.bookUrls) s.add(u);
  }
  return s;
});

const ungroupedCount = computed(() =>
  store.books.filter(
    (b) =>
      isBookUngrouped(b) &&
      (primaryMediaFilter.value === -1 || b.mediaType === primaryMediaFilter.value),
  ).length,
);

const errorBooksCount = computed(() =>
  store.books.filter(
    (b) =>
      isBookUpdateError(b) &&
      (primaryMediaFilter.value === -1 || b.mediaType === primaryMediaFilter.value),
  ).length,
);

interface ShelfBookItem {
  shelfKey: string;
  book: Book;
  shortcutId: number;
}

const recentAllMatchingBooks = computed<ShelfBookItem[]>(() => {
  const q = filterText.value.trim().toLowerCase();
  return store.books
    .filter((b) => {
      if (primaryMediaFilter.value !== -1 && b.mediaType !== primaryMediaFilter.value) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        (b.author || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (b.durChapterTime || 0) - (a.durChapterTime || 0))
    .map((book) => ({ shelfKey: book.bookUrl, book, shortcutId: 0 }));
});

const recentTotalCount = computed(() => recentAllMatchingBooks.value.length);

const visibleBooks = computed<ShelfBookItem[]>(() => {
  const q = filterText.value.trim().toLowerCase();

  if (currentCollection.value) {
    const list: ShelfBookItem[] = [];
    for (const url of currentCollection.value.bookUrls) {
      const b = store.books.find((x) => x.bookUrl === url);
      if (b) list.push({ shelfKey: b.bookUrl, book: b, shortcutId: 0 });
    }
    for (const sh of store.shortcuts.filter((s) => s.collectionId === currentCollection.value!.id)) {
      const b = store.books.find((x) => x.bookUrl === sh.bookUrl);
      if (b) list.push({ shelfKey: `shortcut:${sh.id}`, book: b, shortcutId: sh.id });
    }
    return list
      .filter((item) => {
        if (primaryMediaFilter.value !== -1 && item.book.mediaType !== primaryMediaFilter.value) return false;
        if (!q) return true;
        return (
          item.book.name.toLowerCase().includes(q) ||
          (item.book.author || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.book.durChapterTime || 0) - (a.book.durChapterTime || 0));
  }

  if (activeSection.value === 'recent') {
    const all = recentAllMatchingBooks.value;
    if (q || recentLimit.value <= 0) return all;
    return all.slice(0, recentLimit.value);
  }

  if (activeSection.value === 'groups') {
    if (currentGroupDirId.value === null) {
      // 根目录默认只以文件目录形式展示所有分组；输入搜索关键词时检索已分组书籍
      if (!q) return [];
      return store.books
        .filter(
          (b) =>
            getBookGroupIds(b, customGroupIdSet.value).length > 0 &&
            (primaryMediaFilter.value === -1 || b.mediaType === primaryMediaFilter.value) &&
            (b.name.toLowerCase().includes(q) || (b.author || '').toLowerCase().includes(q)),
        )
        .sort((a, b) => (b.durChapterTime || 0) - (a.durChapterTime || 0))
        .map((book) => ({ shelfKey: book.bookUrl, book, shortcutId: 0 }));
    }
    return store.books
      .filter((b) => {
        if (!getBookGroupIds(b, customGroupIdSet.value).includes(currentGroupDirId.value!)) return false;
        if (primaryMediaFilter.value !== -1 && b.mediaType !== primaryMediaFilter.value) return false;
        if (!q) return true;
        return (
          b.name.toLowerCase().includes(q) ||
          (b.author || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.durChapterTime || 0) - (a.durChapterTime || 0))
      .map((book) => ({ shelfKey: book.bookUrl, book, shortcutId: 0 }));
  }

  if (activeSection.value === 'ungrouped') {
    return store.books
      .filter((b) => {
        if (!isBookUngrouped(b)) return false;
        if (primaryMediaFilter.value !== -1 && b.mediaType !== primaryMediaFilter.value) return false;
        if (!q) return true;
        return (
          b.name.toLowerCase().includes(q) ||
          (b.author || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.durChapterTime || 0) - (a.durChapterTime || 0))
      .map((book) => ({ shelfKey: book.bookUrl, book, shortcutId: 0 }));
  }

  // activeSection === 'error': 仅收录书源更新失败的内容，绝不收录未失败内容
  return store.books
    .filter((b) => {
      if (!isBookUpdateError(b)) return false;
      if (primaryMediaFilter.value !== -1 && b.mediaType !== primaryMediaFilter.value) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        (b.author || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (b.lastCheckTime || 0) - (a.lastCheckTime || 0))
    .map((book) => ({ shelfKey: book.bookUrl, book, shortcutId: 0 }));
});

const emptyStateTitle = computed(() => {
  if (currentCollection.value) return '当前合集暂无书籍';
  if (activeSection.value === 'groups') {
    return currentGroupDir.value ? `「${currentGroupDir.value.groupName}」目录为空` : '暂无分组目录';
  }
  if (activeSection.value === 'ungrouped') return '暂无未分组内容';
  if (activeSection.value === 'error') return '暂无更新失败的内容';
  return '书架还是空的';
});

const emptyStateSub = computed(() => {
  if (activeSection.value === 'groups') {
    return currentGroupDir.value
      ? '可点击「新增子目录」继续分级，或在书籍详情 / 批量管理中将内容加入此目录'
      : '点击「新增目录」按题材或类型创建多级书架目录，告别顶部冗杂标签';
  }
  if (activeSection.value === 'ungrouped') {
    return '所有内容均已整理到对应分组目录中';
  }
  if (activeSection.value === 'error') {
    return '所有在线书源均更新正常，仅更新失败的内容会收录于此';
  }
  return '直接拖拽 TXT / EPUB / CBZ 文件到这里，或点击右下角搜索球在线搜书';
});

function switchSection(section: ShelfSection) {
  if (activeSection.value === section) {
    if (section === 'groups' && currentGroupDirId.value !== null) {
      currentGroupDirId.value = null;
      if (shelfScrollRef.value) shelfScrollRef.value.scrollTop = 0;
    }
    return;
  }
  activeSection.value = section;
  store.shelfSession.scrollTop = 0;
  if (shelfScrollRef.value) shelfScrollRef.value.scrollTop = 0;
}

function enterGroupDir(groupId: number | null) {
  currentGroupDirId.value = groupId;
  selectedUrls.value = new Set();
  store.shelfSession.scrollTop = 0;
  if (shelfScrollRef.value) shelfScrollRef.value.scrollTop = 0;
}

function goParentGroupDir() {
  if (!currentGroupDir.value) {
    enterGroupDir(null);
    return;
  }
  enterGroupDir(getNormalizedParentId(currentGroupDir.value));
}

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

function openBatchGroupDialog() {
  batchSelectedGroupIds.value = new Set();
  batchGroupDialogOpen.value = true;
}

function toggleBatchTargetGroup(groupId: number) {
  const next = new Set(batchSelectedGroupIds.value);
  if (next.has(groupId)) next.delete(groupId);
  else next.add(groupId);
  batchSelectedGroupIds.value = next;
}

function openCreateGroupDirFromBatch() {
  reopenBatchAfterCreateDir.value = true;
  batchGroupDialogOpen.value = false;
  openCreateGroupDir(currentGroupDirId.value);
}

async function applyBatchGroups(targetIds: number[], mode: 'append' | 'replace') {
  for (const b of selectedBooks.value) {
    const existing = getBookGroupIds(b, customGroupIdSet.value);
    const nextIds = mode === 'append' ? [...existing, ...targetIds] : targetIds;
    await window.legado.saveBook(withBookGroupIds(b, nextIds));
  }
  await store.reloadBooks();
  batchGroupDialogOpen.value = false;
  if (targetIds.length === 0) {
    store.toast(`已将 ${selectedBooks.value.length} 项设为未分组`, 'success');
  } else if (mode === 'append') {
    store.toast(`已将 ${selectedBooks.value.length} 项追加加入 ${targetIds.length} 个分组`, 'success');
  } else {
    store.toast(`已更新 ${selectedBooks.value.length} 项的分组`, 'success');
  }
  exitSelectMode();
}

async function removeSelectedFromCurrentGroupDir() {
  if (!currentGroupDirId.value) return;
  const dirId = currentGroupDirId.value;
  const dirName = currentGroupDir.value?.groupName || '当前目录';
  for (const b of selectedBooks.value) {
    const nextIds = getBookGroupIds(b, customGroupIdSet.value).filter((id) => id !== dirId);
    await window.legado.saveBook(withBookGroupIds(b, nextIds));
  }
  await store.reloadBooks();
  batchGroupDialogOpen.value = false;
  store.toast(`已将 ${selectedBooks.value.length} 项移出「${dirName}」`, 'success');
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
  // 若记住的合集或分组目录已被删除，自动回退到根目录
  if (
    currentCollectionId.value &&
    !store.collections.some((c) => c.id === currentCollectionId.value)
  ) {
    currentCollectionId.value = null;
  }
  if (
    currentGroupDirId.value !== null &&
    !customGroupIdSet.value.has(currentGroupDirId.value)
  ) {
    currentGroupDirId.value = null;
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
  dragHoverGroupDirId.value = null;
  dragHoverBookUrl.value = null;
}

async function onDropBookToGroupDir(groupId: number) {
  const srcUrl = draggingBookUrl.value;
  onBookDragEnd();
  if (!srcUrl) return;
  const targets = selectedUrls.value.has(srcUrl) ? Array.from(selectedUrls.value) : [srcUrl];
  const movingFromCurrentDir =
    activeSection.value === 'groups' &&
    currentGroupDirId.value !== null &&
    currentGroupDirId.value !== groupId;
  for (const url of targets) {
    const b = store.books.find((x) => x.bookUrl === url);
    if (!b) continue;
    const curIds = getBookGroupIds(b, customGroupIdSet.value);
    const baseIds = movingFromCurrentDir
      ? curIds.filter((id) => id !== currentGroupDirId.value)
      : curIds;
    await window.legado.saveBook(withBookGroupIds(b, [...baseIds, groupId]));
  }
  await store.reloadBooks();
  const dirName = customGroups.value.find((g) => g.groupId === groupId)?.groupName || '分组';
  store.toast(`已加入「${dirName}」(${targets.length} 本)`, 'success');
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

async function refreshBooksList(targets: Book[], label: string) {
  if (targets.length === 0) {
    store.toast('暂无可检查更新的在线书籍', 'info');
    return;
  }
  refreshing.value = true;
  let updated = 0;
  let failed = 0;
  try {
    for (const b of targets) {
      try {
        const chs = await window.legado.refreshChapters(b.bookUrl);
        if (chs.length > 0) updated++;
        else failed++;
      } catch {
        failed++;
      }
    }
    await store.reloadBooks();
    if (failed > 0) {
      store.toast(`${label}完成：成功 ${updated} 本，失败 ${failed} 本（已收录至「更新失败」）`, 'info', 3600);
    } else {
      store.toast(`${label}完成：成功更新 ${updated} 本在线书`, 'success');
    }
  } finally {
    refreshing.value = false;
  }
}

async function refreshAllBooks() {
  const targets = store.books.filter((x) => x.origin !== 'loc_book' && x.canUpdate);
  await refreshBooksList(targets, '书架更新');
}

async function retryFailedBooks() {
  const targets = store.books.filter((x) => isBookUpdateError(x));
  await refreshBooksList(targets, '重试更新失败');
}

async function clearAllUpdateErrors() {
  const targets = store.books.filter((x) => isBookUpdateError(x));
  for (const b of targets) {
    await window.legado.saveBook({ ...b, type: (b.type || BookType.text) & ~BookType.updateError });
  }
  await store.reloadBooks();
  store.toast('已清空更新失败标记', 'success');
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

function openCreateGroupDir(parentId: number | null = null) {
  editingGroupDir.value = null;
  groupDirNameInput.value = '';
  groupDirParentInput.value = parentId && parentId > 0 ? parentId : 0;
  groupDirDialogOpen.value = true;
}

function openManageGroupDir(group: BookGroup) {
  editingGroupDir.value = group;
  groupDirNameInput.value = group.groupName;
  groupDirParentInput.value = getNormalizedParentId(group) ?? 0;
  groupDirDialogOpen.value = true;
}

async function confirmGroupDirDialog() {
  const name = groupDirNameInput.value.trim();
  if (!name) return;
  const parentId = groupDirParentInput.value > 0 ? groupDirParentInput.value : null;
  try {
    if (editingGroupDir.value) {
      await window.legado.saveBookGroup({
        ...editingGroupDir.value,
        groupName: name,
        parentId,
      });
      await store.reloadBooks();
      groupDirDialogOpen.value = false;
      store.toast(`已更新目录「${name}」`, 'success');
    } else {
      const maxId = Math.max(0, ...store.bookGroups.map((g) => g.groupId));
      const newId = maxId + 1;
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
      groupDirDialogOpen.value = false;
      store.toast(`已创建目录「${name}」`, 'success');
      if (reopenBatchAfterCreateDir.value) {
        reopenBatchAfterCreateDir.value = false;
        const next = new Set(batchSelectedGroupIds.value);
        next.add(newId);
        batchSelectedGroupIds.value = next;
        batchGroupDialogOpen.value = true;
      }
    }
  } catch (e) {
    store.toast(`保存目录失败: ${(e as Error).message}`, 'error');
  }
}

async function deleteEditingGroupDir() {
  if (!editingGroupDir.value) return;
  const target = editingGroupDir.value;
  const parentId = getNormalizedParentId(target);
  if (currentGroupDirId.value === target.groupId) {
    currentGroupDirId.value = parentId;
  }
  await window.legado.deleteBookGroup(target.groupId);
  await store.reloadBooks();
  groupDirDialogOpen.value = false;
  store.toast(`已删除目录「${target.groupName}」，子目录与书籍已上移`, 'success');
}

function openBookDetail(book: Book) {
  store.openBookInfo(book);
}

async function toggleDetailBookGroup(book: Book, groupId: number) {
  const cur = getBookGroupIds(book, customGroupIdSet.value);
  const nextIds = cur.includes(groupId)
    ? cur.filter((id) => id !== groupId)
    : [...cur, groupId];
  await window.legado.saveBook(withBookGroupIds(book, nextIds));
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
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.group-tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.chip-cnt {
  margin-left: 3px;
  font-size: 11.5px;
  opacity: 0.78;
}

.chip-danger {
  color: var(--lc-danger);
  border-color: color-mix(in srgb, var(--lc-danger) 40%, transparent);
}

.bar-extra {
  display: flex;
  align-items: center;
  gap: 6px;
}

.bar-hint {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.mini-pill {
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.52);
  color: var(--lc-text-secondary);
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.mini-pill.active {
  background: var(--lc-accent);
  border-color: var(--lc-accent);
  color: #fff;
}

.dir-bar {
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.dir-crumbs {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  min-width: 0;
}

.sm-btn {
  width: 28px;
  height: 28px;
}

.crumb-btn {
  border: none;
  background: transparent;
  color: var(--lc-text-secondary);
  padding: 4px 8px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.crumb-btn:hover {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.crumb-btn.current {
  color: var(--lc-text);
  font-weight: 700;
}

.crumb-sep {
  color: var(--lc-text-muted);
  flex-shrink: 0;
}

.dir-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dir-folder-card {
  position: relative;
}

.dir-manage-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.42);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.col-card:hover .dir-manage-dot,
.dir-manage-dot:focus-visible {
  opacity: 1;
}

.dir-form-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dir-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.recent-more-wrap {
  display: flex;
  justify-content: center;
  padding: 4px 0 22px;
}

.batch-grp-hint {
  font-size: 12px;
  color: var(--lc-text-muted);
  margin-bottom: 8px;
}

.batch-grp-name {
  flex: 1;
  text-align: left;
}

.col-pick-row.active {
  border-color: var(--lc-accent);
  color: var(--lc-accent);
}

.detail-group-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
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

.list-unread-badge {
  min-width: 22px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--lc-accent);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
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
