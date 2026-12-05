<template>
  <div
    class="reader-root"
    :class="{ 'is-dark-paper': readerTheme.isDark, 'bubble-invert': store.settings.reviewBubbleInvert }"
    :style="{
      background: readerTheme.bg,
      color: readerTheme.text,
      '--rd-sub': readerTheme.subText,
      '--rd-accent': readerTheme.accent,
    }"
  >
    <!-- 顶部沉浸控制条 -->
    <header class="rd-topbar lc-surface" :class="{ hidden: !chromeVisible && !anyDrawerOpen }">
      <div class="tb-l">
        <button class="lc-icon-btn" title="返回书架 (Esc)" @click="exitReader">
          <ArrowLeft :size="18" />
        </button>
        <div class="rd-book-meta">
          <div class="rd-book-name">{{ book?.name }}</div>
          <div class="rd-ch-name">
            {{ currentChapter?.title || '加载中...' }}
            <span v-if="chapters.length"> ({{ chapterIndex + 1 }}/{{ chapters.length }})</span>
          </div>
        </div>
      </div>

      <div class="tb-r">
        <button class="lc-btn sm" title="目录 (T)" @click="openDrawer('toc')">
          <List :size="14" />
          <span>目录</span>
        </button>
        <button class="lc-btn sm" title="全书搜索 (Ctrl+F)" @click="openDrawer('find')">
          <Search :size="14" />
          <span>搜正文</span>
        </button>
        <button class="lc-btn sm" title="书签 (B)" @click="openDrawer('bookmark')">
          <BookmarkIcon :size="14" />
          <span>书签</span>
        </button>
        <button
          class="lc-btn sm"
          :class="{ primary: tts.playing.value }"
          title="听书朗读"
          @click="toggleTts"
        >
          <Headphones :size="14" />
          <span>{{ tts.playing.value ? '停听' : '听书' }}</span>
        </button>
        <button
          class="lc-btn sm"
          :class="{ primary: autoRead.active.value }"
          title="番茄风自动阅读 (R)"
          @click="autoRead.toggle()"
        >
          <Play :size="14" />
          <span>{{ autoRead.active.value ? '停自动' : '自动读' }}</span>
        </button>
        <button class="lc-btn sm" title="AI 章节净化" :disabled="purifying" @click="runAiPurify">
          <Sparkles :size="14" />
          <span>{{ purifying ? '净化中' : 'AI净化' }}</span>
        </button>
        <button
          class="lc-btn sm"
          :class="{ primary: activeDrawer === 'ai' }"
          title="悬浮 AI 伴读面板"
          @click="openFloatingAi('')"
        >
          <Bot :size="14" />
          <span>伴读AI</span>
        </button>
        <button v-if="book?.origin !== 'loc_book'" class="lc-btn sm" title="换源" @click="openChangeSource">
          <RefreshCw :size="14" />
          <span>换源</span>
        </button>
        <button class="lc-btn sm" title="插入多媒体配图" @click="insertIllustration">
          <ImagePlus :size="14" />
          <span>插图</span>
        </button>
        <button class="lc-btn sm" title="排版与翻页模式" @click="openDrawer('settings')">
          <SlidersHorizontal :size="14" />
          <span>排版</span>
        </button>
      </div>
    </header>

    <!-- 覆盖翻页自动阅读进度线 -->
    <div
      v-if="autoRead.active.value && store.settings.autoReadMode === 'cover'"
      class="cover-scan-line"
      :style="{ top: `${autoRead.coverProgress.value}%` }"
    />

    <!-- 有声书原生播放器条 -->
    <div v-if="chapterAudioUrl" class="audio-bar lc-glass-pill">
      <Headphones :size="16" />
      <span>有声书源音频</span>
      <audio :src="chapterAudioUrl" controls autoplay class="audio-el" />
    </div>

    <!-- 主正文视口（支持：上下无缝连读 / 单页翻页 / Windows 宽屏双栏翻页） -->
    <main
      ref="scrollRef"
      class="rd-viewport"
      :class="[
        store.settings.pageMode === 'scroll' ? 'mode-scroll lc-scroll' : 'mode-paged',
        store.settings.pageMode === 'double' ? 'mode-double' : '',
      ]"
      @wheel="onViewportWheel"
      @click="onCanvasClick"
      @mouseup="onTextSelection"
    >
      <article
        ref="articleRef"
        class="rd-article"
        :style="articleStyle"
      >
        <h1 class="rd-title">{{ currentChapter?.title || book?.name }}</h1>

        <div v-if="loadingChapter" class="rd-loading">正在加载章节正文...</div>
        <div v-else-if="loadError" class="rd-error">
          <div>{{ loadError }}</div>
          <button class="lc-btn primary" @click="loadChapter(chapterIndex, true)">重新加载</button>
        </div>

        <template v-else>
          <div
            v-for="p in paragraphs"
            :key="p.index"
            :ref="(el) => setParaRef(p.index, el as HTMLElement | null)"
            class="rd-para-wrap"
            :class="{
              'tts-active': tts.currentIndex.value === p.index,
              'find-flash': highlightedParaIndex === p.index,
            }"
            :style="{ marginBottom: `${store.settings.paragraphSpacing}px` }"
          >
            <div v-if="p.images.length" class="rd-img-group">
              <img
                v-for="(src, idx) in p.images"
                :key="idx"
                :src="src"
                class="rd-content-img"
                loading="lazy"
                alt=""
              />
            </div>

            <p v-if="p.text" class="rd-para" :class="{ indent: store.settings.paragraphIndent }">
              <span v-html="renderHighlightedText(p.text)" />
              <button
                v-if="store.settings.showReviewBubbles"
                class="review-bubble-btn"
                :class="{ zero: getBubbleCount(p) === 0 }"
                :title="getBubbleCount(p) > 0 ? `查看 ${getBubbleCount(p)} 条段评` : '添加段评'"
                @click.stop="openReviewForParagraph(p)"
              >
                <MessageSquare :size="11" />
                <span>{{ getBubbleCount(p) }}</span>
              </button>
            </p>

            <div
              v-for="ill in illustrationsAt(p.index)"
              :key="ill.id"
              class="rd-ill-card"
              :class="`layout-${ill.layoutType}`"
            >
              <img v-for="(img, idx) in ill.images" :key="idx" :src="img" class="rd-ill-img" alt="" />
              <div class="rd-ill-foot">
                <span>{{ ill.note || '多媒体配图' }}</span>
                <button class="lc-btn sm ghost danger" @click.stop="removeIllustration(ill.id)">移除</button>
              </div>
            </div>
          </div>

          <div
            v-for="ill in illustrationsAt(-1)"
            :key="ill.id"
            class="rd-ill-card"
            :class="`layout-${ill.layoutType}`"
          >
            <img v-for="(img, idx) in ill.images" :key="idx" :src="img" class="rd-ill-img" alt="" />
          </div>

          <!-- 滚屏模式章节切换栏 -->
          <footer v-if="store.settings.pageMode === 'scroll'" class="rd-chapter-nav">
            <button class="lc-btn" :disabled="chapterIndex <= 0" @click.stop="goPrevChapter">
              ← 上一章
            </button>
            <button class="lc-btn" @click.stop="addQuickBookmark">
              <BookmarkIcon :size="14" />
              <span>添加书签</span>
            </button>
            <button class="lc-btn" @click.stop="syncProgressCloud">
              <Cloud :size="14" />
              <span>同步进度</span>
            </button>
            <button
              class="lc-btn primary"
              :disabled="chapterIndex >= chapters.length - 1"
              @click.stop="goNextChapter"
            >
              下一章 →
            </button>
          </footer>
        </template>
      </article>
    </main>

    <!-- 翻页/双栏模式底部页码栏 -->
    <div v-if="store.settings.pageMode !== 'scroll'" class="paged-footer">
      <button class="lc-btn sm ghost" @click.stop="turnPage(-1)">← 上一页</button>
      <span class="pf-info">
        {{ currentChapter?.title }} · 第 {{ currentPage + 1 }} / {{ totalPages }} 页
        ({{ store.settings.pageMode === 'double' ? '双栏模式' : '单页模式' }})
      </span>
      <button class="lc-btn sm ghost" @click.stop="turnPage(1)">下一页 →</button>
    </div>

    <!-- 划词浮动菜单（TextActionMenu：复制 / 查词 / 书签 / 段评 / 问AI / 创作卡） -->
    <div
      v-if="selectionMenu.visible"
      class="sel-menu lc-glass-pill"
      :style="{ left: `${selectionMenu.x}px`, top: `${selectionMenu.y}px` }"
      @mousedown.prevent
    >
      <button class="sm-btn" @click="copySelection">复制</button>
      <button class="sm-btn" @click="openDictForSelection">查词</button>
      <button class="sm-btn" @click="bookmarkSelection">书签</button>
      <button class="sm-btn" @click="commentSelection">段评</button>
      <button class="sm-btn accent" @click="askAiSelection">问 AI</button>
      <button class="sm-btn" @click="sendToCreationCard">创作卡</button>
    </div>

    <!-- 自动阅读悬浮控制胶囊 -->
    <div v-if="autoRead.active.value" class="float-bar lc-glass-pill">
      <span>自动阅读 ({{ store.settings.autoReadMode === 'cover' ? '覆盖' : '滚动' }})</span>
      <button class="lc-btn sm" @click="adjustAutoSpeed(-5)">-</button>
      <strong>{{ store.settings.autoReadSpeed }}</strong>
      <button class="lc-btn sm" @click="adjustAutoSpeed(5)">+</button>
      <button class="lc-btn sm" @click="autoRead.togglePause()">
        {{ autoRead.paused.value ? '继续' : '暂停' }}
      </button>
      <button class="lc-btn sm danger" @click="autoRead.stop()">退出</button>
    </div>

    <!-- 听书 TTS 悬浮控制胶囊（含 AI 角色配音表入口） -->
    <div v-if="tts.playing.value" class="float-bar lc-glass-pill" style="bottom: 66px">
      <Headphones :size="15" />
      <span>
        听书中
        <strong v-if="tts.currentSpeaker.value">· {{ tts.currentSpeaker.value }}</strong>
      </span>
      <button class="lc-btn sm" @click="tts.jumpParagraph(-1)">上段</button>
      <button class="lc-btn sm primary" @click="tts.togglePause()">
        {{ tts.paused.value ? '继续' : '暂停' }}
      </button>
      <button class="lc-btn sm" @click="tts.jumpParagraph(1)">下段</button>
      <button class="lc-btn sm" @click="openRoleCastDialog">AI 角色</button>
      <select
        class="lc-select"
        style="width: 92px; padding: 3px 6px"
        @change="tts.setSleepTimer(Number(($event.target as HTMLSelectElement).value))"
      >
        <option value="0">定时关闭</option>
        <option value="15">15 分钟</option>
        <option value="30">30 分钟</option>
        <option value="60">60 分钟</option>
      </select>
      <button class="lc-btn sm danger" @click="tts.stop()">停止</button>
    </div>

    <!-- 右侧抽屉：目录 / 搜正文 / 书签 / 段评章评 / 悬浮 AI 伴读 / 排版设置 -->
    <aside v-if="activeDrawer" class="rd-drawer lc-surface" :class="{ wide: activeDrawer === 'ai' }">
      <div class="drawer-head">
        <h3>{{ drawerTitle }}</h3>
        <div class="dh-ops">
          <button
            v-if="activeDrawer === 'ai'"
            class="lc-btn sm ghost"
            @click="openAiFullScreen"
          >
            全屏 AI
          </button>
          <button class="lc-icon-btn" @click="activeDrawer = null">
            <X :size="16" />
          </button>
        </div>
      </div>

      <!-- 目录 -->
      <div v-if="activeDrawer === 'toc'" class="drawer-body lc-scroll">
        <div class="toc-tools">
          <input v-model="tocQuery" class="lc-input" placeholder="筛选章节..." />
          <button class="lc-btn sm" @click="refreshToc">刷新目录</button>
        </div>
        <button
          v-for="ch in filteredChapters"
          :key="ch.index"
          class="toc-item"
          :class="{ active: ch.index === chapterIndex }"
          @click="loadChapter(ch.index); activeDrawer = null"
        >
          <span>{{ ch.title }}</span>
        </button>
      </div>

      <!-- 书内全文搜索 (Ctrl+F) -->
      <div v-else-if="activeDrawer === 'find'" class="drawer-body lc-scroll">
        <div class="toc-tools">
          <input
            v-model="findQuery"
            class="lc-input"
            placeholder="在全书已缓存章节中搜索..."
            autofocus
            @keydown.enter="runBookSearch"
          />
          <button class="lc-btn sm primary" @click="runBookSearch">搜索</button>
        </div>
        <label class="st-check" style="margin-bottom: 10px">
          <input v-model="findRegex" type="checkbox" />
          <span>使用正则表达式匹配</span>
        </label>
        <div v-if="findMatches.length === 0 && findSearched" class="lc-empty" style="padding: 20px">
          未在已缓存章节中找到匹配项（可先在缓存管理中批量缓存全书）
        </div>
        <div v-for="(m, idx) in findMatches" :key="idx" class="bm-item lc-surface" @click="jumpToSearchMatch(m)">
          <div class="bm-ch">{{ m.chapterTitle }}</div>
          <div class="bm-text">{{ m.snippet }}</div>
        </div>
      </div>

      <!-- 书签 -->
      <div v-else-if="activeDrawer === 'bookmark'" class="drawer-body lc-scroll">
        <button class="lc-btn primary" style="width: 100%; margin-bottom: 10px" @click="addQuickBookmark">
          + 添加当前位置书签
        </button>
        <div v-for="bm in bookmarks" :key="bm.time" class="bm-item lc-surface" @click="loadChapter(bm.chapterIndex); activeDrawer = null">
          <div class="bm-ch">{{ bm.chapterName }}</div>
          <div class="bm-text">{{ bm.bookText }}</div>
          <div class="bm-foot">
            <span>{{ new Date(bm.time).toLocaleString() }}</span>
            <button class="lc-btn sm ghost danger" @click.stop="removeBookmark(bm.time)">删除</button>
          </div>
        </div>
        <div v-if="bookmarks.length === 0" class="lc-empty" style="padding: 20px">暂无书签</div>
      </div>

      <!-- 段评 / 章评（含楼中楼默认收起） -->
      <div v-else-if="activeDrawer === 'review'" class="drawer-body lc-scroll">
        <div class="chip-row" style="margin-bottom: 10px">
          <button class="lc-chip" :class="{ active: reviewTab === 'para' }" @click="reviewTab = 'para'">
            段评
          </button>
          <button class="lc-chip" :class="{ active: reviewTab === 'chapter' }" @click="reviewTab = 'chapter'">
            本章全部评论
          </button>
        </div>

        <div v-if="reviewTab === 'para' && activeReviewPara" class="rev-quote">
          「{{ activeReviewPara.text.slice(0, 80) }}」
        </div>
        <div class="rev-compose">
          <textarea
            v-model="newCommentText"
            class="lc-textarea"
            style="min-height: 60px"
            :placeholder="reviewTab === 'para' ? '写下段评（支持 0 评段落主动发评）...' : '写下本章章评...'"
          />
          <button class="lc-btn sm primary" @click="submitParagraphComment">
            {{ reviewTab === 'para' ? '发表段评' : '发表章评' }}
          </button>
        </div>
        <div v-if="loadingReview" class="lc-empty" style="padding: 20px">正在获取评论快照...</div>
        <div v-else class="rev-list">
          <div v-for="item in displayedReviewItems" :key="item.id" class="rev-item lc-surface">
            <div class="rev-meta">
              <strong>{{ item.author }}</strong>
              <span v-if="item.isGodComment" class="lc-badge">神评</span>
              <span class="rev-time">{{ item.time }}</span>
            </div>
            <div class="rev-content">{{ item.content }}</div>
            <details v-if="item.replies?.length" class="rev-replies-fold">
              <summary>展开 {{ item.replies.length }} 条楼中楼回复</summary>
              <div class="rev-replies">
                <div v-for="rep in item.replies" :key="rep.id" class="rev-reply">
                  <strong>{{ rep.author }}：</strong>{{ rep.content }}
                </div>
              </div>
            </details>
          </div>
          <div v-if="displayedReviewItems.length === 0" class="lc-empty" style="padding: 18px">
            暂无评论，来做第一个评论者吧
          </div>
        </div>
      </div>

      <!-- 悬浮 AI 伴读面板（与全屏 AI 中心共用会话，支持实时思考横条） -->
      <div v-else-if="activeDrawer === 'ai'" class="drawer-body ai-float-body">
        <div ref="floatAiScroll" class="ai-float-msgs lc-scroll">
          <div v-if="!floatingAiSession || floatingAiSession.messages.length === 0" class="lc-empty" style="padding: 24px">
            <Bot :size="32" />
            <span>边读边问 AI：划词选段将自动预填至下方输入框</span>
          </div>
          <div
            v-for="m in floatingAiSession?.messages || []"
            :key="m.id"
            class="fai-msg"
            :class="m.role"
          >
            <details v-if="m.reasoning" class="fai-think">
              <summary>思考过程</summary>
              <pre>{{ m.reasoning }}</pre>
            </details>
            <div class="fai-text">{{ m.content || (floatingAiStreaming ? '思考中...' : '') }}</div>
          </div>
        </div>
        <div class="fai-input-row">
          <textarea
            v-model="floatingAiInput"
            class="lc-textarea"
            style="min-height: 54px"
            placeholder="提问当前章节剧情或人物（Ctrl+Enter 发送）..."
            @keydown.ctrl.enter.prevent="sendFloatingAi"
          />
          <button
            class="lc-btn sm primary"
            :disabled="floatingAiStreaming || !floatingAiInput.trim()"
            @click="sendFloatingAi"
          >
            {{ floatingAiStreaming ? '回复中' : '发送' }}
          </button>
        </div>
      </div>

      <!-- 排版与翻页设置 -->
      <div v-else-if="activeDrawer === 'settings'" class="drawer-body lc-scroll settings-stack">
        <div>
          <div class="st-label">翻页与桌面阅读模式</div>
          <div class="chip-row">
            <button
              class="lc-chip"
              :class="{ active: store.settings.pageMode === 'scroll' }"
              @click="setPageMode('scroll')"
            >
              无缝连读
            </button>
            <button
              class="lc-chip"
              :class="{ active: store.settings.pageMode === 'paged' }"
              @click="setPageMode('paged')"
            >
              单页翻页
            </button>
            <button
              class="lc-chip"
              :class="{ active: store.settings.pageMode === 'double' }"
              @click="setPageMode('double')"
            >
              宽屏双栏
            </button>
          </div>
        </div>

        <div>
          <div class="st-label">纸张配色（8 套阅读C 护眼主题）</div>
          <div class="theme-swatches">
            <button
              v-for="t in READER_THEMES"
              :key="t.id"
              class="swatch"
              :class="{ active: store.settings.readerThemeId === t.id }"
              :style="{ background: t.bg, color: t.text }"
              @click="store.saveSettings({ readerThemeId: t.id })"
            >
              {{ t.name }}
            </button>
          </div>
        </div>

        <label class="st-row">
          <span>阅读字体（支持导入本地 TTF/OTF）</span>
          <div class="toc-tools" style="margin-bottom: 0">
            <select
              :value="store.settings.fontFamily"
              class="lc-select"
              @change="store.saveSettings({ fontFamily: ($event.target as HTMLSelectElement).value })"
            >
              <option v-for="f in WINDOWS_FONT_PRESETS" :key="f.value" :value="f.value">
                {{ f.label }}
              </option>
              <option
                v-for="cf in store.settings.customFonts || []"
                :key="cf.filePath"
                :value="`&quot;${cf.name}&quot;, serif`"
              >
                [本地] {{ cf.name }}
              </option>
            </select>
            <button class="lc-btn sm" @click="importLocalFont">导入字体</button>
          </div>
        </label>

        <label class="st-row">
          <span>字号 ({{ store.settings.fontSize }}px)</span>
          <input
            type="range"
            min="13"
            max="34"
            :value="store.settings.fontSize"
            @input="store.saveSettings({ fontSize: Number(($event.target as HTMLInputElement).value) }); recalcPagination()"
          />
        </label>
        <label class="st-row">
          <span>行距 ({{ store.settings.lineHeight }})</span>
          <input
            type="range"
            min="1.3"
            max="2.6"
            step="0.05"
            :value="store.settings.lineHeight"
            @input="store.saveSettings({ lineHeight: Number(($event.target as HTMLInputElement).value) }); recalcPagination()"
          />
        </label>
        <label class="st-row">
          <span>版心宽度 ({{ store.settings.pageWidth }}px)</span>
          <input
            type="range"
            min="520"
            max="1280"
            step="20"
            :value="store.settings.pageWidth"
            @input="store.saveSettings({ pageWidth: Number(($event.target as HTMLInputElement).value) }); recalcPagination()"
          />
        </label>
        <label class="st-row">
          <span>自动阅读模式</span>
          <select
            :value="store.settings.autoReadMode"
            class="lc-select"
            @change="store.saveSettings({ autoReadMode: ($event.target as HTMLSelectElement).value as 'scroll' | 'cover' })"
          >
            <option value="scroll">匀速滚动</option>
            <option value="cover">番茄覆盖翻页</option>
          </select>
        </label>
        <label class="st-check">
          <input
            type="checkbox"
            :checked="store.settings.showReviewBubbles"
            @change="store.saveSettings({ showReviewBubbles: ($event.target as HTMLInputElement).checked })"
          />
          <span>显示段评气泡</span>
        </label>
        <label class="st-check">
          <input
            type="checkbox"
            :checked="store.settings.reviewBubbleInvert"
            @change="store.saveSettings({ reviewBubbleInvert: ($event.target as HTMLInputElement).checked })"
          />
          <span>深色纸张评论气泡反色高亮</span>
        </label>
        <label class="st-check">
          <input
            type="checkbox"
            :checked="store.settings.paragraphIndent"
            @change="store.saveSettings({ paragraphIndent: ($event.target as HTMLInputElement).checked })"
          />
          <span>段首两字缩进</span>
        </label>
        <label class="st-check">
          <input
            type="checkbox"
            :checked="store.settings.ttsMultiRoleEnabled"
            @change="store.saveSettings({ ttsMultiRoleEnabled: ($event.target as HTMLInputElement).checked })"
          />
          <span>AI 多角色分镜听书</span>
        </label>

        <button class="lc-btn" @click="openRoleCastDialog">配置本书 AI 角色配音表</button>
      </div>
    </aside>

    <!-- 换源无头弹窗 -->
    <GlassDialog v-model:open="changeSourceOpen" title="无缝换源" width="540px">
      <div v-if="searchingSources" class="lc-empty" style="padding: 24px">正在全书源检索同名书...</div>
      <div v-else class="cs-list">
        <button
          v-for="cand in sourceCandidates"
          :key="`${cand.origin}_${cand.bookUrl}`"
          class="cs-row lc-surface"
          @click="applyChangeSource(cand)"
        >
          <div class="cs-name">{{ cand.originName }}</div>
          <div class="cs-sub">{{ cand.latestChapterTitle || cand.bookUrl }}</div>
        </button>
        <div v-if="sourceCandidates.length === 0" class="lc-empty" style="padding: 20px">
          未检索到其他可用书源
        </div>
      </div>
      <template #footer>
        <button class="lc-btn" @click="changeSourceOpen = false">关闭</button>
      </template>
    </GlassDialog>

    <!-- AI 角色配音表弹窗（对齐阅读C 2026-08-29 / 08-30 角色音色绑定） -->
    <GlassDialog v-model:open="roleCastOpen" :title="`AI 角色配音表 · ${book?.name || ''}`" width="600px">
      <div class="role-cast-body">
        <div class="chip-row" style="margin-bottom: 12px">
          <button class="lc-btn sm primary" :disabled="analyzingRoles" @click="analyzeChapterRoles">
            {{ analyzingRoles ? '正在分析本章角色...' : '分析本章说话人角色' }}
          </button>
          <span class="ir-sub">支持为旁白、男女对白及每个出场人物独立绑定 TTS 音色</span>
        </div>

        <div v-for="slot in roleSlots" :key="`${slot.targetType}_${slot.targetKey}`" class="role-row">
          <div class="role-info">
            <strong>{{ slot.label }}</strong>
            <span class="lc-badge">{{ slot.targetType === 'character' ? '角色' : '默认池' }}</span>
          </div>
          <select
            :value="getBoundVoice(slot.targetType, slot.targetKey)"
            class="lc-select"
            style="width: 240px"
            @change="bindRoleVoice(slot.targetType, slot.targetKey, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">跟随默认引擎音色</option>
            <option v-for="v in store.builtinTtsVoices" :key="v.id" :value="v.id">
              {{ v.name }}
            </option>
          </select>
        </div>
      </div>
      <template #footer>
        <button class="lc-btn primary" @click="roleCastOpen = false">完成</button>
      </template>
    </GlassDialog>

    <!-- 划词查词 / 搜索引擎弹窗 -->
    <GlassDialog v-model:open="dictDialogOpen" :title="`查词 / 搜索：${dictWord}`" width="440px">
      <div class="cs-list">
        <button
          v-for="eng in DICT_SEARCH_ENGINES"
          :key="eng.id"
          class="cs-row lc-surface"
          @click="openDictEngine(eng.urlTemplate)"
        >
          <div class="cs-name">{{ eng.name }}</div>
          <div class="cs-sub">查询「{{ dictWord }}」</div>
        </button>
      </div>
      <template #footer>
        <button class="lc-btn" @click="dictDialogOpen = false">关闭</button>
      </template>
    </GlassDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  Bot,
  Cloud,
  Headphones,
  ImagePlus,
  List,
  MessageSquare,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import { DICT_SEARCH_ENGINES, READER_THEMES, WINDOWS_FONT_PRESETS } from '../../shared/defaults';
