<template>
  <div
    class="reader-root"
    :class="{
      'is-dark-paper': isDarkReader,
      'bubble-invert': store.settings.reviewBubbleInvert,
      'is-auto-reading': autoRead.active.value,
    }"
    :style="rootStyle"
  >
    <!-- 短剧 / 视频模式（1:1 复刻 Android VideoPlayerActivity + VideoPlay.kt，严格仅预缓下一集） -->
    <VideoPlayerView
      v-if="isVideoMode"
      :book="book"
      :chapters="chapters"
      :chapter-index="chapterIndex"
      :video-url="chapterVideoUrl || ''"
      :next-video-url="preloadedNextVideoUrl"
      :loading="loadingChapter"
      :load-error="loadError"
      :initial-pos-sec="book?.durChapterIndex === chapterIndex ? book?.durChapterPos : 0"
      @exit="exitReader"
      @open-book-info="openCurrentBookInfo"
      @refresh-chapter="loadChapter(chapterIndex, true)"
      @select-chapter="(idx) => loadChapter(idx)"
      @prev-chapter="goPrevChapter"
      @next-chapter="goNextChapter"
      @progress="saveVideoProgress"
      @ready-to-preload="onMediaReadyToPreload"
    />

    <template v-else>
    <!-- 阅读自定义背景图 -->
    <div
      v-if="readerBgImageUrl"
      class="rd-bg-img"
      :style="{
        backgroundImage: `url('${readerBgImageUrl}')`,
        opacity: (store.settings.readerBgAlpha ?? 100) / 100,
      }"
    />

    <!-- 亮度遮罩（跟随自动亮度开关与 0..255 亮度条） -->
    <div
      v-if="!store.settings.readerBrightnessAuto && store.settings.readerBrightness < 255"
      class="rd-brightness-veil"
      :style="{ opacity: ((255 - store.settings.readerBrightness) / 255) * 0.72 }"
    />

    <!-- 顶部页眉（章节标题 + 实时时间，对齐 docs/5.png） -->
    <header
      v-if="store.settings.showHeaderFooter"
      class="rd-page-header"
      :class="{ 'has-divider': store.settings.showHeaderFooterDivider }"
    >
      <span class="ph-left">{{ currentChapter?.title || book?.name }}</span>
      <span class="ph-right">{{ clockText }}</span>
    </header>

    <!-- 右上角整页书签带（点击一键添加/取消本页书签，对齐 MoreConfigDialog 尖角/凹口样式） -->
    <button
      class="page-bookmark-ribbon"
      :class="[
        store.settings.pageBookmarkStyle === 'pointed' ? 'style-pointed' : 'style-notched',
        { marked: hasPageBookmark },
      ]"
      :title="hasPageBookmark ? '取消本章整页书签' : '添加整页书签'"
      @click.stop="togglePageBookmark"
    />

    <!-- 有声书原生音频播放器（支持自动连播下一章 + 链接过期自动刷新） -->
    <div v-if="chapterAudioUrl" class="audio-bar lc-glass-pill" @click.stop>
      <Headphones :size="16" />
      <span class="audio-label">{{ currentChapter?.title || '有声音频' }}</span>
      <audio
        ref="sourceAudioRef"
        :src="chapterAudioUrl"
        controls
        autoplay
        class="audio-el"
        @ended="onSourceAudioEnded"
        @error="onSourceAudioError"
      />
      <button class="lc-btn sm" :disabled="chapterIndex <= 0" @click="goPrevChapter">上一集</button>
      <button class="lc-btn sm" :disabled="chapterIndex >= chapters.length - 1" @click="goNextChapter">下一集</button>
      <button class="lc-btn sm" @click="loadChapter(chapterIndex, true)">刷新</button>
    </div>

    <!-- 阅读主舞台（包含主视口 + 1:1 AutoPager 连续滚动下一页卷帘覆绘层） -->
    <div ref="stageRef" class="rd-stage">
      <!-- 主正文视口（覆盖/微读/滑动/仿真/无动画 = 左右分页翻页；滚动/漫画 = 上下滚动翻页） -->
      <main
        ref="scrollRef"
        class="rd-viewport"
        :class="[
          isScrollPageMode ? 'mode-scroll lc-scroll' : 'mode-paged',
          isDoublePage ? 'mode-double' : '',
          isMangaMode ? 'mode-manga' : '',
        ]"
        @wheel="onViewportWheel"
        @click="onCanvasClick"
        @mouseup="onTextSelection"
      >
        <article ref="articleRef" class="rd-article" :style="articleStyle">
          <h1
            v-if="!isMangaMode && store.settings.titleMode !== 'hidden'"
            class="rd-title"
            :class="{ 'is-centered': store.settings.titleMode === 'center' }"
          >
            {{ displayTitle }}
          </h1>

          <div v-if="loadingChapter" class="rd-loading">正在加载章节正文...</div>
          <div v-else-if="loadError" class="rd-error">
            <div>{{ loadError }}</div>
            <div class="rd-error-actions">
              <button class="lc-btn primary" @click.stop="loadChapter(chapterIndex, true)">重新加载</button>
              <button v-if="book?.origin !== 'loc_book'" class="lc-btn" @click.stop="openChangeSource">
                换源
              </button>
            </div>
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
                'manga-item': isMangaMode,
              }"
            >
              <div v-if="paragraphImages(p).length" class="rd-img-group" :class="{ 'manga-imgs': isMangaMode }">
                <template v-for="(img, idx) in paragraphImages(p)" :key="idx">
                  <div
                    v-if="img.kind !== 'normal'"
                    class="rd-rich-card"
                    :class="`kind-${img.kind}`"
                    :title="img.alt || '点击查看评论详情'"
                    @click.stop="onContentImageClick(img)"
                  >
                    <img
                      :src="img.src"
                      class="rd-rich-img"
                      :alt="img.alt || ''"
                      @load="() => recalcPagination()"
                    />
                  </div>
                  <img
                    v-else
                    :src="img.src"
                    class="rd-content-img"
                    :class="{ 'manga-img': isMangaMode }"
                    :loading="isMangaMode ? 'lazy' : 'eager'"
                    referrerpolicy="no-referrer"
                    :alt="img.alt || ''"
                    @load="() => recalcPagination()"
                    @error="() => recalcPagination()"
                    @click="onNormalImageClick($event, img)"
                    @dblclick.stop="openLightbox(img.src)"
                  />
                </template>
              </div>

              <p v-if="p.text" class="rd-para" :style="paraStyle">
                <span v-html="renderHighlightedText(p.text)" />
                <button
                  v-if="shouldShowBubble(p)"
                  class="review-bubble-btn"
                  :class="{ zero: getBubbleCount(p) === 0, 'has-remote': p.bubbles.length > 0 }"
                  :title="getBubbleCount(p) > 0 ? `查看 ${getBubbleLabel(p)} 条段评` : '添加段评'"
                  @click.stop="onParagraphBubbleClick(p)"
                >
                  <MessageSquare :size="11" />
                  <span>{{ getBubbleLabel(p) }}</span>
                </button>
              </p>

              <div
                v-for="ill in illustrationsAt(p.index)"
                :key="ill.id"
                class="rd-ill-card"
                :class="`layout-${ill.layoutType}`"
              >
                <img
                  v-for="(img, idx) in ill.images"
                  :key="idx"
                  :src="img"
                  class="rd-ill-img"
                  alt=""
                  @click.stop="openLightbox(img)"
                />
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
              <img
                v-for="(img, idx) in ill.images"
                :key="idx"
                :src="img"
                class="rd-ill-img"
                alt=""
                @click.stop="openLightbox(img)"
              />
            </div>

            <!-- 滚动模式章末翻章栏 -->
            <footer v-if="isScrollPageMode" class="rd-chapter-nav">
              <button class="lc-btn" :disabled="chapterIndex <= 0" @click.stop="goPrevChapter">
                ← 上一章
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

      <!-- 1:1 复刻 Android AutoPager.onDraw：左右分页下「自动翻页-连续滚动」实时从上往下覆绘下一页画面 -->
      <div
        v-if="showAutoCurtain"
        class="rd-auto-curtain"
        :style="{
          background: rootStyle.background,
          clipPath: `inset(0 0 ${Math.max(0, 100 - autoRead.coverProgress.value)}% 0)`,
        }"
      >
        <div
          v-if="readerBgImageUrl"
          class="rd-bg-img"
          :style="{
            backgroundImage: `url('${readerBgImageUrl}')`,
            opacity: (store.settings.readerBgAlpha ?? 100) / 100,
          }"
        />
        <div class="rd-viewport mode-paged" :class="{ 'mode-double': isDoublePage }">
          <article class="rd-article" :style="curtainArticleStyle">
            <h1
              v-if="store.settings.titleMode !== 'hidden'"
              class="rd-title"
              :class="{ 'is-centered': store.settings.titleMode === 'center' }"
            >
              {{ curtainDisplayTitle }}
            </h1>
            <div
              v-for="p in curtainParagraphs"
              :key="`curt_${p.index}`"
              class="rd-para-wrap"
            >
              <div v-if="paragraphImages(p).length" class="rd-img-group">
                <img
                  v-for="(img, idx) in paragraphImages(p)"
                  :key="idx"
                  :src="img.src"
                  :class="img.kind !== 'normal' ? 'rd-rich-img' : 'rd-content-img'"
                  alt=""
                />
              </div>
              <p v-if="p.text" class="rd-para" :style="paraStyle">
                <span v-html="renderHighlightedText(p.text)" />
                <span
                  v-if="shouldShowBubble(p)"
                  class="review-bubble-btn"
                  :class="{ zero: getBubbleCount(p) === 0, 'has-remote': p.bubbles.length > 0 }"
                >
                  <MessageSquare :size="11" />
                  <span>{{ getBubbleLabel(p) }}</span>
                </span>
              </p>
            </div>
          </article>
        </div>
      </div>

      <!-- 自动阅读 1px 强调色进度扫描线（与 AutoPager.onDraw drawRect 完全一致） -->
      <div
        v-if="showAutoCurtain"
        class="auto-scan-line"
        :style="{ top: `${autoRead.coverProgress.value}%` }"
      />
    </div>

    <!-- 底部页脚（书名 + 页码/总页数 + 阅读进度%，对齐 docs/5.png & docs/8.png） -->
    <footer
      v-if="store.settings.showHeaderFooter"
      class="rd-page-footer"
      :class="{ 'has-divider': store.settings.showHeaderFooterDivider }"
    >
      <span class="pf-left">{{ book?.name }}</span>
      <span class="pf-right">
        <template v-if="!isScrollPageMode">
          {{ currentPage + 1 }}/{{ totalPages }} ·
        </template>
        {{ chapterProgressPercent }}%
      </span>
    </footer>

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

    <!-- 后台听书迷你悬浮圆封胶囊（1:1 复刻 docs/12.png 左上角圆封+暂停+关闭） -->
    <div
      v-if="tts.playing.value && activeSheet !== 'aloud' && activeSheet !== 'immersive'"
      class="tts-mini-pill lc-glass-pill"
      @click.stop="activeSheet = 'aloud'"
    >
      <div class="tm-cover" :class="{ spinning: !tts.paused.value }">
        <img v-if="book?.customCoverUrl || book?.coverUrl" :src="book?.customCoverUrl || book?.coverUrl" alt="" />
        <Headphones v-else :size="16" />
      </div>
      <button class="tm-btn" title="播放/暂停" @click.stop="tts.togglePause()">
        <Play v-if="tts.paused.value" :size="15" />
        <Pause v-else :size="15" />
      </button>
      <button class="tm-btn" title="关闭听书" @click.stop="tts.stop()">
        <X :size="15" />
      </button>
    </div>

    <!-- 1. 主菜单覆盖层（view_read_menu.xml 1:1） -->
    <ReadMenuOverlay
      v-if="activeSheet === 'menu'"
      :book="book"
      :chapter-title="currentChapter?.title || ''"
      :chapter-index="chapterIndex"
      :total-chapters="chapters.length"
      :current-page="currentPage"
      :total-pages="totalPages"
      :auto-read-active="autoRead.active.value"
      :tts-playing="tts.playing.value"
      :is-dark-reader="isDarkReader"
      @close="activeSheet = null"
      @exit="exitReader"
      @open-book-info="openCurrentBookInfo"
      @change-source="openChangeSource"
      @refresh-chapter="loadChapter(chapterIndex, true)"
      @cache-chapters="cacheNextChapters"
      @source-action="handleSourceAction"
      @more-action="handleMoreAction"
      @prev-chapter="goPrevChapter"
      @next-chapter="goNextChapter"
      @jump-chapter="(idx) => loadChapter(idx)"
      @jump-page="(p) => (currentPage = p)"
      @open-search="activeSheet = 'find'"
      @toggle-auto-read="onToggleAutoRead"
      @open-replace="openReplaceRules"
      @toggle-night="toggleNightReader"
      @open-toc="openTocSheet('toc')"
      @open-aloud="onOpenReadAloud"
      @open-style="activeSheet = 'style'"
      @open-more-config="activeSheet = 'more'"
    />

    <!-- 2. 自动阅读底部面板（dialog_auto_read.xml 1:1） -->
    <AutoReadSheet
      v-if="activeSheet === 'auto'"
      @close="activeSheet = null"
      @open-toc="openTocSheet('toc')"
      @open-main-menu="activeSheet = 'menu'"
      @stop="stopAutoRead"
      @open-anim-setting="activeSheet = 'style'"
    />

    <!-- 3. 朗读底部面板（dialog_read_aloud.xml 1:1） -->
    <ReadAloudSheet
      v-if="activeSheet === 'aloud'"
      :playing="tts.playing.value"
      :paused="tts.paused.value"
      :loading="tts.loading.value"
      :current-paragraph="tts.currentIndex.value"
      :total-paragraphs="paragraphs.length"
      :remaining-timer-sec="tts.remainingTimerSec.value"
      :active-engine-label="activeTtsEngineLabel"
      @close="activeSheet = null"
      @prev-chapter="goPrevChapter"
      @next-chapter="goNextChapter"
      @prev-sentence="tts.jumpParagraph(-1)"
      @next-sentence="tts.jumpParagraph(1)"
      @toggle-play="onToggleTtsPlay"
      @stop="stopTts"
      @seek-paragraph="(idx) => tts.jumpTo(idx)"
      @set-timer="(m) => tts.setSleepTimer(m)"
      @open-immersive="activeSheet = 'immersive'"
      @choose-engine="enginePickerOpen = true"
      @open-ai-role="openRoleCastDialog"
      @cache-tts="cacheCurrentTts"
      @to-backstage="activeSheet = null"
      @open-tts-setting="openTtsSettings"
    />

    <!-- 4. 沉浸听书页 & 原生有声书全屏播放器（1:1 复刻 docs/14.png & AudioPlayActivity） -->
    <ImmersiveAudioView
      v-if="activeSheet === 'immersive' || isSourceAudioBookMode"
      :book="book"
      :chapter-title="displayTitle"
      :paragraphs="paragraphs"
      :playing="tts.playing.value"
      :paused="tts.paused.value"
      :current-paragraph="tts.currentIndex.value"
      :current-speaker="tts.currentSpeaker.value"
      :remaining-timer-sec="tts.remainingTimerSec.value"
      :active-engine-label="activeTtsEngineLabel"
      :source-audio-url="chapterAudioUrl"
      :next-audio-url="preloadedNextAudioUrl"
      :is-source-audio-book="isSourceAudioBookMode"
      :loading="loadingChapter"
      :load-error="loadError"
      :initial-pos-sec="chapterIndex === (book?.durChapterIndex || 0) ? (book?.durChapterPos || 0) : 0"
      @close="isSourceAudioBookMode ? exitReader() : (activeSheet = null)"
      @open-aloud-sheet="activeSheet = 'aloud'"
      @open-book-info="openCurrentBookInfo"
      @refresh-chapter="loadChapter(chapterIndex, true)"
      @prev-chapter="goPrevChapter"
      @next-chapter="goNextChapter"
      @seek-paragraph="(idx) => tts.jumpTo(idx)"
      @open-review="(p) => onParagraphBubbleClick(p)"
      @toggle-play="onToggleTtsPlay"
      @prev-sentence="tts.jumpParagraph(-1)"
      @next-sentence="tts.jumpParagraph(1)"
      @cycle-timer="cycleTimerPreset"
      @cycle-rate="cycleTtsRate"
      @cache-tts="cacheCurrentTts"
      @open-toc="openTocSheet('toc')"
      @source-audio-ended="onSourceAudioEnded"
      @source-audio-error="onSourceAudioError"
      @audio-progress="saveVideoProgress"
      @ready-to-preload="onMediaReadyToPreload"
    />

    <!-- 5. 阅读界面设置（ReadStyleDialog 三 Tab 1:1） -->
    <ReadStyleSheet v-if="activeSheet === 'style'" @close="activeSheet = null" />

    <!-- 6. 更多设置（MoreConfigDialog 1:1） -->
    <MoreConfigSheet v-if="activeSheet === 'more'" @close="activeSheet = null" />

    <!-- 7. 目录 / 书签侧栏（TocActivity 1:1） -->
    <TocBookmarkSheet
      v-if="activeSheet === 'toc'"
      :chapters="chapters"
      :bookmarks="bookmarks"
      :current-chapter-index="chapterIndex"
      :cached-indices="cachedChapterIndices"
      :initial-tab="tocInitialTab"
      @close="activeSheet = null"
      @select-chapter="(idx) => { activeSheet = null; loadChapter(idx); }"
      @add-bookmark="addQuickBookmark"
      @delete-bookmark="deleteBookmarkItem"
    />

    <!-- 8. 全文搜索 / 段评 / 伴读 AI 玻璃抽屉 -->
    <aside
      v-if="activeSheet === 'find' || activeSheet === 'review' || activeSheet === 'ai'"
      class="rd-drawer lc-surface"
      @click.stop
    >
      <div class="dr-head">
        <h3>{{ sideDrawerTitle }}</h3>
        <button class="lc-icon-btn" @click="activeSheet = null">
          <X :size="17" />
        </button>
      </div>

      <!-- 全文搜索 -->
      <div v-if="activeSheet === 'find'" class="dr-body lc-scroll">
        <div class="find-bar">
          <input
            v-model="findQuery"
            class="lc-input"
            placeholder="输入关键词或正则表达式..."
            @keydown.enter="runBookSearch"
          />
          <button class="lc-btn primary sm" @click="runBookSearch">搜索</button>
        </div>
        <label class="find-opt">
          <input v-model="findRegex" type="checkbox" />
          <span>正则搜索（搜索已缓存与当前章节）</span>
        </label>
        <div v-if="findSearched" class="find-stat">共匹配 {{ findMatches.length }} 处</div>
        <div class="find-list">
          <button
            v-for="(m, idx) in findMatches"
            :key="idx"
            class="find-item"
            @click="jumpToSearchMatch(m)"
          >
            <div class="fi-ch">{{ m.chapterTitle }}</div>
            <div class="fi-snip">{{ m.snippet }}</div>
          </button>
        </div>
      </div>

      <!-- 段评 / 章评 -->
      <div v-else-if="activeSheet === 'review'" class="dr-body lc-scroll">
        <div class="rev-tabs">
          <button class="lc-chip" :class="{ active: reviewTab === 'para' }" @click="reviewTab = 'para'">
            段评
          </button>
          <button class="lc-chip" :class="{ active: reviewTab === 'chapter' }" @click="reviewTab = 'chapter'">
            章评 / 本地评论
          </button>
        </div>

        <div v-if="activeReviewPara && reviewTab === 'para'" class="rev-quote">
          “{{ activeReviewPara.text.slice(0, 120) }}{{ activeReviewPara.text.length > 120 ? '…' : '' }}”
        </div>

        <div class="rev-compose">
          <textarea
            v-model="newCommentText"
            class="lc-textarea"
            rows="2"
            :placeholder="reviewTab === 'para' ? '写下你的段评想法...' : '写下本章书评...'"
          />
          <button class="lc-btn primary sm" @click="submitParagraphComment">发表</button>
        </div>

        <div v-if="loadingReview" class="lc-empty">正在拉取书源段评...</div>
        <div v-else-if="!displayedReviewItems.length" class="lc-empty">暂无评论，欢迎抢沙发</div>
        <div v-else class="rev-list">
          <div v-for="c in displayedReviewItems" :key="c.id" class="rev-item">
            <div class="rev-top">
              <strong>{{ c.author }}</strong>
              <span v-if="c.isGodComment" class="lc-badge">神评</span>
              <span class="rev-time">{{ c.time }}</span>
            </div>
            <div class="rev-content">{{ c.content }}</div>
            <div v-if="c.replies?.length" class="rev-replies">
              <div v-for="r in c.replies" :key="r.id" class="rev-reply">
                <strong>{{ r.author }}：</strong>{{ r.content }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 悬浮伴读 AI -->
      <div v-else-if="activeSheet === 'ai'" class="dr-body ai-drawer">
        <div class="ai-head-tools">
          <button class="lc-btn sm" @click="openAiFullScreen">进入全屏 AI 中心</button>
        </div>
        <div ref="floatAiScroll" class="ai-msgs lc-scroll">
          <div v-if="!floatingAiSession?.messages.length" class="lc-empty">
            向伴读 AI 提问剧情、人物关系或选中段落分析
          </div>
          <div
            v-for="m in floatingAiSession?.messages || []"
            :key="m.id"
            class="ai-msg"
            :class="m.role"
          >
            <details v-if="m.reasoning" class="ai-reason">
              <summary>思考过程</summary>
              <pre>{{ m.reasoning }}</pre>
            </details>
            <div class="ai-text">{{ m.content }}</div>
          </div>
        </div>
        <div class="ai-input-row">
          <textarea
            v-model="floatingAiInput"
            class="lc-textarea"
            rows="2"
            placeholder="提问本书剧情..."
            @keydown.ctrl.enter="sendFloatingAi"
          />
          <button class="lc-btn primary" :disabled="floatingAiStreaming" @click="sendFloatingAi">
            {{ floatingAiStreaming ? '思考中' : '发送' }}
          </button>
        </div>
      </div>
    </aside>

    <!-- 图片点击放大 Lightbox（1:1 对齐 docs/8.png：支持滚轮缩放 / 倍率调节 / 多图左右翻页） -->
    <div
      v-if="lightboxSrc"
      class="lightbox-mask"
      @click="closeLightbox"
      @wheel.prevent="onLightboxWheel"
    >
      <img
        :src="lightboxSrc"
        class="lightbox-img"
        :style="{ transform: `scale(${lightboxZoom})` }"
        alt=""
        @click.stop
      />
      <button
        v-if="lightboxList.length > 1"
        class="lightbox-nav prev"
        title="上一张 (←)"
        @click.stop="stepLightbox(-1)"
      >
        ‹
      </button>
      <button
        v-if="lightboxList.length > 1"
        class="lightbox-nav next"
        title="下一张 (→)"
        @click.stop="stepLightbox(1)"
      >
        ›
      </button>
      <div class="lightbox-tools" @click.stop>
        <button class="lb-tool-btn" @click="lightboxZoom = Math.max(0.5, +(lightboxZoom - 0.25).toFixed(2))">-</button>
        <span class="lb-zoom-val">{{ Math.round(lightboxZoom * 100) }}%</span>
        <button class="lb-tool-btn" @click="lightboxZoom = Math.min(4, +(lightboxZoom + 0.25).toFixed(2))">+</button>
        <button class="lb-tool-btn" @click="lightboxZoom = 1">1:1</button>
        <span v-if="lightboxList.length > 1" class="lb-counter">
          {{ lightboxIndex + 1 }} / {{ lightboxList.length }}
        </span>
      </div>
      <button class="lightbox-close" @click="closeLightbox">
        <X :size="22" />
      </button>
    </div>

    <!-- 换源弹窗 -->
    <GlassDialog v-model:open="changeSourceOpen" title="更换书源" width="600px">
      <div v-if="searchingSources" class="lc-empty">正在全书源搜索同名书籍...</div>
      <div v-else-if="!sourceCandidates.length" class="lc-empty">未找到其他可用书源</div>
      <div v-else class="cs-list">
        <button
          v-for="cand in sourceCandidates"
          :key="cand.bookUrl + cand.origin"
          class="cs-row lc-surface"
          @click="applyNewSource(cand)"
        >
          <div class="cs-name">{{ cand.originName }}</div>
          <div class="cs-sub">{{ cand.latestChapterTitle || '未知最新章' }} · {{ cand.author }}</div>
        </button>
      </div>
      <template #footer>
        <button class="lc-btn" @click="changeSourceOpen = false">关闭</button>
      </template>
    </GlassDialog>

    <!-- 朗读引擎选择弹窗（SpeakEngineDialog 1:1，含 V2 脚本引擎 / 试听 / 本书或通用生效） -->
    <SpeakEngineDialog
      v-model:open="enginePickerOpen"
      :book-url="book?.bookUrl"
      :current-selection="effectiveTtsSelection"
      @applied="onTtsEngineApplied"
    />

    <!-- AI 角色配音表弹窗（两段式分级音色选择器：按引擎分类 + 实时搜索 + 男女声筛选 + 试听 + 风格选择） -->
    <AiRoleCastDialog
      v-model:open="roleCastOpen"
      :book-name="book?.name || ''"
      :bindings="bookBindings"
      :detected-speakers="detectedSpeakers"
      :analyzing-roles="analyzingRoles"
      :default-engine-label="activeTtsEngineLabel"
      @analyze-roles="analyzeChapterRoles"
      @save-binding="saveRoleVoice"
      @delete-binding="deleteRoleVoice"
    />

    <!-- 查词弹窗 -->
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

    <!-- 编辑章节内容弹窗 -->
    <GlassDialog v-model:open="editContentOpen" title="编辑当前章正文" width="680px">
      <textarea v-model="editContentText" class="lc-textarea" rows="16" />
      <template #footer>
        <button class="lc-btn" @click="editContentOpen = false">取消</button>
        <button class="lc-btn primary" @click="applyEditedContent">保存修改</button>
      </template>
    </GlassDialog>

    <!-- 书源登录弹窗（点击顶栏书源名 → 登录书源） -->
    <SourceLoginDialog
      v-model:open="sourceLoginOpen"
      :source="currentBookSource"
      @logged-in="loadChapter(chapterIndex, true)"
    />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import * as OpenCC from 'opencc-js';
import { Headphones, MessageSquare, Pause, Play, X } from 'lucide-vue-next';
import { useAppStore } from '@/stores/appStore';
import { DICT_SEARCH_ENGINES } from '../../shared/defaults';
import type {
  AiChatMessage,
  AiChatSession,
  BookChapter,
  BookIllustration,
  Bookmark,
  BookTtsVoiceBinding,
  PendingReviewComment,
  ReviewCommentItem,
  RichContentImage,
  SearchResultBook,
} from '../../shared/types';
import type { ParsedChapterParagraphDto } from '../../shared/ipcApi';
import { useAutoRead } from '@/hooks/useAutoRead';
import { useTtsPlayer } from '@/hooks/useTtsPlayer';
import GlassDialog from '@/components/GlassDialog.vue';
import SourceLoginDialog from '@/components/SourceLoginDialog.vue';
import ReadMenuOverlay from '@/components/reader/ReadMenuOverlay.vue';
import SpeakEngineDialog, { type EffectiveTtsSelection } from '@/components/reader/SpeakEngineDialog.vue';
import AiRoleCastDialog, { type RoleVoiceSavePayload } from '@/components/reader/AiRoleCastDialog.vue';
import AutoReadSheet from '@/components/reader/AutoReadSheet.vue';
import ReadAloudSheet from '@/components/reader/ReadAloudSheet.vue';
import ImmersiveAudioView from '@/components/reader/ImmersiveAudioView.vue';
import ReadStyleSheet from '@/components/reader/ReadStyleSheet.vue';
import MoreConfigSheet from '@/components/reader/MoreConfigSheet.vue';
import TocBookmarkSheet from '@/components/reader/TocBookmarkSheet.vue';
import VideoPlayerView from '@/components/reader/VideoPlayerView.vue';

type ActiveSheet =
  | null
  | 'menu'
  | 'auto'
  | 'aloud'
  | 'immersive'
  | 'style'
  | 'more'
  | 'toc'
  | 'find'
  | 'review'
  | 'ai';

const store = useAppStore();
const book = computed(() => store.activeBook);
const readerTheme = computed(() => store.activeReaderTheme);
const currentBookSource = computed(() =>
  book.value ? store.bookSources.find((s) => s.bookSourceUrl === book.value?.origin) || null : null,
);

const stageRef = ref<HTMLElement | null>(null);
const scrollRef = ref<HTMLElement | null>(null);
const articleRef = ref<HTMLElement | null>(null);
const viewportW = ref(960);
const viewportH = ref(600);
const instantPageTurn = ref(false);
const chapters = ref<BookChapter[]>([]);
const cachedChapterIndices = ref<number[]>([]);
const chapterIndex = ref(0);
const paragraphs = ref<ParsedChapterParagraphDto[]>([]);
const nextChapterPreload = ref<{
  bookUrl: string;
  index: number;
  title: string;
  paragraphs: ParsedChapterParagraphDto[];
  cleanText: string;
  audioUrl?: string;
  videoUrl?: string;
} | null>(null);
const preloadedNextVideoUrl = computed(() =>
  nextChapterPreload.value &&
  book.value &&
  nextChapterPreload.value.bookUrl === book.value.bookUrl &&
  nextChapterPreload.value.index === chapterIndex.value + 1
    ? nextChapterPreload.value.videoUrl
    : undefined,
);
const preloadedNextAudioUrl = computed(() =>
  nextChapterPreload.value &&
  book.value &&
  nextChapterPreload.value.bookUrl === book.value.bookUrl &&
  nextChapterPreload.value.index === chapterIndex.value + 1
    ? nextChapterPreload.value.audioUrl
    : undefined,
);
let preloadToken = 0;
let inFlightPreloadKey = '';
let inFlightPreloadPromise: Promise<void> | null = null;
let preloadDeferTimer: ReturnType<typeof setTimeout> | null = null;
let lastTailPreloadRetryKey = '';
let prewarmImageHandles: HTMLImageElement[] = [];
const chapterAudioUrl = ref<string | undefined>(undefined);
const chapterVideoUrl = ref<string | undefined>(undefined);
const sourceAudioRef = ref<HTMLAudioElement | null>(null);
let audioAutoRefreshedUrl = '';
const loadingChapter = ref(false);
const loadError = ref('');

const activeSheet = ref<ActiveSheet>(null);
const tocInitialTab = ref<'toc' | 'bookmark'>('toc');
const bookmarks = ref<Bookmark[]>([]);
const illustrations = ref<BookIllustration[]>([]);
const pendingReviews = ref<PendingReviewComment[]>([]);

// Pagination
const currentPage = ref(0);
const totalPages = ref(1);

// Live clock for page header
const clockText = ref('');
function updateClock() {
  const d = new Date();
  clockText.value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// Search in book
const findQuery = ref('');
const findRegex = ref(false);
const findSearched = ref(false);
const findMatches = ref<
  Array<{ chapterIndex: number; chapterTitle: string; paragraphIndex: number; snippet: string; matchText: string }>
>([]);
const highlightedParaIndex = ref(-1);

// Review drawer
const reviewTab = ref<'para' | 'chapter'>('para');
const activeReviewPara = ref<ParsedChapterParagraphDto | null>(null);
const activeReviewItems = ref<ReviewCommentItem[]>([]);
const loadingReview = ref(false);
const newCommentText = ref('');

// Floating AI
const floatingAiSessionId = ref('');
const floatingAiInput = ref('');
const floatingAiStreaming = ref(false);
const floatAiScroll = ref<HTMLElement | null>(null);

// Dialogs
const enginePickerOpen = ref(false);
const roleCastOpen = ref(false);
const analyzingRoles = ref(false);
const detectedSpeakers = ref<string[]>([]);
const bookBindings = ref<BookTtsVoiceBinding[]>([]);
const dictDialogOpen = ref(false);
const dictWord = ref('');
const changeSourceOpen = ref(false);
const searchingSources = ref(false);
const sourceCandidates = ref<SearchResultBook[]>([]);
const editContentOpen = ref(false);
const editContentText = ref('');
const sourceLoginOpen = ref(false);
const lightboxSrc = ref('');
const lightboxZoom = ref(1);
const lightboxIndex = ref(0);
const lightboxList = computed(() => {
  const out: string[] = [];
  for (const p of paragraphs.value) {
    for (const img of paragraphImages(p)) {
      if (img.kind === 'normal' && img.src) out.push(img.src);
    }
  }
  for (const ill of illustrations.value) {
    for (const src of ill.images) out.push(src);
  }
  return out;
});

// Lazy Chinese S2T / T2S converters (1:1 ReadStyleDialog 简繁转换)
let cachedT2S: ((s: string) => string) | null = null;
let cachedS2T: ((s: string) => string) | null = null;
function convertChinese(text: string): string {
  const mode = store.settings.chineseConverter;
  if (!text || !mode || mode === 'none') return text;
  try {
    if (mode === 't2s') {
      if (!cachedT2S) cachedT2S = OpenCC.Converter({ from: 'tw', to: 'cn' });
      return cachedT2S(text);
    }
    if (mode === 's2t') {
      if (!cachedS2T) cachedS2T = OpenCC.Converter({ from: 'cn', to: 'tw' });
      return cachedS2T(text);
    }
  } catch {
    // ignore converter error
  }
  return text;
}

// Selection floating menu
const selectionMenu = reactive({ visible: false, x: 0, y: 0, text: '' });

const paraRefs = new Map<number, HTMLElement>();
function setParaRef(idx: number, el: HTMLElement | null) {
  if (el) paraRefs.set(idx, el);
  else paraRefs.delete(idx);
}

const currentChapter = computed(() => chapters.value[chapterIndex.value] || null);
const displayTitle = computed(() => convertChinese(currentChapter.value?.title || book.value?.name || ''));

const isDarkReader = computed(() => {
  if (store.settings.readerCustomBgColor) {
    const hex = store.settings.readerCustomBgColor.replace('#', '');
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return 0.299 * r + 0.587 * g + 0.114 * b < 128;
    }
  }
  return readerTheme.value.isDark;
});

const readerBgImageUrl = computed(() => {
  const p = store.settings.readerBgImage;
  if (!p) return '';
  if (/^(https?:|file:|data:)/i.test(p)) return p;
  return `file:///${p.replace(/\\/g, '/')}`;
});

const rootStyle = computed(() => ({
  background: store.settings.readerCustomBgColor || readerTheme.value.bg,
  color: store.settings.readerCustomTextColor || readerTheme.value.text,
  '--rd-sub': readerTheme.value.subText,
  '--rd-accent': store.settings.readerCustomAccentColor || readerTheme.value.accent,
}));

// 1:1 对齐 ReadView.kt: isScroll = (pageAnim == scroll)；漫画自动切换上下连续滚动；短剧切换原生视频播放器；有声书切沉浸听书页
const isVideoMode = computed(() => Boolean(chapterVideoUrl.value) || book.value?.mediaType === 3);
const isSourceAudioBookMode = computed(
  () =>
    !isVideoMode.value &&
    (book.value?.mediaType === 1 || (Boolean(chapterAudioUrl.value) && paragraphs.value.length === 0)),
);
const isMangaMode = computed(() => !isVideoMode.value && !isSourceAudioBookMode.value && book.value?.mediaType === 2);
const isScrollPageMode = computed(() => isMangaMode.value || store.settings.pageAnim === 'scroll');
const isDoublePage = computed(() => !isScrollPageMode.value && Boolean(store.settings.doublePageHorizontal));

const isCurtainCrossingChapter = computed(
  () => currentPage.value + 1 >= totalPages.value && nextChapterPreload.value?.index === chapterIndex.value + 1,
);

const hasNextAutoPage = computed(
  () =>
    currentPage.value + 1 < totalPages.value ||
    nextChapterPreload.value?.index === chapterIndex.value + 1,
);

const showAutoCurtain = computed(
  () =>
    autoRead.active.value &&
    store.settings.autoReadMode !== 'timed' &&
    !isScrollPageMode.value &&
    !loadingChapter.value &&
    hasNextAutoPage.value,
);

const curtainDisplayTitle = computed(() =>
  isCurtainCrossingChapter.value
    ? convertChinese(nextChapterPreload.value?.title || '')
    : displayTitle.value,
);

const curtainParagraphs = computed(() =>
  isCurtainCrossingChapter.value
    ? nextChapterPreload.value?.paragraphs || []
    : paragraphs.value,
);

function buildPagedArticleStyle(pageIndex: number, disableAnim: boolean): Record<string, string> {
  const s = store.settings;
  const weightMap = { light: '300', normal: '400', bold: '600' } as const;
  const rawPadTop = s.readerPaddingTop ?? 12;
  const rawPadBottom = s.readerPaddingBottom ?? 12;
  // 页眉/页脚（22px）与行高半行距已自带自然上下缓冲，彻底避免底部多占留白导致少排一行
  const minHeaderPadTop = s.showHeaderFooterDivider ? 4 : 0;
  const padTop = s.showHeaderFooter ? Math.max(minHeaderPadTop, rawPadTop - 24) : rawPadTop;
  const padBottom = s.showHeaderFooter ? Math.max(0, rawPadBottom - 24) : rawPadBottom;
  const padLeft = s.readerPaddingLeft ?? 36;
  const padRight = s.readerPaddingRight ?? 36;

  const base: Record<string, string> = {
    fontFamily: s.fontFamily,
    fontWeight: weightMap[s.fontWeight || 'normal'],
    fontSize: `${s.fontSize}px`,
    lineHeight: String(s.lineHeight),
    letterSpacing: `${s.letterSpacing}px`,
    paddingTop: `${padTop}px`,
    paddingBottom: `${padBottom}px`,
    '--rd-para-gap': `${s.paragraphSpacing ?? 14}px`,
  };
  if (s.textShadow > 0) {
    const alpha = Math.min(0.65, (s.textShadow / 100) * 0.65);
    base.textShadow = `0 1px 2px rgba(0, 0, 0, ${alpha.toFixed(2)})`;
  }

  if (isScrollPageMode.value) {
    if (isMangaMode.value) {
      return {
        paddingTop: '0px',
        paddingBottom: '24px',
        paddingLeft: '0px',
        paddingRight: '0px',
        maxWidth: '920px',
      };
    }
    base.paddingLeft = `${padLeft}px`;
    base.paddingRight = `${padRight}px`;
    base.maxWidth = `${s.pageWidth}px`;
    return base;
  }

  // 像素精确的左右分页布局：每一页精确占据 viewportW 宽度，翻页步进 = viewportW（单页与双页统一零漂移）
  const pageBoxW = Math.max(320, viewportW.value);
  if (isDoublePage.value) {
    const gap = Math.max(40, Math.round((padLeft + padRight) / 2));
    const halfGap = Math.round(gap / 2);
    const colW = Math.max(140, (pageBoxW - gap * 2) / 2);
    base.width = `${pageBoxW}px`;
    base.height = '100%';
    base.paddingLeft = `${halfGap}px`;
    base.paddingRight = `${halfGap}px`;
    base.columnWidth = `${colW}px`;
    base.columnCount = 'auto';
    base.columnGap = `${gap}px`;
    base.columnFill = 'auto';
  } else {
    // 单页分页模式：按用户配置的「正文最大宽度 (pageWidth)」水平居中，同时保证翻页步进精确等于 pageBoxW（零漂移）
    const minPad = Math.max(20, Math.round((padLeft + padRight) / 2));
    const maxContentW = Math.max(360, Math.min(s.pageWidth || 820, pageBoxW - minPad * 2));
    const sidePad = Math.max(minPad, Math.floor((pageBoxW - maxContentW) / 2));
    const colW = Math.max(200, pageBoxW - sidePad * 2);
    const gap = sidePad * 2;
    base.width = `${pageBoxW}px`;
    base.height = '100%';
    base.paddingLeft = `${sidePad}px`;
    base.paddingRight = `${sidePad}px`;
    base.columnWidth = `${colW}px`;
    base.columnCount = 'auto';
    base.columnGap = `${gap}px`;
    base.columnFill = 'auto';
  }

  const ms = Math.max(0, Math.min(2000, s.pageAnimSpeed ?? 300));
  base.transition =
    disableAnim || s.pageAnim === 'none'
      ? 'none'
      : `transform ${ms}ms cubic-bezier(0.22, 1, 0.36, 1)`;
  base.transform = `translate3d(-${pageIndex * pageBoxW}px, 0, 0)`;
  return base;
}

const articleStyle = computed(() =>
  buildPagedArticleStyle(currentPage.value, instantPageTurn.value),
);

const curtainArticleStyle = computed(() =>
  buildPagedArticleStyle(isCurtainCrossingChapter.value ? 0 : currentPage.value + 1, true),
);

const paraStyle = computed(() => {
  const s = store.settings;
  const indent = s.paragraphIndentCount ?? (s.paragraphIndent ? 2 : 0);
  const st: Record<string, string> = {
    textIndent: indent > 0 ? `${indent}em` : '0',
    textAlign: s.textFullJustify !== false ? 'justify' : 'left',
  };
  if (s.textUnderline === 'solid') st.textDecoration = 'underline solid';
  else if (s.textUnderline === 'dashed') st.textDecoration = 'underline dashed';
  return st;
});

const chapterProgressPercent = computed(() => {
  if (!chapters.value.length) return '0.0';
  const chFrac = (chapterIndex.value + (totalPages.value > 1 ? currentPage.value / totalPages.value : 0)) / chapters.value.length;
  return (Math.min(1, Math.max(0, chFrac)) * 100).toFixed(1);
});

const hasPageBookmark = computed(() =>
  bookmarks.value.some((b) => b.chapterIndex === chapterIndex.value && b.isPageBookmark),
);

const sideDrawerTitle = computed(() => {
  if (activeSheet.value === 'find') return '全文搜索';
  if (activeSheet.value === 'review') return '段评 / 章评';
  if (activeSheet.value === 'ai') return '伴读 AI';
  return '';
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

// ==================== AutoRead (1:1 AutoPager + 稀疏页内容自适应高度) ====================
function getCurrentPageContentRatio(): number {
  const vp = scrollRef.value;
  const art = articleRef.value;
  if (!vp || !art) return 1;
  const vpRect = vp.getBoundingClientRect();
  if (vpRect.height <= 0) return 1;

  if (isScrollPageMode.value) {
    const ratio = (art.scrollHeight + 24) / vpRect.height;
    return Math.max(0.2, Math.min(1, ratio));
  }

  // 分页模式下测量当前可见页中所有文字/图片的最底端坐标，避免只有 1~3 行的稀疏页空等一整页时间
  const nodes = art.querySelectorAll('.rd-title, .rd-para, .rd-rich-img, .rd-content-img');
  let maxBottomRel = 0;
  for (const node of nodes) {
    const r = node.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    // 只统计水平落在当前视口内的元素
    if (r.right <= vpRect.left + 4 || r.left >= vpRect.right - 4) continue;
    const bottomRel = r.bottom - vpRect.top;
    if (bottomRel > maxBottomRel) maxBottomRel = bottomRel;
  }
  if (maxBottomRel <= 0) return 1;
  return Math.max(0.18, Math.min(1, (maxBottomRel + 32) / vpRect.height));
}

const autoRead = useAutoRead({
  scrollEl: scrollRef,
  getSpeedSeconds: () => store.settings.autoReadSpeed || 10,
  getMode: () => (store.settings.autoReadMode === 'timed' ? 'timed' : 'scroll'),
  isScrollPageMode: () => isScrollPageMode.value,
  getPageContentRatio: () => getCurrentPageContentRatio(),
  getPauseOnWheel: () => store.settings.autoReadPauseOnWheel,
  getResumeDelayMs: () => store.settings.autoReadResumeDelayMs,
  onNextPage: async (instant) => {
    const beforeCh = chapterIndex.value;
    const beforePage = currentPage.value;
    if (instant) {
      instantPageTurn.value = true;
    }
    await turnPage(1, instant);
    await nextTick();
    if (instant) {
      requestAnimationFrame(() => {
        instantPageTurn.value = false;
      });
    }
    return chapterIndex.value !== beforeCh || currentPage.value !== beforePage;
  },
  onChapterEnd: async () => {
    if (chapterIndex.value < chapters.value.length - 1) {
      await loadChapter(chapterIndex.value + 1);
      return true;
    }
    return false;
  },
});

// Pause auto-read whenever any sheet or dialog is open; resume on close (exact Android bottomDialog behavior!)
const anyOverlayOpen = computed(
  () =>
    activeSheet.value !== null ||
    changeSourceOpen.value ||
    enginePickerOpen.value ||
    roleCastOpen.value ||
    dictDialogOpen.value ||
    editContentOpen.value ||
    sourceLoginOpen.value ||
    Boolean(lightboxSrc.value),
);

watch(anyOverlayOpen, (open) => {
  if (!autoRead.active.value) return;
  if (open) autoRead.pause();
  else autoRead.resume();
});

// 临近章末（最后 2 页）若下一章预加载缺失（例如初始预加载偶发失败），自动补触发一次预加载，确保跨章卷帘无缝衔接到下一章首页
watch([currentPage, totalPages, () => autoRead.active.value], ([page, total]) => {
  if (
    isScrollPageMode.value ||
    loadingChapter.value ||
    !book.value ||
    total <= 0 ||
    page < total - 2 ||
    chapterIndex.value >= chapters.value.length - 1
  ) {
    return;
  }
  const nextIdx = chapterIndex.value + 1;
  if (nextChapterPreload.value?.bookUrl === book.value.bookUrl && nextChapterPreload.value.index === nextIdx) {
    return;
  }
  const retryKey = `${book.value.bookUrl}#${nextIdx}`;
  if (lastTailPreloadRetryKey === retryKey || inFlightPreloadKey === retryKey) return;
  lastTailPreloadRetryKey = retryKey;
  scheduleNextChapterPreload(0);
});

// ==================== TTS ReadAloud（支持本书覆盖 > 全局 + V2 脚本 + 预取无静默降级） ====================
const effectiveTtsSelection = computed<EffectiveTtsSelection>(() => {
  const perBook = book.value?.readConfig?.ttsEngine?.trim();
  if (perBook) {
    if (perBook.startsWith('script:')) {
      const id = perBook.slice('script:'.length);
      const sc = store.ttsScriptEngines.find((x) => x.id === id);
      return {
        engine: 'script',
        scriptEngineId: id,
        voiceId: book.value?.readConfig?.ttsVoiceId || sc?.activeVoiceId || '',
        styleId: book.value?.readConfig?.ttsStyleId || sc?.activeStyleId || '',
      };
    }
    if (perBook.startsWith('http:')) {
      const id = Number(perBook.slice('http:'.length)) || undefined;
      return { engine: 'http', voiceId: '', httpTtsId: id };
    }
    if (perBook === 'edge' || perBook === 'system' || perBook === 'openai') {
      return {
        engine: perBook,
        voiceId: book.value?.readConfig?.ttsVoiceId || store.settings.ttsVoiceId,
      };
    }
  }
  if (store.settings.ttsEngine === 'script') {
    const sc = store.ttsScriptEngines.find((x) => x.id === store.settings.ttsScriptEngineId);
    return {
      engine: 'script',
      scriptEngineId: store.settings.ttsScriptEngineId,
      voiceId: sc?.activeVoiceId || store.settings.ttsVoiceId,
      styleId: store.settings.ttsStyleId || sc?.activeStyleId || '',
    };
  }
  return {
    engine: store.settings.ttsEngine,
    voiceId: store.settings.ttsVoiceId,
    httpTtsId: store.settings.ttsHttpId,
    scriptEngineId: store.settings.ttsScriptEngineId,
    styleId: store.settings.ttsStyleId,
  };
});

const activeTtsEngineLabel = computed(() => {
  const sel = effectiveTtsSelection.value;
  if (sel.engine === 'edge') {
    const v = store.builtinTtsVoices.find((x) => x.id === sel.voiceId);
    const shortName = v ? v.name.split('（')[0] : '晓晓';
    return `Edge · ${shortName}`;
  }
  if (sel.engine === 'script') {
    const sc = store.ttsScriptEngines.find((x) => x.id === sel.scriptEngineId);
    return sc ? `V2 · ${sc.name}` : 'V2 脚本引擎';
  }
  if (sel.engine === 'http') {
    const h = store.httpTts.find((x) => x.id === sel.httpTtsId);
    return h ? h.name : 'HTTP TTS';
  }
  if (sel.engine === 'openai') return `OpenAI · ${sel.voiceId || 'alloy'}`;
  if (sel.engine === 'source_audio') return '书源音频';
  return '系统 TTS';
});

async function onTtsEngineApplied(scope: 'book' | 'global', sel: EffectiveTtsSelection) {
  if (book.value) {
    const encoded =
      sel.engine === 'script'
        ? `script:${sel.scriptEngineId || ''}`
        : sel.engine === 'http'
          ? `http:${sel.httpTtsId || ''}`
          : sel.engine;
    const nextReadConfig =
      scope === 'book'
        ? {
            ...(book.value.readConfig || {}),
            ttsEngine: encoded,
            ttsVoiceId: sel.voiceId,
            ttsStyleId: sel.styleId,
          }
        : {
            ...(book.value.readConfig || {}),
            ttsEngine: undefined,
            ttsVoiceId: undefined,
            ttsStyleId: undefined,
          };
    await window.legado.saveBook({
      ...book.value,
      readConfig: nextReadConfig,
    });
    await store.reloadBooks();
  }
  store.toast(
    scope === 'book' ? `已设为本书朗读引擎：${activeTtsEngineLabel.value}` : `已设为全局朗读引擎：${activeTtsEngineLabel.value}`,
    'success',
  );
  tts.applyConfigChange();
}

let rateRestartTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => [store.settings.ttsRate, store.settings.ttsFollowSystemRate],
  () => {
    if (!tts.playing.value) return;
    if (rateRestartTimer) clearTimeout(rateRestartTimer);
    rateRestartTimer = setTimeout(() => {
      tts.applyConfigChange();
    }, 280);
  },
);

const tts = useTtsPlayer({
  getBookUrl: () => book.value?.bookUrl || '',
  getParagraphs: () => paragraphs.value.map((p) => p.text),
  getEngine: () => effectiveTtsSelection.value.engine,
  getVoiceId: () => effectiveTtsSelection.value.voiceId,
  getRate: () => (store.settings.ttsFollowSystemRate ? 1.0 : store.settings.ttsRate),
  getVolume: () => store.settings.ttsVolume,
  getHttpTtsId: () => effectiveTtsSelection.value.httpTtsId,
  getScriptEngineId: () => effectiveTtsSelection.value.scriptEngineId,
  getStyleId: () => effectiveTtsSelection.value.styleId,
  getSystemVoiceName: () => store.settings.ttsSystemVoiceName,
  getFallbackToSystem: () => Boolean(store.settings.ttsFallbackToSystem),
  getMultiRoleEnabled: () => store.settings.ttsMultiRoleEnabled,
  getAutoNextChapter: () => store.settings.ttsAutoNextChapter,
  onParagraphActive: (idx) => {
    const el = paraRefs.get(idx);
    if (!el) return;
    if (isScrollPageMode.value) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    // 分页模式下自动将 currentPage 翻转到朗读段落所在页
    const art = articleRef.value;
    const boxW = Math.max(320, viewportW.value);
    if (art) {
      const relLeft = el.getBoundingClientRect().left - art.getBoundingClientRect().left;
      const targetPage = Math.max(0, Math.min(totalPages.value - 1, Math.floor((relLeft + 8) / boxW)));
      if (targetPage !== currentPage.value) {
        currentPage.value = targetPage;
      }
      if (scrollRef.value && scrollRef.value.scrollLeft !== 0) {
        scrollRef.value.scrollLeft = 0;
      }
    }
  },
  onChapterFinished: async () => {
    if (chapterIndex.value < chapters.value.length - 1) {
      await loadChapter(chapterIndex.value + 1);
      return true;
    }
    return false;
  },
  onError: (msg) => store.toast(msg, 'error', 4200),
  onWarn: (msg) => store.toast(msg, 'info', 3600),
});

// ==================== Pagination & Navigation ====================
function locatePageForParagraph(paraIdx: number): number {
  if (isScrollPageMode.value || !articleRef.value || paraIdx <= 0) return 0;
  const el = paraRefs.get(paraIdx);
  if (!el) return 0;
  const artLeft = articleRef.value.getBoundingClientRect().left;
  const boxW = Math.max(320, viewportW.value);
  const relLeft = el.getBoundingClientRect().left - artLeft;
  return Math.max(0, Math.min(totalPages.value - 1, Math.floor((relLeft + 8) / boxW)));
}

let posSaveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSaveChapterPos(immediate = false) {
  if (posSaveTimer) {
    clearTimeout(posSaveTimer);
    posSaveTimer = null;
  }
  const persist = () => {
    if (!book.value || isVideoMode.value || loadingChapter.value) return;
    const pos = isScrollPageMode.value
      ? Math.max(0, Math.round(scrollRef.value?.scrollTop || 0))
      : firstParagraphOnCurrentPage();
    if (book.value.durChapterIndex === chapterIndex.value && book.value.durChapterPos === pos) {
      return;
    }
    const now = Date.now();
    // 同步更新 Pinia 内存状态，确保退出阅读器后立即重新打开也能精准恢复页码
    const inStore = store.books.find((b) => b.bookUrl === book.value?.bookUrl);
    if (inStore) {
      inStore.durChapterIndex = chapterIndex.value;
      inStore.durChapterPos = pos;
      inStore.durChapterTime = now;
    }
    void window.legado.saveBook({
      ...book.value,
      durChapterIndex: chapterIndex.value,
      durChapterPos: pos,
      durChapterTime: now,
    });
  };
  if (immediate) persist();
  else posSaveTimer = setTimeout(persist, 400);
}

let pendingNavTarget: { anchorParagraph?: number; landAtEnd?: boolean } | null = null;

function recalcPagination(opts?: { anchorParagraph?: number; landAtEnd?: boolean }) {
  if (opts && (opts.landAtEnd || typeof opts.anchorParagraph === 'number')) {
    pendingNavTarget = opts;
  }
  const measure = (consumeTarget: boolean) => {
    if (scrollRef.value && scrollRef.value.clientWidth > 0) {
      viewportW.value = scrollRef.value.clientWidth;
    }
    if (scrollRef.value && scrollRef.value.clientHeight > 0) {
      viewportH.value = scrollRef.value.clientHeight;
    }
    if (isScrollPageMode.value || !scrollRef.value || !articleRef.value || loadingChapter.value) {
      totalPages.value = 1;
      currentPage.value = 0;
      return;
    }
    const pageBoxW = Math.max(320, viewportW.value);
    const totalW = articleRef.value.scrollWidth;
    totalPages.value = Math.max(1, Math.ceil((totalW - 8) / pageBoxW));
    const target = pendingNavTarget;
    if (target?.landAtEnd) {
      currentPage.value = Math.max(0, totalPages.value - 1);
    } else if (typeof target?.anchorParagraph === 'number' && target.anchorParagraph > 0) {
      currentPage.value = locatePageForParagraph(target.anchorParagraph);
    } else if (currentPage.value >= totalPages.value) {
      currentPage.value = totalPages.value - 1;
    }
    if (consumeTarget) pendingNavTarget = null;
  };
  nextTick(() => {
    measure(false);
    requestAnimationFrame(() => measure(true));
  });
}

watch(
  () => [
    store.settings.pageAnim,
    store.settings.doublePageHorizontal,
    store.settings.fontSize,
    store.settings.lineHeight,
    store.settings.letterSpacing,
    store.settings.paragraphSpacing,
    store.settings.readerPaddingLeft,
    store.settings.readerPaddingRight,
    store.settings.readerPaddingTop,
    store.settings.readerPaddingBottom,
    store.settings.pageWidth,
    store.settings.chineseConverter,
    store.settings.showHeaderFooter,
    store.settings.showHeaderFooterDivider,
    store.settings.textFullJustify,
    store.settings.titleMode,
    store.titleBarAutoHide,
    viewportW.value,
    viewportH.value,
    loadingChapter.value,
    paragraphs.value.length,
  ],
  () => {
    const anchor = !loadingChapter.value && currentPage.value > 0 ? firstParagraphOnCurrentPage() : undefined;
    recalcPagination(anchor ? { anchorParagraph: anchor } : undefined);
  },
);

watch(currentPage, () => {
  if (!loadingChapter.value) scheduleSaveChapterPos(false);
});

function abortPrewarmImages() {
  for (const img of prewarmImageHandles) {
    if (!img.complete) {
      img.src = '';
    }
  }
  prewarmImageHandles = [];
}

function cancelNextChapterPreload() {
  if (preloadDeferTimer) {
    clearTimeout(preloadDeferTimer);
    preloadDeferTimer = null;
  }
  preloadToken++;
  inFlightPreloadKey = '';
  inFlightPreloadPromise = null;
  lastTailPreloadRetryKey = '';
  nextChapterPreload.value = null;
  abortPrewarmImages();
}

function prewarmNextChapterImages(paras: ParsedChapterParagraphDto[], mangaMode: boolean) {
  abortPrewarmImages();
  const limit = mangaMode ? 4 : 3;
  const urls: string[] = [];
  for (const p of paras) {
    const imgs = paragraphImages(p);
    for (const img of imgs) {
      if (img.kind === 'normal' && img.src && /^https?:\/\//i.test(img.src)) {
        urls.push(img.src);
        if (urls.length >= limit) break;
      }
    }
    if (urls.length >= limit) break;
  }
  for (const src of urls) {
    const el = new Image();
    el.referrerPolicy = 'no-referrer';
    el.decoding = 'async';
    el.src = src;
    prewarmImageHandles.push(el);
  }
}

/** 严格只预加载当前章/集的紧邻下一章/集（N + 1），绝不级联预缓到 N + 2..N + 10 */
async function preloadNextChapter(nextIdx: number) {
  if (!book.value || nextIdx !== chapterIndex.value + 1 || nextIdx >= chapters.value.length) {
    return;
  }
  const targetBookUrl = book.value.bookUrl;
  const key = `${targetBookUrl}#${nextIdx}`;
  if (
    nextChapterPreload.value?.bookUrl === targetBookUrl &&
    nextChapterPreload.value.index === nextIdx
  ) {
    return;
  }
  if (inFlightPreloadKey === key && inFlightPreloadPromise) return inFlightPreloadPromise;

  const myToken = ++preloadToken;
  inFlightPreloadKey = key;
  const run = (async () => {
    try {
      const res = await window.legado.getChapterContent(targetBookUrl, nextIdx, false, true);
      if (
        myToken !== preloadToken ||
        !book.value ||
        book.value.bookUrl !== targetBookUrl ||
        chapterIndex.value + 1 !== nextIdx
      ) {
        return;
      }
      nextChapterPreload.value = {
        bookUrl: targetBookUrl,
        index: nextIdx,
        title: chapters.value[nextIdx]?.title || '',
        paragraphs: res.paragraphs,
        cleanText: res.cleanText || '',
        audioUrl: res.audioUrl,
        videoUrl: res.videoUrl,
      };
      if (!cachedChapterIndices.value.includes(nextIdx)) {
        cachedChapterIndices.value = [...cachedChapterIndices.value, nextIdx];
      }
      // 漫画预热下话前 4 张图，小说预热下章前 3 张插图；短剧/有声书由双槽位播放器静默预缓冲下一集音视频流
      if (!res.videoUrl && !res.audioUrl && res.paragraphs.length > 0) {
        prewarmNextChapterImages(res.paragraphs, book.value.mediaType === 2);
      }
    } catch {
      // 预加载失败静默忽略，切换到该章时仍会正常拉取
    } finally {
      if (inFlightPreloadKey === key) {
        inFlightPreloadKey = '';
        inFlightPreloadPromise = null;
      }
    }
  })();
  inFlightPreloadPromise = run;
  return run;
}

function scheduleNextChapterPreload(delayMs = 0) {
  if (preloadDeferTimer) {
    clearTimeout(preloadDeferTimer);
    preloadDeferTimer = null;
  }
  const nextIdx = chapterIndex.value + 1;
  if (!book.value || nextIdx >= chapters.value.length) return;
  if (delayMs <= 0) {
    void preloadNextChapter(nextIdx);
    return;
  }
  const scheduledForIdx = chapterIndex.value;
  const scheduledForBook = book.value.bookUrl;
  preloadDeferTimer = setTimeout(() => {
    preloadDeferTimer = null;
    if (book.value?.bookUrl === scheduledForBook && chapterIndex.value === scheduledForIdx) {
      void preloadNextChapter(scheduledForIdx + 1);
    }
  }, delayMs);
}

/** 短剧/听书当前集就绪（canplay/playing）后，立即触发下一集（仅 N+1）URL 解析与副槽位预缓冲 */
function onMediaReadyToPreload() {
  if (preloadDeferTimer) {
    clearTimeout(preloadDeferTimer);
    preloadDeferTimer = null;
  }
  scheduleNextChapterPreload(0);
}

/** 消费已预加载的下一章/集（小说/漫画/听书/短剧统一 0ms 瞬切，并推进窗口至新的 N+1） */
function promotePreloadedNextChapter(): boolean {
  const nextIdx = chapterIndex.value + 1;
  const pre = nextChapterPreload.value;
  if (!book.value || !pre || pre.bookUrl !== book.value.bookUrl || pre.index !== nextIdx) {
    return false;
  }
  if (preloadDeferTimer) {
    clearTimeout(preloadDeferTimer);
    preloadDeferTimer = null;
  }
  preloadToken++;
  inFlightPreloadKey = '';
  // 保留已发出的图片预热让浏览器复用缓存，仅清空数组引用
  prewarmImageHandles = [];

  chapterIndex.value = nextIdx;
  currentPage.value = 0;
  loadingChapter.value = false;
  loadError.value = '';
  paragraphs.value = pre.paragraphs;
  chapterAudioUrl.value = pre.audioUrl;
  chapterVideoUrl.value = pre.videoUrl;
  audioAutoRefreshedUrl = '';
  nextChapterPreload.value = null;

  if (scrollRef.value) {
    scrollRef.value.scrollTop = 0;
  }
  recalcPagination();

  const curBook = book.value;
  const ch = chapters.value[nextIdx];
  // 仅推进 1 步预加载新的 N+1；短剧/听书优先由播放器就绪事件触发，附带 2.2s 兜底
  if (pre.videoUrl || curBook.mediaType === 3 || pre.audioUrl || curBook.mediaType === 1) {
    scheduleNextChapterPreload(2200);
  } else if (curBook.mediaType === 2) {
    scheduleNextChapterPreload(350);
  } else {
    scheduleNextChapterPreload(0);
  }

  void window.legado.getIllustrations(curBook.bookUrl, nextIdx).then((list) => {
    if (book.value?.bookUrl === curBook.bookUrl && chapterIndex.value === nextIdx) {
      illustrations.value = list;
    }
  });
  void window.legado
    .saveBook({
      ...curBook,
      durChapterIndex: nextIdx,
      durChapterPos: 0,
      durChapterTitle: ch?.title || '',
      durChapterTime: Date.now(),
      totalChapterNum: chapters.value.length,
    })
    .then(() => store.reloadBooks());
  if (pre.cleanText) {
    void window.legado.addReadTime(curBook.name, curBook.author, 0, pre.cleanText.length, 1);
  }
  return true;
}

async function turnPage(delta: number, instant = false) {
  if (!instant && autoRead.active.value) {
    autoRead.resetProgress();
  }
  if (isScrollPageMode.value) {
    if (delta > 0) await goNextChapter();
    else await goPrevChapter();
    return;
  }
  const next = currentPage.value + delta;
  if (next >= 0 && next < totalPages.value) {
    currentPage.value = next;
    // 与翻页状态变更在同一同步 tick 内归零卷帘进度，避免 nextTick 刷出 1 帧的 N+2 页闪屏
    if (instant) autoRead.coverProgress.value = 0;
  } else if (next >= totalPages.value && chapterIndex.value < chapters.value.length - 1) {
    // 对齐 Android ReadBook：无论自动翻页还是手动翻页，已预载下一章直接无缝瞬切
    if (promotePreloadedNextChapter()) {
      if (instant) autoRead.coverProgress.value = 0;
      return;
    }
    if (instant) autoRead.coverProgress.value = 0;
    await loadChapter(chapterIndex.value + 1);
    currentPage.value = 0;
  } else if (next < 0 && chapterIndex.value > 0) {
    await loadChapter(chapterIndex.value - 1, false, { landAtEnd: true });
  }
}

let wheelCooldown = 0;
function onViewportWheel(ev: WheelEvent) {
  // Ctrl + 鼠标滚轮快捷缩放正文字号（对齐桌面端阅读习惯）
  if (ev.ctrlKey || ev.metaKey) {
    ev.preventDefault();
    const delta = ev.deltaY < 0 ? 1 : -1;
    const nextSize = Math.max(10, Math.min(50, store.settings.fontSize + delta));
    if (nextSize !== store.settings.fontSize) {
      void store.saveSettings({ fontSize: nextSize });
    }
    return;
  }
  autoRead.notifyUserScroll();
  if (!isScrollPageMode.value && store.settings.mouseWheelPage) {
    ev.preventDefault();
    const now = Date.now();
    if (now - wheelCooldown < 220) return;
    wheelCooldown = now;
    if (ev.deltaY > 0) void turnPage(1);
    else if (ev.deltaY < 0) void turnPage(-1);
  }
}

function onCanvasClick(ev: MouseEvent) {
  selectionMenu.visible = false;
  if (window.getSelection()?.toString().trim()) return;
  if (activeSheet.value) {
    activeSheet.value = null;
    return;
  }
  // 1:1 对齐 ReadView.setRect9x()：左 33% 上一页 / 中 33% 菜单(自动阅读中弹 AutoReadSheet) / 右 33% 下一页
  const ratio = ev.clientX / window.innerWidth;
  if (!isScrollPageMode.value) {
    if (ratio < 0.33) {
      void turnPage(-1);
      return;
    }
    if (ratio > 0.67) {
      void turnPage(1);
      return;
    }
  }
  if (autoRead.active.value) {
    activeSheet.value = 'auto';
  } else {
    activeSheet.value = 'menu';
  }
}

// ==================== Loading & Chapter Ops ====================
async function initReader() {
  if (!book.value) return;
  chapterIndex.value = book.value.durChapterIndex || 0;
  let list = await window.legado.getChapters(book.value.bookUrl);
  if (list.length === 0 && book.value.origin !== 'loc_book') {
    try {
      list = await window.legado.refreshChapters(book.value.bookUrl);
      await store.reloadBooks();
    } catch (e) {
      loadError.value = `加载目录失败：${(e as Error).message}`;
    }
  }
  chapters.value = list;
  cachedChapterIndices.value = await window.legado.getCachedChapterIndices(book.value.bookUrl);
  bookmarks.value = await window.legado.getBookmarks(book.value.bookUrl);
  pendingReviews.value = await window.legado.getPendingReviews(book.value.bookUrl);
  bookBindings.value = await window.legado.getTtsVoiceBindings(book.value.bookUrl);
  if (chapters.value.length > 0) {
    const savedPos = book.value.durChapterPos || 0;
    await loadChapter(Math.min(chapterIndex.value, chapters.value.length - 1), false, {
      restorePos: savedPos > 0 ? savedPos : undefined,
    });
  }
}

async function loadChapter(
  idx: number,
  force = false,
  navOpts?: { restorePos?: number; landAtEnd?: boolean },
) {
  if (!book.value || idx < 0 || idx >= chapters.value.length) return;
  if (!force && !navOpts?.restorePos && !navOpts?.landAtEnd && idx === chapterIndex.value + 1) {
    if (promotePreloadedNextChapter()) return;
    // 若下一章预加载已在进行中，复用同一请求避免并发重复拉取
    const inflightKey = `${book.value.bookUrl}#${idx}`;
    if (inFlightPreloadKey === inflightKey && inFlightPreloadPromise) {
      loadingChapter.value = true;
      await inFlightPreloadPromise;
      if (promotePreloadedNextChapter()) return;
    }
  }
  cancelNextChapterPreload();
  chapterIndex.value = idx;
  currentPage.value = 0;
  loadingChapter.value = true;
  loadError.value = '';
  try {
    const res = await window.legado.getChapterContent(book.value.bookUrl, idx, force);
    paragraphs.value = res.paragraphs;
    chapterAudioUrl.value = res.audioUrl;
    chapterVideoUrl.value = res.videoUrl;
    audioAutoRefreshedUrl = '';
    if (res.updatedBook) {
      await store.reloadBooks();
    }
    illustrations.value = await window.legado.getIllustrations(book.value.bookUrl, idx);
    if (scrollRef.value) {
      scrollRef.value.scrollTop = isScrollPageMode.value && navOpts?.restorePos ? navOpts.restorePos : 0;
    }
    nextChapterPreload.value = null;
    // Set loadingChapter = false BEFORE measuring pagination so paragraphs are mounted in DOM!
    loadingChapter.value = false;
    const restorePara =
      !isScrollPageMode.value &&
      typeof navOpts?.restorePos === 'number' &&
      navOpts.restorePos > 0 &&
      navOpts.restorePos < res.paragraphs.length
        ? navOpts.restorePos
        : undefined;
    recalcPagination({
      anchorParagraph: restorePara,
      landAtEnd: navOpts?.landAtEnd,
    });
    // 全媒体严格仅预加载下一章/集（N + 1）：
    // - 短剧/听书优先等当前集 canplay 触发 @ready-to-preload（带 3.5s 兜底），不抢当前集起播带宽
    // - 漫画延迟 350ms 预热下话前 4 张图，优先让本话首屏图片先出图
    // - 小说立即预加载下一章正文与前 3 张插图
    const curMediaType = (res.updatedBook || book.value).mediaType;
    if (res.videoUrl || curMediaType === 3 || res.audioUrl || curMediaType === 1) {
      scheduleNextChapterPreload(2200);
    } else if (curMediaType === 2) {
      scheduleNextChapterPreload(350);
    } else {
      scheduleNextChapterPreload(0);
    }
    cachedChapterIndices.value = await window.legado.getCachedChapterIndices(book.value.bookUrl);

    const ch = chapters.value[idx];
    const latestBook = res.updatedBook || book.value;
    await window.legado.saveBook({
      ...latestBook,
      durChapterIndex: idx,
      durChapterPos: navOpts?.restorePos ?? 0,
      durChapterTitle: ch?.title || '',
      durChapterTime: Date.now(),
      totalChapterNum: chapters.value.length,
    });
    await window.legado.addReadTime(latestBook.name, latestBook.author, 0, res.cleanText.length, 1);
    await store.reloadBooks();
    if (store.settings.autoSyncProgress && store.settings.webdavUrl) {
      window.legado.syncBookProgressToWebDav(latestBook.bookUrl).catch(() => undefined);
    }
  } catch (e) {
    const rawMsg = (e as Error).message || '未知错误';
    const cleanMsg = rawMsg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
    loadError.value = `章节加载失败：${cleanMsg}`;
    loadingChapter.value = false;
    // 1:1 MoreConfigDialog 自动换源：正文加载失败时自动尝试搜索可用备源
    if (store.settings.autoChangeSource && book.value && book.value.origin !== 'loc_book') {
      void tryAutoChangeSource();
    }
  } finally {
    loadingChapter.value = false;
  }
}

let autoChangeAttemptedFor = '';
async function tryAutoChangeSource() {
  if (!book.value) return;
  const key = `${book.value.bookUrl}#${chapterIndex.value}`;
  if (autoChangeAttemptedFor === key) return;
  autoChangeAttemptedFor = key;
  try {
    const list = await window.legado.searchBooks(book.value.name);
    const flat: SearchResultBook[] = [];
    for (const item of list) {
      if (item.origins?.length) flat.push(...item.origins);
      else flat.push(item);
    }
    const alt = flat.find((x) => x.origin !== book.value?.origin);
    if (alt) {
      store.toast(`当前书源加载失败，正在自动换源至「${alt.originName}」...`);
      await applyNewSource(alt);
    }
  } catch {
    // ignore auto change error
  }
}

async function saveVideoProgress(seconds: number) {
  if (!book.value) return;
  await window.legado.saveBook({
    ...book.value,
    durChapterIndex: chapterIndex.value,
    durChapterPos: seconds,
    durChapterTime: Date.now(),
  });
}

function onSourceAudioEnded() {
  if (chapterIndex.value < chapters.value.length - 1) {
    void goNextChapter();
  }
}

function onSourceAudioError() {
  if (chapterAudioUrl.value && audioAutoRefreshedUrl !== chapterAudioUrl.value) {
    audioAutoRefreshedUrl = chapterAudioUrl.value;
    store.toast('音频链接可能已过期，正在自动刷新...');
    void loadChapter(chapterIndex.value, true);
  }
}

async function goPrevChapter() {
  if (chapterIndex.value > 0) await loadChapter(chapterIndex.value - 1);
}

async function goNextChapter() {
  if (chapterIndex.value >= chapters.value.length - 1) return;
  if (promotePreloadedNextChapter()) return;
  await loadChapter(chapterIndex.value + 1);
}

// ==================== Menu & Sheet Handlers ====================
function openCurrentBookInfo() {
  if (!book.value) return;
  activeSheet.value = null;
  store.openBookInfo(book.value);
}

function openTocSheet(initial: 'toc' | 'bookmark') {
  tocInitialTab.value = initial;
  activeSheet.value = 'toc';
}

function onToggleAutoRead() {
  if (autoRead.active.value) {
    autoRead.stop();
    activeSheet.value = null;
  } else {
    if (tts.playing.value) tts.stop();
    selectionMenu.visible = false;
    window.getSelection()?.removeAllRanges();
    autoRead.start();
    activeSheet.value = null;
    store.toast(`已开始自动翻页（${store.settings.autoReadSpeed || 10}s/页，点击屏幕中央调速）`);
  }
}

function stopAutoRead() {
  autoRead.stop();
  activeSheet.value = null;
}

function firstParagraphOnCurrentPage(): number {
  if (isScrollPageMode.value || !articleRef.value) return 0;
  const artLeft = articleRef.value.getBoundingClientRect().left;
  const boxW = Math.max(320, viewportW.value);
  const pageStart = currentPage.value * boxW - 12;
  for (let i = 0; i < paragraphs.value.length; i++) {
    const el = paraRefs.get(i);
    if (!el) continue;
    const relLeft = el.getBoundingClientRect().left - artLeft;
    if (relLeft >= pageStart) return i;
  }
  return 0;
}

function onOpenReadAloud() {
  if (autoRead.active.value) autoRead.stop();
  activeSheet.value = 'aloud';
  if (!tts.playing.value) {
    void tts.start(firstParagraphOnCurrentPage());
  }
}

function onToggleTtsPlay() {
  if (!tts.playing.value) void tts.start(firstParagraphOnCurrentPage());
  else tts.togglePause();
}

function stopTts() {
  tts.stop();
  activeSheet.value = null;
}

function cycleTimerPreset() {
  const presets = [0, 15, 30, 60, 90];
  const cur = store.settings.ttsTimerMinutes || 0;
  const next = presets[(presets.indexOf(cur) + 1) % presets.length];
  void store.saveSettings({ ttsTimerMinutes: next });
  tts.setSleepTimer(next);
  store.toast(next === 0 ? '已关闭定时停止' : `已设定时 ${next} 分钟`);
}

function cycleTtsRate() {
  const rates = [0.8, 1.0, 1.2, 1.5, 2.0];
  const cur = store.settings.ttsRate || 1.0;
  const idx = rates.findIndex((r) => r > cur + 0.05);
  const next = idx >= 0 ? rates[idx] : rates[0];
  void store.saveSettings({ ttsFollowSystemRate: false, ttsRate: next });
}

function toggleNightReader() {
  if (isDarkReader.value) {
    void store.saveSettings({
      themeMode: 'light',
      readerThemeId: 'warm-paper',
      readerCustomBgColor: '',
      readerCustomTextColor: '',
    });
  } else {
    void store.saveSettings({
      themeMode: 'dark',
      readerThemeId: 'night-slate',
      readerCustomBgColor: '',
      readerCustomTextColor: '',
    });
  }
}

function openReplaceRules() {
  activeSheet.value = null;
  store.pushSubPage('replace');
}

function openTtsSettings() {
  activeSheet.value = null;
  store.pushSubPage('tts');
}

async function cacheNextChapters() {
  if (!book.value) return;
  const end = Math.min(chapters.value.length - 1, chapterIndex.value + 50);
  store.toast(`正在后台缓存第 ${chapterIndex.value + 1} ~ ${end + 1} 章...`);
  const res = await window.legado.cacheChaptersBatch(book.value.bookUrl, chapterIndex.value, end);
  cachedChapterIndices.value = await window.legado.getCachedChapterIndices(book.value.bookUrl);
  if (store.settings.autoDownloadReviews) {
    void window.legado.cacheChapterReviews(book.value.bookUrl, chapterIndex.value, Math.min(end, chapterIndex.value + 10));
  }
  store.toast(`缓存完成：成功 ${res.done} 章，失败 ${res.failed} 章`, 'success');
}

async function cacheCurrentTts() {
  if (!book.value) return;
  const end = Math.min(chapters.value.length - 1, chapterIndex.value + 4);
  store.toast(`正在缓存第 ${chapterIndex.value + 1} ~ ${end + 1} 章朗读音频...`);
  const res = await window.legado.cacheChapterTtsAudio(book.value.bookUrl, chapterIndex.value, end);
  store.toast(`TTS 缓存完成：${res.chaptersDone} 章 / ${res.segmentsCached} 段`, 'success');
}

async function handleSourceAction(action: 'login' | 'edit' | 'disable') {
  if (!currentBookSource.value) {
    store.toast('未找到当前书源', 'error');
    return;
  }
  activeSheet.value = null;
  if (action === 'login') {
    sourceLoginOpen.value = true;
  } else if (action === 'edit') {
    store.pushSubPage('sources');
  } else if (action === 'disable') {
    await window.legado.saveBookSources([{ ...currentBookSource.value, enabled: false }]);
    await store.reloadSources();
    store.toast(`已禁用书源：${currentBookSource.value.bookSourceName}`);
  }
}

async function handleMoreAction(action: string) {
  if (!book.value) return;
  if (action === 'add_bookmark') {
    await addQuickBookmark();
  } else if (action === 'edit_content') {
    editContentText.value = paragraphs.value.map((p) => p.text).join('\n');
    editContentOpen.value = true;
    activeSheet.value = null;
  } else if (action === 'page_anim') {
    activeSheet.value = 'style';
  } else if (action === 'pull_cloud') {
    await pullProgressCloud();
  } else if (action === 'push_cloud') {
    await syncProgressCloud();
  } else if (action === 'toggle_replace') {
    const next = book.value.readConfig?.useReplaceRule === false;
    await window.legado.saveBook({
      ...book.value,
      readConfig: { ...(book.value.readConfig || {}), useReplaceRule: next },
    });
    await store.reloadBooks();
    await loadChapter(chapterIndex.value, true);
    store.toast(next ? '已开启替换净化' : '已关闭替换净化');
  } else if (action === 'highlights') {
    activeSheet.value = null;
    store.pushSubPage('highlights');
  } else if (action === 'ai_purify') {
    activeSheet.value = null;
    await runAiPurify();
  } else if (action === 'floating_ai') {
    await openFloatingAi('');
  } else if (action === 'insert_illustration') {
    activeSheet.value = null;
    await insertIllustration();
  } else if (action === 'toggle_reverse_toc') {
    const next = !book.value.readConfig?.reverseToc;
    await window.legado.saveBook({
      ...book.value,
      readConfig: { ...(book.value.readConfig || {}), reverseToc: next },
    });
    chapters.value = [...chapters.value].reverse();
    await store.reloadBooks();
    store.toast(next ? '目录已反转' : '目录已恢复正序');
  } else if (action === 'update_toc') {
    chapters.value = await window.legado.refreshChapters(book.value.bookUrl);
    store.toast(`目录已更新，共 ${chapters.value.length} 章`, 'success');
  } else if (action === 'export_txt') {
    const dest = await window.legado.pickSaveFile({
      title: '导出 TXT',
      defaultName: `${book.value.name}.txt`,
      filters: [{ name: 'TXT', extensions: ['txt'] }],
    });
    if (dest) {
      const r = await window.legado.exportBookFile(book.value.bookUrl, dest, 'txt');
      store.toast(`导出完成：${r.exported}/${r.planned} 章`, 'success');
    }
  } else if (action === 'logs') {
    activeSheet.value = null;
    store.pushSubPage('logs');
  }
}

function applyEditedContent() {
  const lines = editContentText.value.split(/\r?\n/).filter((l) => l.trim().length > 0);
  paragraphs.value = lines.map((text, index) => ({ index, text: text.trim(), images: [], bubbles: [] }));
  editContentOpen.value = false;
  recalcPagination();
  store.toast('已更新本章显示内容', 'success');
}

// ==================== Bookmarks & Page Bookmark ====================
async function togglePageBookmark() {
  if (!book.value) return;
  const existing = bookmarks.value.find((b) => b.chapterIndex === chapterIndex.value && b.isPageBookmark);
  if (existing) {
    bookmarks.value = await window.legado.deleteBookmark(existing.time);
    store.toast('已取消整页书签');
  } else {
    bookmarks.value = await window.legado.saveBookmark({
      time: Date.now(),
      bookName: book.value.name,
      bookAuthor: book.value.author,
      bookUrl: book.value.bookUrl,
      chapterIndex: chapterIndex.value,
      chapterPos: currentPage.value,
      chapterName: currentChapter.value?.title || '',
      bookText: paragraphs.value[0]?.text.slice(0, 80) || '',
      content: '',
      style: 1,
      color: store.settings.pageBookmarkColor || '#0A84FF',
      isPageBookmark: true,
    });
    store.toast('已添加整页书签', 'success');
  }
}

async function addQuickBookmark() {
  if (!book.value) return;
  bookmarks.value = await window.legado.saveBookmark({
    time: Date.now(),
    bookName: book.value.name,
    bookAuthor: book.value.author,
    bookUrl: book.value.bookUrl,
    chapterIndex: chapterIndex.value,
    chapterPos: currentPage.value,
    chapterName: currentChapter.value?.title || '',
    bookText: paragraphs.value[0]?.text.slice(0, 100) || '',
    content: '',
    style: 1,
    color: '#0A84FF',
    isPageBookmark: true,
  });
  store.toast('书签已保存', 'success');
}

async function deleteBookmarkItem(time: number) {
  bookmarks.value = await window.legado.deleteBookmark(time);
  store.toast('已删除书签');
}

// ==================== Highlight & Search ====================
function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderHighlightedText(text: string): string {
  const converted = convertChinese(text);
  let html = escapeHtml(converted);

  // 1. Render saved chapter text bookmarks (1:1 Android docs/5.png 划线标注)
  const textBookmarks = bookmarks.value.filter(
    (b) => !b.isPageBookmark && b.chapterIndex === chapterIndex.value && b.bookText?.trim(),
  );
  for (const bm of textBookmarks) {
    const snippet = escapeHtml(convertChinese(bm.bookText.trim()));
    if (!snippet || !html.includes(snippet)) continue;
    const color = bm.color || '#0A84FF';
    const noteAttr = bm.content ? ` title="笔记：${escapeHtml(bm.content)}"` : ' title="已标注书签"';
    html = html.replace(
      snippet,
      `<mark class="rd-bm-mark" style="background:color-mix(in srgb, ${color} 18%, transparent);border-bottom:2px solid ${color};border-radius:3px;padding:0 2px"${noteAttr}>${snippet}</mark>`,
    );
  }

  // 2. Render user highlight rules (阅读NG / Max 高亮规则)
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

async function runBookSearch() {
  if (!book.value || !findQuery.value.trim()) return;
  findSearched.value = true;
  findMatches.value = await window.legado.searchInBook(book.value.bookUrl, findQuery.value, {
    isRegex: findRegex.value,
  });
}

async function jumpToSearchMatch(m: { chapterIndex: number; paragraphIndex: number }) {
  if (m.chapterIndex !== chapterIndex.value) await loadChapter(m.chapterIndex);
  highlightedParaIndex.value = m.paragraphIndex;
  activeSheet.value = null;
  nextTick(() => {
    paraRefs.get(m.paragraphIndex)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  setTimeout(() => {
    if (highlightedParaIndex.value === m.paragraphIndex) highlightedParaIndex.value = -1;
  }, 3000);
}

// ==================== Reviews & Rich Images (段评 / 神评 / 本章说 / 小说内图片) ====================
function paragraphImages(p: ParsedChapterParagraphDto): RichContentImage[] {
  if (p.richImages && p.richImages.length > 0) return p.richImages;
  return (p.images || []).map((src) => ({ src, kind: 'normal' as const }));
}

function onNormalImageClick(ev: MouseEvent, img: RichContentImage) {
  // 漫画模式下单击让事件冒泡触发阅读菜单，双击才进入灯箱放大；小说正文插图单击直接放大预览
  if (isMangaMode.value) return;
  ev.stopPropagation();
  void onContentImageClick(img);
}

async function onContentImageClick(img: RichContentImage) {
  if (img.kind !== 'normal' && img.clickJs && book.value && book.value.origin !== 'loc_book') {
    try {
      const res = await window.legado.runSourceContentAction(book.value.origin, img.clickJs, {
        bookUrl: book.value.bookUrl,
        chapterIndex: chapterIndex.value,
      });
      if (!res.ok && res.error) {
        store.toast(`打开失败: ${res.error}`, 'error');
      }
      return;
    } catch (e) {
      store.toast(`打开失败: ${(e as Error).message}`, 'error');
      return;
    }
  }
  if (img.kind !== 'normal' && img.clickUrl) {
    void window.legado.openSourceLoginBrowser(img.clickUrl, img.alt || '本章说');
    return;
  }
  openLightbox(img.src);
}

const chapterHasRemoteBubbles = computed(() => paragraphs.value.some((p) => p.bubbles.length > 0));

function shouldShowBubble(p: ParsedChapterParagraphDto): boolean {
  // Source-injected 段评 bubbles (e.g. 光遇聚合/番茄/七猫) are part of chapter content — always show them 1:1 like Android!
  if (p.bubbles.length > 0) return true;
  const localCount = pendingReviews.value.filter(
    (r) => r.chapterIndex === chapterIndex.value && r.paragraphIndex === p.index,
  ).length;
  if (localCount > 0) return true;
  // 0-comment add-review buttons follow user's showReviewBubbles toggle when source didn't inject remote bubbles
  return Boolean(store.settings.showReviewBubbles) && !chapterHasRemoteBubbles.value;
}

function getBubbleCount(p: ParsedChapterParagraphDto): number {
  const remote = p.bubbles.reduce((acc, b) => acc + (b.count || 0), 0);
  const local = pendingReviews.value.filter(
    (r) => r.chapterIndex === chapterIndex.value && r.paragraphIndex === p.index,
  ).length;
  return remote + local;
}

function getBubbleLabel(p: ParsedChapterParagraphDto): string {
  const firstLabel = p.bubbles.find((b) => b.label)?.label;
  if (firstLabel) return firstLabel;
  const cnt = getBubbleCount(p);
  return cnt > 99 ? '99+' : String(cnt);
}

async function onParagraphBubbleClick(p: ParsedChapterParagraphDto) {
  const bubble = p.bubbles[0];
  if (bubble?.clickJs && book.value && book.value.origin !== 'loc_book') {
    try {
      const res = await window.legado.runSourceContentAction(book.value.origin, bubble.clickJs, {
        bookUrl: book.value.bookUrl,
        chapterIndex: chapterIndex.value,
      });
      if (res.ok) return;
      store.toast(`段评脚本执行失败，已切换本地视图: ${res.error || ''}`, 'error');
    } catch (e) {
      store.toast(`段评打开失败: ${(e as Error).message}`, 'error');
    }
  }
  await openReviewForParagraph(p);
}

async function openReviewForParagraph(p: ParsedChapterParagraphDto) {
  if (!book.value) return;
  reviewTab.value = 'para';
  activeReviewPara.value = p;
  activeSheet.value = 'review';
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

// ==================== Floating AI & Purify ====================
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
  activeSheet.value = 'ai';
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
  sess.messages.push({ id: `u_${Date.now()}`, role: 'user', content: text, createdAt: Date.now() });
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
    const sysPrompt = `${store.settings.aiSystemPrompt}\n当前阅读书籍：《${book.value?.name || ''}》· 章节：${currentChapter.value?.title || ''}`;
    const res = await window.legado.streamAiChat({
      sessionId: sess.id,
      messages: [
        { role: 'system', content: sysPrompt },
        ...sess.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
      ],
    });
    aMsg.content = res.content;
    aMsg.reasoning = res.reasoning;
    aMsg.usage = res.usage;
    sess.updatedAt = Date.now();
    store.aiSessions = await window.legado.saveAiSession(sess);
  } catch (e) {
    aMsg.content = `请求失败：${(e as Error).message}`;
    store.toast(`AI 请求失败: ${(e as Error).message}`, 'error');
  } finally {
    floatingAiStreaming.value = false;
  }
}

async function runAiPurify() {
  if (!book.value || !paragraphs.value.length) return;
  store.toast('正在使用 AI 净化本章正文...');
  try {
    const res = await window.legado.purifyChapterWithAi(
      book.value.name,
      paragraphs.value.map((p) => p.text),
      store.settings.aiPurify,
    );
    paragraphs.value = res.cleanedParagraphs.map((t, i) => ({
      index: i,
      text: t,
      images: paragraphs.value[i]?.images || [],
      bubbles: paragraphs.value[i]?.bubbles || [],
    }));
    if (res.suggestedRules.length) {
      store.replaceRules = await window.legado.saveReplaceRules(res.suggestedRules);
    }
    store.toast(res.summary || 'AI 章节净化完成', 'success');
  } catch (e) {
    store.toast(`AI 净化失败: ${(e as Error).message}`, 'error');
  }
}

// ==================== Role Cast, Change Source, Illustrations, Selection ====================
function openRoleCastDialog() {
  roleCastOpen.value = true;
}

async function analyzeChapterRoles() {
  analyzingRoles.value = true;
  try {
    const segs = await window.legado.analyzeStoryboard(paragraphs.value.map((p) => p.text));
    detectedSpeakers.value = Array.from(new Set(segs.map((s) => s.speakerName).filter(Boolean)));
    store.toast(`识别到 ${detectedSpeakers.value.length} 个角色`, 'success');
  } finally {
    analyzingRoles.value = false;
  }
}

async function saveRoleVoice(payload: RoleVoiceSavePayload) {
  if (!book.value) return;
  const existing = bookBindings.value.find(
    (b) => b.targetType === payload.targetType && b.targetKey === payload.targetKey,
  );
  bookBindings.value = await window.legado.saveTtsVoiceBinding({
    id: existing?.id || `vb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    bookUrl: book.value.bookUrl,
    targetType: payload.targetType,
    targetKey: payload.targetKey,
    engine: payload.engine,
    scriptEngineId: payload.scriptEngineId,
    httpTtsId: payload.httpTtsId,
    styleId: payload.styleId,
    voiceId: payload.voiceId,
  });
  store.toast('已更新角色配音', 'success');
  tts.applyConfigChange();
}

async function deleteRoleVoice(bindingId: string) {
  bookBindings.value = await window.legado.deleteTtsVoiceBinding(bindingId);
  store.toast('已清除角色专属绑定，将跟随默认音色', 'info');
  tts.applyConfigChange();
}

async function openChangeSource() {
  if (!book.value) return;
  activeSheet.value = null;
  changeSourceOpen.value = true;
  searchingSources.value = true;
  try {
    const list = await window.legado.searchBooks(book.value.name);
    const flat: SearchResultBook[] = [];
    for (const item of list) {
      if (item.origins?.length) flat.push(...item.origins);
      else flat.push(item);
    }
    sourceCandidates.value = flat.filter((x) => x.origin !== book.value?.origin);
  } catch (e) {
    store.toast(`换源搜索失败: ${(e as Error).message}`, 'error');
  } finally {
    searchingSources.value = false;
  }
}

async function applyNewSource(cand: SearchResultBook) {
  if (!book.value) return;
  const oldUrl = book.value.bookUrl;
  const updated = {
    ...book.value,
    bookUrl: cand.bookUrl,
    tocUrl: cand.tocUrl || cand.bookUrl,
    origin: cand.origin,
    originName: cand.originName,
    latestChapterTitle: cand.latestChapterTitle || book.value.latestChapterTitle,
  };
  await window.legado.saveBook(updated);
  if (oldUrl !== cand.bookUrl) await window.legado.deleteBook(oldUrl);
  await store.reloadBooks();
  store.activeBookUrl = cand.bookUrl;
  changeSourceOpen.value = false;
  await initReader();
  store.toast(`已换源至「${cand.originName}」`, 'success');
}

function illustrationsAt(paraIdx: number) {
  return illustrations.value.filter((i) => i.paragraphIndex === paraIdx);
}

async function insertIllustration() {
  if (!book.value) return;
  const files = await window.legado.pickFiles({
    title: '选择要插入本章的配图',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    multi: true,
  });
  if (!files.length) return;
  const images = files.map((f) => `file:///${f.replace(/\\/g, '/')}`);
  const layoutType =
    images.length === 1 ? 'single' : images.length === 2 ? 'double' : images.length === 3 ? 'triple' : 'quad_grid';
  illustrations.value = await window.legado.saveIllustration({
    id: `ill_${Date.now()}`,
    bookUrl: book.value.bookUrl,
    chapterIndex: chapterIndex.value,
    paragraphIndex: Math.min(2, Math.max(0, paragraphs.value.length - 1)),
    anchorType: 'between_paragraphs',
    layoutType,
    images,
    note: '本地配图',
    createdAt: Date.now(),
  });
  store.toast(`已插入 ${images.length} 张配图`, 'success');
}

async function removeIllustration(id: string) {
  illustrations.value = await window.legado.deleteIllustration(id);
}

function openLightbox(src: string) {
  lightboxSrc.value = src;
  lightboxZoom.value = 1;
  const idx = lightboxList.value.indexOf(src);
  lightboxIndex.value = idx >= 0 ? idx : 0;
}

function closeLightbox() {
  lightboxSrc.value = '';
  lightboxZoom.value = 1;
}

function stepLightbox(delta: number) {
  if (lightboxList.value.length <= 1) return;
  const next = (lightboxIndex.value + delta + lightboxList.value.length) % lightboxList.value.length;
  lightboxIndex.value = next;
  lightboxSrc.value = lightboxList.value[next];
  lightboxZoom.value = 1;
}

function onLightboxWheel(ev: WheelEvent) {
  const delta = ev.deltaY < 0 ? 0.2 : -0.2;
  lightboxZoom.value = Math.max(0.5, Math.min(4, +(lightboxZoom.value + delta).toFixed(2)));
}

function onTextSelection(ev: MouseEvent) {
  const sel = window.getSelection()?.toString().trim() || '';
  if (!sel || sel.length < 2) {
    selectionMenu.visible = false;
    return;
  }
  selectionMenu.text = sel;
  selectionMenu.x = Math.min(window.innerWidth - 360, Math.max(20, ev.clientX - 140));
  selectionMenu.y = Math.max(60, ev.clientY - 52);
  selectionMenu.visible = true;
}

async function copySelection() {
  await navigator.clipboard.writeText(selectionMenu.text);
  selectionMenu.visible = false;
  store.toast('已复制选中正文');
}

function openDictForSelection() {
  dictWord.value = selectionMenu.text.slice(0, 40);
  selectionMenu.visible = false;
  dictDialogOpen.value = true;
}

function openDictEngine(tpl: string) {
  const url = tpl.replace('{{word}}', encodeURIComponent(dictWord.value));
  void window.legado.openExternal(url);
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
    chapterPos: currentPage.value,
    chapterName: currentChapter.value?.title || '',
    bookText: selectionMenu.text,
    content: '',
    style: 1,
    color: '#0A84FF',
    isPageBookmark: false,
  });
  selectionMenu.visible = false;
  store.toast('已添加划词书签', 'success');
}

function commentSelection() {
  newCommentText.value = `「${selectionMenu.text.slice(0, 60)}」`;
  selectionMenu.visible = false;
  activeSheet.value = 'review';
}

function askAiSelection() {
  const q = `请帮我解析《${book.value?.name || ''}》中的这段内容：\n「${selectionMenu.text}」`;
  selectionMenu.visible = false;
  void openFloatingAi(q);
}

async function sendToCreationCard() {
  await window.legado.saveCreationCard({
    id: `card_${Date.now()}`,
    zone: 'selectedText',
    title: `${book.value?.name || '书摘'} · ${currentChapter.value?.title || ''}`,
    content: selectionMenu.text,
    bookUrl: book.value?.bookUrl,
    enabled: true,
    createdAt: Date.now(),
  });
  store.creationCards = await window.legado.getCreationCards();
  selectionMenu.visible = false;
  store.toast('已发送到 AI 创作中心「选文区」', 'success');
}

async function syncProgressCloud() {
  if (!book.value) return;
  try {
    await window.legado.syncBookProgressToWebDav(book.value.bookUrl);
    store.toast('已覆盖上传阅读进度至 WebDAV', 'success');
  } catch (e) {
    store.toast(`同步失败: ${(e as Error).message}`, 'error');
  }
}

async function pullProgressCloud() {
  if (!book.value) return;
  try {
    const res = await window.legado.pullBookProgressFromWebDav(book.value.bookUrl);
    if (res.found && typeof res.durChapterIndex === 'number') {
      await loadChapter(res.durChapterIndex);
      store.toast(`已拉取云端进度：第 ${res.durChapterIndex + 1} 章`, 'success');
    } else {
      store.toast('云端暂无本书进度记录');
    }
  } catch (e) {
    store.toast(`拉取失败: ${(e as Error).message}`, 'error');
  }
}

function exitReader() {
  scheduleSaveChapterPos(true);
  autoRead.stop();
  tts.stop();
  store.closeSubPage();
}

function onKeyDown(ev: KeyboardEvent) {
  if (isVideoMode.value || ev.isComposing) return;
  if (
    ev.target instanceof HTMLInputElement ||
    ev.target instanceof HTMLTextAreaElement ||
    ev.target instanceof HTMLSelectElement
  ) {
    return;
  }
  // 任意原生模态弹窗打开时，不拦截 Esc / Space / 方向键 / 字母快捷键，避免穿透关闭底层面板或误翻页
  if (document.querySelector('dialog[open]')) return;
  if (lightboxSrc.value) {
    if (ev.key === 'Escape') closeLightbox();
    else if (ev.key === 'ArrowRight') stepLightbox(1);
    else if (ev.key === 'ArrowLeft') stepLightbox(-1);
    return;
  }
  if (ev.key === 'Escape') {
    if (activeSheet.value) activeSheet.value = null;
    else if (store.isFullscreen) void store.toggleFullscreen(false);
    else exitReader();
  } else if (ev.key === ' ') {
    ev.preventDefault();
    if (tts.playing.value) tts.togglePause();
    else if (autoRead.active.value) autoRead.togglePause();
    else void turnPage(1);
  } else if (
    ev.key === 'ArrowRight' ||
    ev.key === 'PageDown' ||
    (!isScrollPageMode.value && ev.key === 'ArrowDown')
  ) {
    ev.preventDefault();
    void turnPage(1);
  } else if (
    ev.key === 'ArrowLeft' ||
    ev.key === 'PageUp' ||
    (!isScrollPageMode.value && ev.key === 'ArrowUp')
  ) {
    ev.preventDefault();
    void turnPage(-1);
  } else if ((ev.ctrlKey || ev.metaKey) && (ev.key === '=' || ev.key === '+')) {
    ev.preventDefault();
    const next = Math.min(50, store.settings.fontSize + 1);
    void store.saveSettings({ fontSize: next });
    store.toast(`字号 ${next}px`);
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key === '-') {
    ev.preventDefault();
    const next = Math.max(10, store.settings.fontSize - 1);
    void store.saveSettings({ fontSize: next });
    store.toast(`字号 ${next}px`);
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key === '0') {
    ev.preventDefault();
    void store.saveSettings({ fontSize: 19 });
    store.toast('已恢复默认字号 19px');
  } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === 't' || ev.key === 'T')) {
    openTocSheet('toc');
  } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === 'r' || ev.key === 'R')) {
    onToggleAutoRead();
  } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.key === 'd' || ev.key === 'D')) {
    const nextDouble = !store.settings.doublePageHorizontal;
    void store.saveSettings({
      doublePageHorizontal: nextDouble,
      pageMode: store.settings.pageAnim === 'scroll' ? 'scroll' : nextDouble ? 'double' : 'paged',
    });
    store.toast(nextDouble ? '已切换双页排版' : '已切换单页排版');
  } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
    ev.preventDefault();
    activeSheet.value = 'find';
  }
}

let readStartTs = Date.now();
let readTrackTimer: ReturnType<typeof setInterval> | null = null;
let clockTimer: ReturnType<typeof setInterval> | null = null;
let offAiChunk: (() => void) | null = null;
let resizeObs: ResizeObserver | null = null;

function onWindowResize() {
  const anchor = !loadingChapter.value && currentPage.value > 0 ? firstParagraphOnCurrentPage() : undefined;
  recalcPagination(anchor ? { anchorParagraph: anchor } : undefined);
}

watch(
  () => store.activeBookUrl,
  (nextUrl, prevUrl) => {
    if (!nextUrl || nextUrl === prevUrl) return;
    autoRead.stop();
    tts.stop();
    activeSheet.value = null;
    chapterAudioUrl.value = undefined;
    chapterVideoUrl.value = undefined;
    paragraphs.value = [];
    chapters.value = [];
    currentPage.value = 0;
    totalPages.value = 1;
    loadError.value = '';
    cancelNextChapterPreload();
    void initReader();
  },
);

onMounted(() => {
  updateClock();
  clockTimer = setInterval(updateClock, 15000);
  if (scrollRef.value) {
    viewportW.value = scrollRef.value.clientWidth || window.innerWidth;
    viewportH.value = scrollRef.value.clientHeight || window.innerHeight;
    resizeObs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height);
        if (nextW !== viewportW.value || nextH !== viewportH.value) {
          const anchor = !loadingChapter.value && currentPage.value > 0 ? firstParagraphOnCurrentPage() : undefined;
          viewportW.value = nextW;
          viewportH.value = nextH;
          recalcPagination(anchor ? { anchorParagraph: anchor } : undefined);
        }
      }
    });
    resizeObs.observe(scrollRef.value);
  }
  void initReader();
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onWindowResize);
  readStartTs = Date.now();
  readTrackTimer = setInterval(() => {
    if (!book.value) return;
    const now = Date.now();
    const delta = now - readStartTs;
    readStartTs = now;
    if (delta > 3000) void window.legado.addReadTime(book.value.name, book.value.author, delta, 0, 0);
  }, 20000);
  offAiChunk = window.legado.onAiStreamChunk((ev) => {
    const sess = floatingAiSession.value;
    if (!sess || sess.id !== ev.sessionId) return;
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

watch(
  () => store.settings.keepScreenOn,
  (flag) => {
    void window.legado.setKeepScreenOn(Boolean(flag));
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  scheduleSaveChapterPos(true);
  if (posSaveTimer) clearTimeout(posSaveTimer);
  void window.legado.setKeepScreenOn(false);
  if (book.value && store.settings.autoSyncProgress && store.settings.webdavUrl) {
    window.legado.syncBookProgressToWebDav(book.value.bookUrl).catch(() => undefined);
  }
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', onWindowResize);
  resizeObs?.disconnect();
  if (readTrackTimer) clearInterval(readTrackTimer);
  if (clockTimer) clearInterval(clockTimer);
  offAiChunk?.();
  if (book.value) {
    const delta = Date.now() - readStartTs;
    if (delta > 2000) void window.legado.addReadTime(book.value.name, book.value.author, delta, 0, 0);
  }
  autoRead.stop();
  tts.stop();
  cancelNextChapterPreload();
});
</script>

<style scoped>
.reader-root {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  user-select: text;
}

/* 自动翻页进行中禁止文本 I 型光标与误选文字，保持清晰箭头指针（对齐 Android AutoPager.upSelectAble(false)） */
.reader-root.is-auto-reading .rd-stage,
.reader-root.is-auto-reading .rd-viewport,
.reader-root.is-auto-reading .rd-article,
.reader-root.is-auto-reading .rd-title,
.reader-root.is-auto-reading .rd-para-wrap,
.reader-root.is-auto-reading .rd-para {
  cursor: default;
  user-select: none;
}

.rd-bg-img {
  position: absolute;
  inset: 0;
  background-size: cover;
  background-position: center;
  pointer-events: none;
  z-index: 0;
}

.rd-brightness-veil {
  position: fixed;
  inset: var(--lc-titlebar-h, 40px) 0 0 0;
  background: #000000;
  pointer-events: none;
  z-index: 55;
}

.rd-stage {
  position: relative;
  z-index: 1;
  flex: 1;
  min-height: 0;
  width: 100%;
  overflow: hidden;
}

.rd-auto-curtain {
  position: absolute;
  inset: 0;
  z-index: 20;
  overflow: hidden;
  pointer-events: none;
  will-change: clip-path;
}

.auto-scan-line {
  position: absolute;
  left: 0;
  right: 0;
  height: 1px;
  background: color-mix(in srgb, var(--rd-sub) 36%, transparent);
  z-index: 25;
  pointer-events: none;
}

.rd-page-header,
.rd-page-footer {
  position: relative;
  z-index: 2;
  height: 22px;
  padding: 0 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--rd-sub);
  user-select: none;
  flex-shrink: 0;
}

.rd-page-header {
  padding-right: 48px;
}

.rd-page-header.has-divider {
  border-bottom: 1px solid color-mix(in srgb, var(--rd-sub) 22%, transparent);
}

.rd-page-footer.has-divider {
  border-top: 1px solid color-mix(in srgb, var(--rd-sub) 22%, transparent);
}

.ph-left,
.pf-left {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 72%;
}

.page-bookmark-ribbon {
  position: absolute;
  top: 0;
  right: 16px;
  width: 16px;
  height: 24px;
  border: none;
  background: rgba(128, 128, 128, 0.22);
  cursor: pointer;
  z-index: 15;
  transition: background 0.16s ease, height 0.16s ease;
}

.page-bookmark-ribbon.style-notched {
  clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%);
}