import type {
  AiChatMessage,
  AiChatSession,
  BookChapter,
  BookIllustration,
  Bookmark,
  BookTtsVoiceBinding,
  PendingReviewComment,
  ReviewCommentItem,
  SearchResultBook,
} from '../../shared/types';
import type { ParsedChapterParagraphDto } from '../../shared/ipcApi';
import { useAutoRead } from '@/hooks/useAutoRead';
import { useTtsPlayer } from '@/hooks/useTtsPlayer';
import GlassDialog from '@/components/GlassDialog.vue';

const store = useAppStore();
const book = computed(() => store.activeBook);
const readerTheme = computed(() => store.activeReaderTheme);

const scrollRef = ref<HTMLElement | null>(null);
const articleRef = ref<HTMLElement | null>(null);
const chapters = ref<BookChapter[]>([]);
const chapterIndex = ref(0);
const paragraphs = ref<ParsedChapterParagraphDto[]>([]);
const chapterAudioUrl = ref<string | undefined>(undefined);
const loadingChapter = ref(false);
const loadError = ref('');
const chromeVisible = ref(true);

const activeDrawer = ref<null | 'toc' | 'find' | 'bookmark' | 'review' | 'ai' | 'settings'>(null);
const anyDrawerOpen = computed(() => Boolean(activeDrawer.value));
const tocQuery = ref('');
const bookmarks = ref<Bookmark[]>([]);
const illustrations = ref<BookIllustration[]>([]);
const pendingReviews = ref<PendingReviewComment[]>([]);

// Pagination (paged / double-column mode)
const currentPage = ref(0);
const totalPages = ref(1);

// Book full-text search
const findQuery = ref('');
const findRegex = ref(false);
const findSearched = ref(false);
const findMatches = ref<
  Array<{ chapterIndex: number; chapterTitle: string; paragraphIndex: number; snippet: string; matchText: string }>
>([]);
const highlightedParaIndex = ref(-1);

// Review state
const reviewTab = ref<'para' | 'chapter'>('para');
const activeReviewPara = ref<ParsedChapterParagraphDto | null>(null);
const activeReviewItems = ref<ReviewCommentItem[]>([]);
const loadingReview = ref(false);
const newCommentText = ref('');

// Floating AI state (shared with AiCenterView sessions)
const floatingAiSessionId = ref('');
const floatingAiInput = ref('');
const floatingAiStreaming = ref(false);
const floatAiScroll = ref<HTMLElement | null>(null);

// AI Role cast dialog
const roleCastOpen = ref(false);
const analyzingRoles = ref(false);
const detectedSpeakers = ref<string[]>([]);
const bookBindings = ref<BookTtsVoiceBinding[]>([]);

// Dict dialog
const dictDialogOpen = ref(false);
const dictWord = ref('');

// AI purify & change source
const purifying = ref(false);
const changeSourceOpen = ref(false);
const searchingSources = ref(false);
const sourceCandidates = ref<SearchResultBook[]>([]);