.page-bookmark-ribbon.style-pointed {
  clip-path: polygon(0 0, 100% 0, 100% 74%, 50% 100%, 0 74%);
}

.page-bookmark-ribbon.marked {
  background: var(--rd-accent);
  height: 34px;
}

.audio-bar {
  position: relative;
  z-index: 10;
  margin: 6px auto;
  padding: 6px 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}

.audio-el {
  height: 30px;
}

.rd-viewport {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
}

.rd-viewport.mode-scroll {
  overflow-y: auto;
}

.rd-viewport.mode-paged {
  overflow: hidden;
}

.rd-viewport.mode-paged .rd-article {
  box-sizing: border-box;
  margin: 0;
}

.rd-viewport.mode-double .rd-article {
  column-rule: 1px solid rgba(128, 128, 128, 0.16);
}

.rd-article {
  margin: 0 auto;
  orphans: 1;
  widows: 1;
}

.rd-title {
  margin: 0 0 16px;
  font-size: 1.38em;
  font-weight: 700;
  line-height: 1.4;
}

.rd-title.is-centered {
  text-align: center;
}

.rd-loading,
.rd-error {
  padding: 64px 20px;
  text-align: center;
  color: var(--rd-sub);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.rd-error-actions {
  display: flex;
  gap: 10px;
}

.rd-para-wrap {
  border-radius: 6px;
  transition: background 0.2s ease;
  orphans: 1;
  widows: 1;
}

/* 段距改用 margin-top：CSS 分栏会自动截断新页顶部的段前距，同时页尾最后一段不再多占 margin-bottom，避免明明还能多排一行却被挤到下一页 */
.rd-para-wrap + .rd-para-wrap {
  margin-top: var(--rd-para-gap, 14px);
}

.rd-para-wrap.manga-item + .rd-para-wrap.manga-item {
  margin-top: 0;
}

.rd-para-wrap.tts-active {
  background: color-mix(in srgb, var(--rd-accent) 16%, transparent);
  padding: 2px 6px;
}

.rd-para-wrap.find-flash {
  background: rgba(250, 204, 21, 0.28);
  padding: 2px 6px;
}

.rd-para {
  margin: 0;
  word-break: break-word;
  orphans: 1;
  widows: 1;
}

.rd-img-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin: 12px 0;
  break-inside: avoid;
}