// Selection floating menu
const selectionMenu = reactive({ visible: false, x: 0, y: 0, text: '' });

// Para DOM refs
const paraRefs = new Map<number, HTMLElement>();
function setParaRef(idx: number, el: HTMLElement | null) {
  if (el) paraRefs.set(idx, el);
  else paraRefs.delete(idx);
}

const currentChapter = computed(() => chapters.value[chapterIndex.value] || null);
const filteredChapters = computed(() => {
  const q = tocQuery.value.trim().toLowerCase();
  return q ? chapters.value.filter((c) => c.title.toLowerCase().includes(q)) : chapters.value;
});

const drawerTitle = computed(() => {
  const m = {
    toc: '章节目录',
    find: '全书全文搜索',
    bookmark: '书签列表',
    review: '段评 / 章评',
    ai: '悬浮 AI 伴读',
    settings: '排版与翻页设置',
  };
  return activeDrawer.value ? m[activeDrawer.value] : '';
});

const articleStyle = computed(() => {
  const base: Record<string, string> = {
    fontFamily: store.settings.fontFamily,
    fontSize: `${store.settings.fontSize}px`,
    lineHeight: String(store.settings.lineHeight),
    letterSpacing: `${store.settings.letterSpacing}px`,
  };
  if (store.settings.pageMode === 'scroll') {
    base.maxWidth = `${store.settings.pageWidth}px`;
  } else {
    base.transform = `translateX(calc(-${currentPage.value} * (100% + 48px)))`;
  }
  return base;
});

const displayedReviewItems = computed<ReviewCommentItem[]>(() => {
  if (reviewTab.value === 'para') return activeReviewItems.value;
  return pendingReviews.value
    .filter((r) => r.chapterIndex === chapterIndex.value)
    .map((r) => ({
      id: r.id,
      author: r.kind === 1 ? '我（章评）' : `我（第${r.paragraphIndex + 1}段）`,
      content: r.content,
      time: new Date(r.createdAt).toLocaleString(),
      likes: 0,
    }));
});

const floatingAiSession = computed(() =>
  store.aiSessions.find((s) => s.id === floatingAiSessionId.value) || null,
);

const roleSlots = computed(() => {
  const base: Array<{ targetType: BookTtsVoiceBinding['targetType']; targetKey: string; label: string }> = [
    { targetType: 'narrator', targetKey: 'narrator', label: '旁白默认音色' },
    { targetType: 'dialogue_male', targetKey: 'dialogue_male', label: '男性对白默认池' },
    { targetType: 'dialogue_female', targetKey: 'dialogue_female', label: '女性对白默认池' },
  ];
  for (const sp of detectedSpeakers.value) {
    if (sp && sp !== '旁白') {
      base.push({ targetType: 'character', targetKey: sp, label: sp });
    }
  }
  for (const b of bookBindings.value) {
    if (b.targetType === 'character' && !base.some((x) => x.targetKey === b.targetKey)) {
      base.push({ targetType: 'character', targetKey: b.targetKey, label: b.targetKey });
    }
  }
  return base;
});

let readStartTs = Date.now();
let readTrackTimer: ReturnType<typeof setInterval> | null = null;
let offAiChunk: (() => void) | null = null;

const autoRead = useAutoRead({
  scrollEl: scrollRef,
  getSpeed: () => store.settings.autoReadSpeed,
  getMode: () => store.settings.autoReadMode,
  getPauseOnWheel: () => store.settings.autoReadPauseOnWheel,
  getResumeDelayMs: () => store.settings.autoReadResumeDelayMs,
  onChapterEnd: async () => {
    if (chapterIndex.value < chapters.value.length - 1) {
      await loadChapter(chapterIndex.value + 1);
      return true;
    }
    return false;
  },
});