.rd-img-group.manga-imgs {
  margin: 0;
  gap: 0;
}

.rd-para-wrap.manga-item {
  margin-bottom: 0;
  border-radius: 0;
}

.rd-content-img {
  max-width: 100%;
  max-height: 76vh;
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: 8px;
  cursor: zoom-in;
  display: block;
  break-inside: avoid;
}

.rd-content-img.manga-img {
  width: 100%;
  height: auto;
  max-height: none;
  border-radius: 0;
  cursor: default;
}

.rd-rich-card {
  width: 100%;
  max-width: 680px;
  border-radius: 12px;
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.14s ease, box-shadow 0.14s ease;
  break-inside: avoid;
}

.rd-rich-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.12);
}

.rd-rich-img {
  max-width: 100%;
  max-height: 74vh;
  width: auto;
  height: auto;
  margin: 0 auto;
  display: block;
}

.audio-label {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.review-bubble-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--rd-accent) 45%, transparent);
  background: color-mix(in srgb, var(--rd-accent) 12%, transparent);
  color: var(--rd-accent);
  font-size: 11px;
  vertical-align: middle;
  cursor: pointer;
  user-select: none;
}

.review-bubble-btn.zero {
  opacity: 0.35;
}

.review-bubble-btn:hover {
  opacity: 1;
}