const tts = useTtsPlayer({
  getBookUrl: () => book.value?.bookUrl || '',
  getParagraphs: () => paragraphs.value.map((p) => p.text),
  getEngine: () => store.settings.ttsEngine,
  getVoiceId: () => store.settings.ttsVoiceId,
  getRate: () => store.settings.ttsRate,
  getVolume: () => store.settings.ttsVolume,
  getHttpTtsId: () => store.settings.ttsHttpId,
  getMultiRoleEnabled: () => store.settings.ttsMultiRoleEnabled,
  getAutoNextChapter: () => store.settings.ttsAutoNextChapter,
  onParagraphActive: (idx) => {
    const el = paraRefs.get(idx);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
  onChapterFinished: async () => {
    if (chapterIndex.value < chapters.value.length - 1) {
      await loadChapter(chapterIndex.value + 1);
      return true;
    }
    return false;
  },
  onError: (msg) => store.toast(msg, 'error'),
});

function recalcPagination() {
  nextTick(() => {
    if (store.settings.pageMode === 'scroll' || !scrollRef.value || !articleRef.value) {
      totalPages.value = 1;
      currentPage.value = 0;
      return;
    }
    const pageStride = scrollRef.value.clientWidth + 48;
    const totalW = articleRef.value.scrollWidth;
    totalPages.value = Math.max(1, Math.ceil((totalW + 24) / Math.max(200, pageStride)));
    if (currentPage.value >= totalPages.value) currentPage.value = totalPages.value - 1;
  });
}

async function turnPage(delta: number) {
  if (store.settings.pageMode === 'scroll') {
    if (delta > 0) goNextChapter();
    else goPrevChapter();
    return;
  }
  const next = currentPage.value + delta;
  if (next >= 0 && next < totalPages.value) {
    currentPage.value = next;
  } else if (next >= totalPages.value && chapterIndex.value < chapters.value.length - 1) {
    await loadChapter(chapterIndex.value + 1);
    currentPage.value = 0;
  } else if (next < 0 && chapterIndex.value > 0) {
    await loadChapter(chapterIndex.value - 1);
    nextTick(() => {
      recalcPagination();
      currentPage.value = Math.max(0, totalPages.value - 1);
    });
  }
}

let wheelCooldown = 0;
function onViewportWheel(ev: WheelEvent) {
  autoRead.notifyUserScroll();
  if (store.settings.pageMode !== 'scroll') {
    ev.preventDefault();
    const now = Date.now();
    if (now - wheelCooldown < 240) return;
    wheelCooldown = now;
    if (ev.deltaY > 0) turnPage(1);
    else if (ev.deltaY < 0) turnPage(-1);
  }
}

async function setPageMode(mode: 'scroll' | 'paged' | 'double') {
  await store.saveSettings({ pageMode: mode });
  currentPage.value = 0;
  recalcPagination();
}

async function initReader() {
  if (!book.value) return;
  chapterIndex.value = book.value.durChapterIndex || 0;
  let list = await window.legado.getChapters(book.value.bookUrl);
  if (list.length === 0 && book.value.origin !== 'loc_book') {
    try {
      list = await window.legado.refreshChapters(book.value.bookUrl);
    } catch (e) {
      loadError.value = `加载目录失败：${(e as Error).message}`;
    }
  }
  chapters.value = list;
  bookmarks.value = await window.legado.getBookmarks(book.value.bookUrl);
  pendingReviews.value = await window.legado.getPendingReviews(book.value.bookUrl);
  bookBindings.value = await window.legado.getTtsVoiceBindings(book.value.bookUrl);
  if (chapters.value.length > 0) {
    await loadChapter(Math.min(chapterIndex.value, chapters.value.length - 1));
  }
}

async function loadChapter(idx: number, force = false) {
  if (!book.value || idx < 0 || idx >= chapters.value.length) return;
  chapterIndex.value = idx;
  currentPage.value = 0;
  loadingChapter.value = true;
  loadError.value = '';
  try {
    const res = await window.legado.getChapterContent(book.value.bookUrl, idx, force);
    paragraphs.value = res.paragraphs;
    chapterAudioUrl.value = res.audioUrl;
    illustrations.value = await window.legado.getIllustrations(book.value.bookUrl, idx);
    if (scrollRef.value) scrollRef.value.scrollTop = 0;
    recalcPagination();

    const ch = chapters.value[idx];
    await window.legado.saveBook({
      ...book.value,
      durChapterIndex: idx,
      durChapterTitle: ch?.title || '',
      durChapterTime: Date.now(),
      totalChapterNum: chapters.value.length,
    });
    await window.legado.addReadTime(book.value.name, book.value.author, 0, res.cleanText.length, 1);
    await store.reloadBooks();
  } catch (e) {
    loadError.value = `章节正文加载失败：${(e as Error).message}`;
  } finally {
    loadingChapter.value = false;
  }
}

function goPrevChapter() {
  if (chapterIndex.value > 0) loadChapter(chapterIndex.value - 1);
}
function goNextChapter() {
  if (chapterIndex.value < chapters.value.length - 1) loadChapter(chapterIndex.value + 1);
}

async function refreshToc() {
  if (!book.value) return;
  try {
    chapters.value = await window.legado.refreshChapters(book.value.bookUrl);
    store.toast(`目录已刷新，共 ${chapters.value.length} 章`, 'success');
  } catch (e) {
    store.toast(`刷新目录失败: ${(e as Error).message}`, 'error');
  }
}

function openDrawer(name: 'toc' | 'find' | 'bookmark' | 'review' | 'ai' | 'settings') {
  activeDrawer.value = activeDrawer.value === name ? null : name;
}

function onCanvasClick(ev: MouseEvent) {
  selectionMenu.visible = false;
  if (store.settings.pageMode !== 'scroll' && !anyDrawerOpen.value) {
    const ratio = ev.clientX / window.innerWidth;
    if (ratio < 0.25) {
      turnPage(-1);
      return;
    }
    if (ratio > 0.75) {
      turnPage(1);
      return;
    }
  }
  if (!anyDrawerOpen.value) chromeVisible.value = !chromeVisible.value;
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 增强高亮规则渲染（支持单/双/波浪下划线、删除线、加粗、文字色与背景色） */
function renderHighlightedText(text: string): string {
  let html = escapeHtml(text);
  for (const rule of store.highlightRules.filter((r) => r.enabled && r.pattern)) {
    if (rule.scope && book.value && !rule.scope.includes(book.value.name)) continue;
    try {
      const re = rule.isRegex
        ? new RegExp(rule.pattern, 'g')
        : new RegExp(rule.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
      const decs: string[] = [];
      if (rule.underlineStyle && rule.underlineStyle !== 'none') {
        decs.push(`text-decoration:underline ${rule.underlineStyle} ${rule.textColor || 'currentColor'}`);
      } else if (rule.underline) {
        decs.push('text-decoration:underline');
      }
      if (rule.strikethrough) decs.push('text-decoration:line-through');
      const style = [
        rule.textColor ? `color:${rule.textColor}` : '',
        rule.backgroundColor ? `background:${rule.backgroundColor}` : 'background:transparent',
        rule.bold ? 'font-weight:700' : '',
        ...decs,
        'border-radius:3px;padding:0 1px',
      ]
        .filter(Boolean)
        .join(';');
      html = html.replace(re, (m) => `<mark style="${style}">${m}</mark>`);
    } catch {
      // ignore invalid regex
    }
  }
  return html;
}

// Book full-text search
async function runBookSearch() {
  if (!book.value || !findQuery.value.trim()) return;
  findSearched.value = true;
  findMatches.value = await window.legado.searchInBook(book.value.bookUrl, findQuery.value, {
    isRegex: findRegex.value,
  });
}

async function jumpToSearchMatch(m: { chapterIndex: number; paragraphIndex: number }) {
  if (m.chapterIndex !== chapterIndex.value) {
    await loadChapter(m.chapterIndex);
  }
  highlightedParaIndex.value = m.paragraphIndex;
  nextTick(() => {
    paraRefs.get(m.paragraphIndex)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  setTimeout(() => {
    if (highlightedParaIndex.value === m.paragraphIndex) highlightedParaIndex.value = -1;
  }, 3000);
}

// Reviews
function getBubbleCount(p: ParsedChapterParagraphDto): number {
  const remote = p.bubbles.reduce((acc, b) => acc + (b.count || 0), 0);
  const local = pendingReviews.value.filter(
    (r) => r.chapterIndex === chapterIndex.value && r.paragraphIndex === p.index,
  ).length;
  return remote + local;
}

async function openReviewForParagraph(p: ParsedChapterParagraphDto) {
  if (!book.value) return;
  reviewTab.value = 'para';
  activeReviewPara.value = p;
  activeDrawer.value = 'review';
  loadingReview.value = true;
  try {
    const bubble = p.bubbles[0] || {
      id: `zero-${p.index}`,
      paragraphIndex: p.index,
      count: 0,
      protocol: 'local' as const,
    };
    const snap = await window.legado.fetchReviews(book.value.bookUrl, chapterIndex.value, bubble);
    const localItems: ReviewCommentItem[] = pendingReviews.value
      .filter((r) => r.chapterIndex === chapterIndex.value && r.paragraphIndex === p.index)
      .map((r) => ({
        id: r.id,
        author: '我（段评）',
        content: r.content,
        time: new Date(r.createdAt).toLocaleString(),
        likes: 0,
      }));
    activeReviewItems.value = [
      ...localItems,
      ...snap.items.filter((i) => !localItems.some((l) => l.id === i.id)),
    ];
  } catch (e) {
    store.toast(`获取段评失败: ${(e as Error).message}`, 'error');
    activeReviewItems.value = [];
  } finally {
    loadingReview.value = false;
  }
}

async function submitParagraphComment() {
  if (!book.value || !newCommentText.value.trim()) return;
  const isChapter = reviewTab.value === 'chapter';
  const paraIdx = isChapter ? -1 : activeReviewPara.value?.index ?? 0;
  const saved = await window.legado.submitPendingReview({
    bookUrl: book.value.bookUrl,
    chapterIndex: chapterIndex.value,
    paragraphIndex: paraIdx,
    kind: isChapter ? 1 : 0,
    content: newCommentText.value.trim(),
  });
  pendingReviews.value = await window.legado.getPendingReviews(book.value.bookUrl);
  if (!isChapter) {
    activeReviewItems.value.unshift({
      id: saved.id,
      author: '我（段评）',
      content: saved.content,
      time: new Date(saved.createdAt).toLocaleString(),
      likes: 0,
    });
  }
  newCommentText.value = '';
  store.toast(isChapter ? '章评已发表' : '段评已发表', 'success');
}

// Floating AI companion (shares session with full-screen AiCenterView)
async function ensureFloatingAiSession(): Promise<AiChatSession> {
  let existing = store.aiSessions.find(
    (s) => s.id === floatingAiSessionId.value || (book.value && s.bookUrl === book.value.bookUrl),
  );
  if (!existing) {
    const sess: AiChatSession = {
      id: `sess_${Date.now()}`,
      title: book.value ? `伴读 · ${book.value.name}` : '伴读会话',
      bookUrl: book.value?.bookUrl,
      bookName: book.value?.name,
      chapterTitle: currentChapter.value?.title,
      messages: [],
      updatedAt: Date.now(),
    };
    store.aiSessions = await window.legado.saveAiSession(sess);
    existing = store.aiSessions.find((s) => s.id === sess.id)!;
  }
  floatingAiSessionId.value = existing.id;
  return existing;
}

async function openFloatingAi(prefill: string) {
  await ensureFloatingAiSession();
  if (prefill) floatingAiInput.value = prefill;
  activeDrawer.value = 'ai';
}

function openAiFullScreen() {
  store.openAiCenter(floatingAiInput.value, {
    bookUrl: book.value?.bookUrl,
    bookName: book.value?.name,
    chapterTitle: currentChapter.value?.title,
  });
}

async function sendFloatingAi() {
  const text = floatingAiInput.value.trim();
  if (!text || floatingAiStreaming.value) return;
  const sess = await ensureFloatingAiSession();
  sess.messages.push({
    id: `u_${Date.now()}`,
    role: 'user',
    content: text,
    createdAt: Date.now(),
  });
  const aMsg: AiChatMessage = {
    id: `a_${Date.now() + 1}`,
    role: 'assistant',
    content: '',
    reasoning: '',
    createdAt: Date.now(),
  };
  sess.messages.push(aMsg);
  floatingAiInput.value = '';
  floatingAiStreaming.value = true;

  try {
    const ctxNote = book.value
      ? `当前正在阅读《${book.value.name}》-「${currentChapter.value?.title || ''}」。`
      : '';
    const history = [
      { role: 'system' as const, content: `${store.settings.aiSystemPrompt}\n${ctxNote}` },
      ...sess.messages
        .slice(0, -1)
        .slice(-12)
        .map((m) => ({ role: m.role, content: m.content })),
    ];
    const res = await window.legado.streamAiChat({ sessionId: sess.id, messages: history });
    aMsg.content = res.content;
    aMsg.reasoning = res.reasoning;
    aMsg.usage = res.usage;
    sess.updatedAt = Date.now();
    store.aiSessions = await window.legado.saveAiSession(JSON.parse(JSON.stringify(sess)));
  } catch (e) {
    aMsg.content = `请求出错：${(e as Error).message}`;
    store.toast((e as Error).message, 'error');
  } finally {
    floatingAiStreaming.value = false;
  }
}

// Selection menu actions
function onTextSelection(ev: MouseEvent) {
  const sel = window.getSelection()?.toString().trim() || '';
  if (sel.length < 2) {
    selectionMenu.visible = false;
    return;
  }
  selectionMenu.text = sel;
  selectionMenu.x = Math.min(window.innerWidth - 360, Math.max(20, ev.clientX - 140));
  selectionMenu.y = Math.max(56, ev.clientY - 52);
  selectionMenu.visible = true;
}

function copySelection() {
  navigator.clipboard.writeText(selectionMenu.text);
  selectionMenu.visible = false;
  store.toast('已复制到剪贴板');
}

function openDictForSelection() {
  dictWord.value = selectionMenu.text.slice(0, 40);
  selectionMenu.visible = false;
  dictDialogOpen.value = true;
}

function openDictEngine(tpl: string) {
  const url = tpl.replace('{{word}}', encodeURIComponent(dictWord.value));
  window.legado.openExternal(url);
  dictDialogOpen.value = false;
}

async function bookmarkSelection() {
  if (!book.value) return;
  bookmarks.value = await window.legado.saveBookmark({
    time: Date.now(),
    bookName: book.value.name,
    bookAuthor: book.value.author,
    bookUrl: book.value.bookUrl,
    chapterIndex: chapterIndex.value,
    chapterPos: 0,
    chapterName: currentChapter.value?.title || '',
    bookText: selectionMenu.text.slice(0, 120),
    content: '',
    style: 1,
    color: '#0A84FF',
    isPageBookmark: false,
  });
  selectionMenu.visible = false;
  store.toast('已添加划词书签', 'success');
}

function commentSelection() {
  selectionMenu.visible = false;
  const hit =
    paragraphs.value.find((p) => p.text.includes(selectionMenu.text.slice(0, 16))) ||
    paragraphs.value[0];
  if (hit) openReviewForParagraph(hit);
}

function askAiSelection() {
  const quote = selectionMenu.text;
  selectionMenu.visible = false;
  openFloatingAi(`请解析下面这段原文：\n「${quote}」`);
}

async function sendToCreationCard() {
  const quote = selectionMenu.text;
  selectionMenu.visible = false;
  store.creationCards = await window.legado.saveCreationCard({
    id: `card_${Date.now()}`,
    zone: 'selectedText',
    title: `${book.value?.name || '选段'} · ${currentChapter.value?.title?.slice(0, 12) || ''}`,
    content: quote,
    bookUrl: book.value?.bookUrl,
    enabled: true,
    createdAt: Date.now(),
  });
  store.toast('已暂存至 AI 创作「选中文本」卡片', 'success');
}

// Role Cast dialog
async function openRoleCastDialog() {
  if (!book.value) return;
  bookBindings.value = await window.legado.getTtsVoiceBindings(book.value.bookUrl);
  roleCastOpen.value = true;
}

async function analyzeChapterRoles() {
  analyzingRoles.value = true;
  try {
    const segs = await window.legado.analyzeStoryboard(paragraphs.value.map((p) => p.text));
    const names = Array.from(new Set(segs.map((s) => s.speakerName).filter((n) => n && n !== '旁白')));
    detectedSpeakers.value = names;
    store.toast(`识别到 ${names.length} 位角色`, 'success');
  } catch (e) {
    store.toast(`分析失败: ${(e as Error).message}`, 'error');
  } finally {
    analyzingRoles.value = false;
  }
}

function getBoundVoice(targetType: BookTtsVoiceBinding['targetType'], targetKey: string): string {
  return (
    bookBindings.value.find((b) => b.targetType === targetType && b.targetKey === targetKey)
      ?.voiceId || ''
  );
}

async function bindRoleVoice(
  targetType: BookTtsVoiceBinding['targetType'],
  targetKey: string,
  voiceId: string,
) {
  if (!book.value) return;
  const existing = bookBindings.value.find(
    (b) => b.targetType === targetType && b.targetKey === targetKey,
  );
  if (!voiceId && existing) {
    bookBindings.value = await window.legado.deleteTtsVoiceBinding(existing.id);
    return;
  }
  if (!voiceId) return;
  bookBindings.value = await window.legado.saveTtsVoiceBinding({
    id: existing?.id || `bind_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    bookUrl: book.value.bookUrl,
    targetType,
    targetKey,
    engine: 'edge',
    voiceId,
  });
  store.toast(`已绑定「${targetKey}」配音`, 'success');
}

// Local font import
async function importLocalFont() {
  const files = await window.legado.pickFiles({
    title: '选择本地字体文件（TTF / OTF / WOFF2）',
    filters: [{ name: '字体文件', extensions: ['ttf', 'otf', 'woff2', 'woff'] }],
  });
  if (!files.length) return;
  const filePath = files[0];
  const rawName = filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || `Font_${Date.now()}`;
  const current = store.settings.customFonts || [];
  const next = [...current.filter((f) => f.filePath !== filePath), { name: rawName, filePath }];
  await store.saveSettings({
    customFonts: next,
    fontFamily: `"${rawName}", serif`,
  });
  store.toast(`已导入并应用本地字体「${rawName}」`, 'success');
}

async function runAiPurify() {
  if (!book.value || !paragraphs.value.length) return;
  purifying.value = true;
  try {
    const res = await window.legado.purifyChapterWithAi(
      book.value.name,
      paragraphs.value.map((p) => p.text),
      JSON.parse(JSON.stringify(store.settings.aiPurify)),
    );
    paragraphs.value = res.cleanedParagraphs.map((t, idx) => ({
      index: idx,
      text: t,
      images: [],
      bubbles: [],
    }));
    store.replaceRules = await window.legado.getReplaceRules();
    store.toast(`AI 净化完成：${res.summary}`, 'success', 3800);
  } catch (e) {
    store.toast(`AI 净化失败: ${(e as Error).message}`, 'error');
  } finally {
    purifying.value = false;
  }
}

async function addQuickBookmark() {
  if (!book.value) return;
  const snippet = paragraphs.value[0]?.text.slice(0, 80) || currentChapter.value?.title || '';
  bookmarks.value = await window.legado.saveBookmark({
    time: Date.now(),
    bookName: book.value.name,
    bookAuthor: book.value.author,
    bookUrl: book.value.bookUrl,
    chapterIndex: chapterIndex.value,
    chapterPos: scrollRef.value?.scrollTop || 0,
    chapterName: currentChapter.value?.title || `第 ${chapterIndex.value + 1} 章`,
    bookText: snippet,
    content: '',
    style: 1,
    color: '#0A84FF',
    isPageBookmark: true,
  });
  store.toast('书签已保存', 'success');
}

async function removeBookmark(time: number) {
  await window.legado.deleteBookmark(time);
  if (book.value) bookmarks.value = await window.legado.getBookmarks(book.value.bookUrl);
}

function illustrationsAt(paraIdx: number) {
  return illustrations.value.filter((i) => i.paragraphIndex === paraIdx);
}

async function insertIllustration() {
  if (!book.value) return;
  const files = await window.legado.pickFiles({
    title: '选择要插入当前章节的配图（可多选，自动单/双/三/四宫格排版）',
    multi: true,
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
  });
  if (!files.length) return;
  const urls = files.map((f) => `file:///${f.replace(/\\/g, '/')}`);
  const layoutType =
    urls.length === 1
      ? 'single'
      : urls.length === 2
        ? 'double'
        : urls.length === 3
          ? 'triple'
          : 'quad_grid';
  illustrations.value = await window.legado.saveIllustration({
    id: `ill_${Date.now()}`,
    bookUrl: book.value.bookUrl,
    chapterIndex: chapterIndex.value,
    paragraphIndex: paragraphs.value.length > 0 ? 0 : -1,
    anchorType: paragraphs.value.length > 0 ? 'between_paragraphs' : 'chapter_end',
    layoutType,
    images: urls,
    note: `${currentChapter.value?.title || ''} 配图`,
    createdAt: Date.now(),
  });
  store.toast(`已插入 ${urls.length} 张多媒体配图`, 'success');
}

async function removeIllustration(id: string) {
  await window.legado.deleteIllustration(id);
  if (book.value) {
    illustrations.value = await window.legado.getIllustrations(book.value.bookUrl, chapterIndex.value);
  }
}

function toggleTts() {
  if (tts.playing.value) tts.stop();
  else tts.start(0);
}

function adjustAutoSpeed(delta: number) {
  const next = Math.max(1, Math.min(100, store.settings.autoReadSpeed + delta));
  store.saveSettings({ autoReadSpeed: next });
}

async function openChangeSource() {
  if (!book.value) return;
  changeSourceOpen.value = true;
  searchingSources.value = true;
  try {
    const res = await window.legado.searchBooks(book.value.name);
    const flat: SearchResultBook[] = [];
    for (const r of res) {
      if (r.origins?.length) flat.push(...r.origins);
      else flat.push(r);
    }
    sourceCandidates.value = flat.filter((c) => c.origin !== book.value?.origin);
  } finally {
    searchingSources.value = false;
  }
}

async function applyChangeSource(cand: SearchResultBook) {
  if (!book.value) return;
  const oldIdx = chapterIndex.value;
  await window.legado.saveBook({
    ...book.value,
    bookUrl: cand.bookUrl,
    tocUrl: cand.tocUrl || '',
    origin: cand.origin,
    originName: cand.originName,
    durChapterIndex: oldIdx,
  });
  await store.reloadBooks();
  store.activeBookUrl = cand.bookUrl;
  changeSourceOpen.value = false;
  await initReader();
  store.toast(`已切换书源为「${cand.originName}」`, 'success');
}

async function syncProgressCloud() {
  if (!book.value) return;
  try {
    await window.legado.syncBookProgressToWebDav(book.value.bookUrl);
    store.toast('已上传当前阅读进度至 WebDAV（兼容手机端阅读C）', 'success');
  } catch (e) {
    store.toast((e as Error).message, 'error');
  }
}

function exitReader() {
  autoRead.stop();
  tts.stop();
  flushReadTime();
  store.closeSubPage();
}

function flushReadTime() {
  if (!book.value) return;
  const delta = Date.now() - readStartTs;
  readStartTs = Date.now();
  if (delta > 3000) {
    window.legado.addReadTime(book.value.name, book.value.author, delta, 0, 0);
  }
}

function onKeyDown(ev: KeyboardEvent) {
  if (ev.ctrlKey && (ev.key === 'f' || ev.key === 'F')) {
    ev.preventDefault();
    activeDrawer.value = 'find';
    return;
  }
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
  if (ev.key === 'Escape') {
    if (activeDrawer.value) activeDrawer.value = null;
    else exitReader();
  } else if (ev.key === 'ArrowLeft') turnPage(-1);
  else if (ev.key === 'ArrowRight') turnPage(1);
  else if (ev.key === 'r' || ev.key === 'R') autoRead.toggle();
  else if (ev.key === 'm' || ev.key === 'M') store.toggleMiniMode();
  else if (ev.key === '[') adjustAutoSpeed(-4);
  else if (ev.key === ']') adjustAutoSpeed(4);
  else if (ev.key === 't' || ev.key === 'T') openDrawer('toc');
  else if (ev.key === 'b' || ev.key === 'B') addQuickBookmark();
  else if (ev.key === 'd' || ev.key === 'D') {
    const isDark = readerTheme.value.isDark;
    store.saveSettings({ readerThemeId: isDark ? 'warm-paper' : 'night-slate' });
  } else if (ev.key === ' ') {
    ev.preventDefault();
    if (autoRead.active.value) autoRead.togglePause();
    else if (tts.playing.value) tts.togglePause();
    else if (store.settings.pageMode !== 'scroll') turnPage(1);
    else scrollRef.value?.scrollBy({ top: Math.round((scrollRef.value.clientHeight || 600) * 0.85), behavior: 'smooth' });
  }
}

onMounted(() => {
  initReader();
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', recalcPagination);
  readTrackTimer = setInterval(flushReadTime, 30_000);
  offAiChunk = window.legado.onAiStreamChunk((ev) => {
    if (ev.sessionId !== floatingAiSessionId.value) return;
    const sess = floatingAiSession.value;
    if (!sess) return;
    const last = sess.messages[sess.messages.length - 1];
    if (last && last.role === 'assistant') {
      last.content = ev.content;
      last.reasoning = ev.reasoning;
      nextTick(() => {
        if (floatAiScroll.value) floatAiScroll.value.scrollTop = floatAiScroll.value.scrollHeight;
      });
    }
  });
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', recalcPagination);
  if (readTrackTimer) clearInterval(readTrackTimer);
  offAiChunk?.();
  flushReadTime();
});
</script>

<style scoped>
.reader-root {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: background 0.2s ease, color 0.2s ease;
}

.rd-topbar {
  position: absolute;
  top: 10px;
  left: 16px;
  right: 16px;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  z-index: 30;
  transition: transform 0.2s ease, opacity 0.2s ease;
}

.rd-topbar.hidden {
  transform: translateY(-130%);
  opacity: 0;
  pointer-events: none;
}

.tb-l,
.tb-r {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.rd-book-name {
  font-size: 13.5px;
  font-weight: 700;
}

.rd-ch-name {
  font-size: 11.5px;
  color: var(--lc-text-muted);
}

.cover-scan-line {
  position: absolute;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--rd-accent);
  box-shadow: 0 0 12px var(--rd-accent);
  z-index: 25;
  pointer-events: none;
}

.audio-bar {
  position: absolute;
  top: 66px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 28;
  padding: 6px 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12.5px;
}

.audio-el {
  height: 30px;
}

.rd-viewport {
  flex: 1;
  user-select: text;
}

.rd-viewport.mode-scroll {
  padding: 72px 24px 120px;
}

.rd-viewport.mode-paged {
  overflow: hidden;
  padding: 64px 48px 50px;
}

.rd-viewport.mode-paged .rd-article {
  height: 100%;
  column-fill: auto;
  column-count: 1;
  column-gap: 48px;
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.rd-viewport.mode-double .rd-article {
  column-count: 2;
  column-rule: 1px solid color-mix(in srgb, var(--rd-sub) 18%, transparent);
}

.rd-article {
  margin: 0 auto;
}

.rd-title {
  margin: 0 0 24px;
  font-size: 1.42em;
  font-weight: 800;
  line-height: 1.35;
}

.rd-loading,
.rd-error {
  padding: 64px 20px;
  text-align: center;
  color: var(--rd-sub);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.rd-para-wrap {
  border-radius: 8px;
  padding: 2px 6px;
  transition: background 0.2s ease;
  break-inside: avoid-column;
}

.rd-para-wrap.tts-active {
  background: color-mix(in srgb, var(--rd-accent) 16%, transparent);
}

.rd-para-wrap.find-flash {
  background: rgba(245, 158, 11, 0.28);
}

.rd-para {
  margin: 0;
  text-align: justify;
  word-break: break-word;
}

.rd-para.indent {
  text-indent: 2em;
}

.review-bubble-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: 8px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--rd-sub) 38%, transparent);
  background: transparent;
  color: var(--rd-sub);
  font-size: 11px;
  vertical-align: middle;
  text-indent: 0;
  cursor: pointer;
  opacity: 0.8;
  transition: all 0.14s ease;
}

.is-dark-paper.bubble-invert .review-bubble-btn {
  border-color: rgba(255, 255, 255, 0.42);
  color: rgba(255, 255, 255, 0.86);
}

.review-bubble-btn.zero {
  opacity: 0.26;
}

.rd-para-wrap:hover .review-bubble-btn.zero,
.review-bubble-btn:hover {
  opacity: 1;
  border-color: var(--rd-accent);
  color: var(--rd-accent);
}

.paged-footer {
  height: 40px;
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--rd-sub);
  border-top: 1px solid color-mix(in srgb, var(--rd-sub) 16%, transparent);
}

.rd-img-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.rd-content-img {
  max-width: 100%;
  border-radius: 8px;
}

.rd-ill-card {
  margin: 14px 0;
  padding: 10px;
  border-radius: 12px;
  background: rgba(128, 128, 128, 0.08);
  display: grid;
  gap: 8px;
}

.rd-ill-card.layout-double,
.rd-ill-card.layout-quad_grid {
  grid-template-columns: 1fr 1fr;
}

.rd-ill-card.layout-triple {
  grid-template-columns: 1fr 1fr 1fr;
}

.rd-ill-img {
  width: 100%;
  border-radius: 8px;
  object-fit: cover;
}

.rd-ill-foot {
  grid-column: 1 / -1;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--rd-sub);
}

.rd-chapter-nav {
  margin-top: 42px;
  padding-top: 20px;
  border-top: 1px solid color-mix(in srgb, var(--rd-sub) 25%, transparent);
  display: flex;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
}

.sel-menu {
  position: fixed;
  z-index: 80;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px 6px;
}

.sm-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  padding: 5px 10px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.sm-btn:hover {
  background: var(--lc-accent-soft);
}

.sm-btn.accent {
  color: var(--lc-accent);
}

.float-bar {
  position: fixed;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  z-index: 40;
  padding: 6px 14px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}

.rd-drawer {
  position: fixed;
  top: 52px;
  right: 16px;
  bottom: 16px;
  width: 368px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  padding: 14px;
  color: var(--lc-text);
}

.rd-drawer.wide {
  width: 440px;
}

.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.drawer-head h3 {
  margin: 0;
  font-size: 15px;
}

.dh-ops {
  display: flex;
  align-items: center;
  gap: 4px;
}

.drawer-body {
  flex: 1;
  min-height: 0;
}

.ai-float-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-float-msgs {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fai-msg {
  padding: 9px 12px;
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.6;
  user-select: text;
}

.fai-msg.user {
  align-self: flex-end;
  background: var(--lc-accent);
  color: #fff;
  max-width: 88%;
}

.fai-msg.assistant {
  align-self: flex-start;
  background: rgba(var(--lc-surface-rgb), 0.78);
  border: 1px solid var(--lc-border);
  max-width: 94%;
}

.fai-think {
  margin-bottom: 6px;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--lc-accent-soft);
  font-size: 11.5px;
}

.fai-think pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  font-family: inherit;
}

.fai-text {
  white-space: pre-wrap;
}

.fai-input-row {
  display: flex;
  gap: 8px;
  align-items: flex-end;
}

.toc-tools {
  display: flex;
  gap: 6px;
  margin-bottom: 10px;
}

.toc-item {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--lc-text);
  text-align: left;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}

.toc-item:hover {
  background: var(--lc-accent-soft);
}

.toc-item.active {
  background: var(--lc-accent);
  color: #fff;
  font-weight: 700;
}

.bm-item {
  padding: 10px;
  margin-bottom: 8px;
  cursor: pointer;
}

.bm-ch {
  font-size: 12.5px;
  font-weight: 700;
  margin-bottom: 4px;
}

.bm-text {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.bm-foot {
  margin-top: 6px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: var(--lc-text-muted);
}

.rev-quote {
  font-size: 12.5px;
  color: var(--lc-text-secondary);
  padding: 8px 10px;
  border-left: 3px solid var(--lc-accent);
  background: var(--lc-accent-soft);
  border-radius: 6px;
  margin-bottom: 10px;
}

.rev-compose {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
}

.rev-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rev-item {
  padding: 10px;
  font-size: 12.5px;
}

.rev-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.rev-time {
  margin-left: auto;
  font-size: 11px;
  color: var(--lc-text-muted);
}

.rev-content {
  line-height: 1.55;
  user-select: text;
}

.rev-replies-fold {
  margin-top: 6px;
  font-size: 12px;
  color: var(--lc-accent);
}

.rev-replies {
  margin-top: 6px;
  padding-left: 10px;
  border-left: 2px solid var(--lc-border);
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--lc-text-secondary);
}

.settings-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.st-label {
  font-size: 12.5px;
  font-weight: 700;
  margin-bottom: 8px;
}

.chip-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
}

.theme-swatches {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.swatch {
  border: 2px solid transparent;
  border-radius: 10px;
  padding: 9px 8px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.swatch.active {
  border-color: var(--lc-accent);
}

.st-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
}

.st-check {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.cs-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cs-row {
  padding: 10px 12px;
  text-align: left;
  cursor: pointer;
  color: var(--lc-text);
}

.cs-name {
  font-weight: 700;
  font-size: 13.5px;
}

.cs-sub {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.role-cast-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.role-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--lc-border);
}

.role-info {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
}

.ir-sub {
  font-size: 12px;
  color: var(--lc-text-muted);
}
</style>