.is-dark-paper.bubble-invert .review-bubble-btn {
  background: rgba(255, 255, 255, 0.14);
  color: #f4f7fb;
  border-color: rgba(255, 255, 255, 0.28);
}

.rd-ill-card {
  margin: 14px 0;
  padding: 10px;
  border-radius: 12px;
  background: rgba(128, 128, 128, 0.08);
  display: grid;
  gap: 8px;
}

.rd-ill-card.layout-double {
  grid-template-columns: 1fr 1fr;
}

.rd-ill-card.layout-triple {
  grid-template-columns: repeat(3, 1fr);
}

.rd-ill-card.layout-quad_grid {
  grid-template-columns: 1fr 1fr;
}

.rd-ill-img {
  width: 100%;
  border-radius: 8px;
  object-fit: cover;
  cursor: zoom-in;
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
  margin-top: 40px;
  padding-top: 20px;
  border-top: 1px solid rgba(128, 128, 128, 0.18);
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.sel-menu {
  position: fixed;
  z-index: 80;
  padding: 4px 8px;
  display: flex;
  align-items: center;
  gap: 2px;
  user-select: none;
}

.sm-btn {
  border: none;
  background: transparent;
  color: var(--lc-text);
  font-size: 12.5px;
  font-weight: 600;
  padding: 6px 10px;
  border-radius: 999px;
  cursor: pointer;
}

.sm-btn:hover {
  background: var(--lc-accent-soft);
}

.sm-btn.accent {
  color: var(--lc-accent);
}

.tts-mini-pill {
  position: fixed;
  right: 22px;
  bottom: 44px;
  z-index: 55;
  padding: 5px 8px 5px 5px;
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.tm-cover {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
  display: flex;
  align-items: center;
  justify-content: center;
}

.tm-cover.spinning {
  animation: spinCover 14s linear infinite;
}

.tm-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.tm-btn {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: none;
  background: transparent;
  color: var(--lc-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.tm-btn:hover {
  background: var(--lc-accent-soft);
}

.rd-drawer {
  position: fixed;
  top: calc(var(--lc-titlebar-h, 40px) + 8px);
  right: 12px;
  bottom: 12px;
  width: min(420px, 90vw);
  z-index: 70;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--lc-text);
}

.dr-head {
  padding: 12px 14px;
  border-bottom: 1px solid var(--lc-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dr-head h3 {
  margin: 0;
  font-size: 15px;
}

.dr-body {
  flex: 1;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.find-bar {
  display: flex;
  gap: 6px;
}

.find-opt {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.find-stat {
  font-size: 12px;
  color: var(--lc-text-muted);
}

.find-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.find-item {
  border: 1px solid var(--lc-border);
  background: rgba(var(--lc-surface-rgb), 0.72);
  color: var(--lc-text);
  border-radius: 10px;
  padding: 9px 10px;
  text-align: left;
  cursor: pointer;
}

.find-item:hover {
  border-color: var(--lc-accent);
}

.fi-ch {
  font-size: 12px;
  font-weight: 700;
  color: var(--lc-accent);
}

.fi-snip {
  font-size: 12.5px;
  margin-top: 4px;
  color: var(--lc-text-secondary);
}

.rev-tabs {
  display: flex;
  gap: 6px;
}

.rev-quote {
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--lc-accent-soft);
  font-size: 12.5px;
  color: var(--lc-text-secondary);
}

.rev-compose {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: flex-end;
}

.rev-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rev-item {
  padding: 10px;
  border-radius: 10px;
  border: 1px solid var(--lc-border);
}

.rev-top {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}

.rev-time {
  margin-left: auto;
  color: var(--lc-text-muted);
  font-size: 11px;
}

.rev-content {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.55;
}

.rev-replies {
  margin-top: 8px;
  padding-left: 10px;
  border-left: 2px solid var(--lc-border);
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}

.ai-drawer {
  min-height: 0;
}

.ai-head-tools {
  display: flex;
  justify-content: flex-end;
}

.ai-msgs {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-msg {
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
}

.ai-msg.user {
  background: var(--lc-accent-soft);
  align-self: flex-end;
}

.ai-msg.assistant {
  background: rgba(var(--lc-glass-bar-rgb), 0.45);
}

.ai-reason {
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--lc-text-secondary);
}

.ai-reason pre {
  white-space: pre-wrap;
  margin: 4px 0 0;
}

.ai-input-row {
  display: flex;
  gap: 6px;
  align-items: flex-end;
}

.lightbox-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(0, 0, 0, 0.88);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.lightbox-img {
  max-width: 92vw;
  max-height: 86vh;
  border-radius: 10px;
  object-fit: contain;
  transition: transform 0.14s ease;
}

.lightbox-nav {
  position: fixed;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 64px;
  border-radius: 12px;
  border: none;
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  font-size: 30px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.lightbox-nav:hover {
  background: rgba(255, 255, 255, 0.28);
}

.lightbox-nav.prev {
  left: 20px;
}

.lightbox-nav.next {
  right: 20px;
}

.lightbox-tools {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.82);
  color: #fff;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}

.lb-tool-btn {
  border: none;
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
  font-weight: 700;
}

.lb-tool-btn:hover {
  background: rgba(255, 255, 255, 0.28);
}

.lb-zoom-val,
.lb-counter {
  font-variant-numeric: tabular-nums;
  opacity: 0.9;
}

.lightbox-close {
  position: fixed;
  top: calc(var(--lc-titlebar-h, 40px) + 10px);
  right: 24px;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.cs-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cs-row {
  width: 100%;
  padding: 10px 12px;
  text-align: left;
  cursor: pointer;
}

.cs-name {
  font-size: 13.5px;
  font-weight: 700;
}

.cs-sub {
  font-size: 12px;
  color: var(--lc-text-secondary);
  margin-top: 2px;
}

.eng-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.eng-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

@keyframes spinCover {
  to {
    transform: rotate(360deg);
  }
}
</style>
