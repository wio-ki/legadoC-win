import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import type {
  AiChatSession,
  AiCreationProviderConfig,
  AiProviderConfig,
  AppSettings,
  Book,
  BookChapter,
  BookCollection,
  BookGroup,
  BookShortcut,
  BookSource,
  CreationCard,
  CreationResult,
  HighlightRule,
  HomepageCustomSet,
  HttpTTS,
  ReadRecord,
  ReadRecordDaily,
  ReplaceRule,
  RssArticle,
  RssSource,
  SearchResultBook,
  TtsScriptEngine,
  TtsVoiceInfo,
} from '../../shared/types';
import type { ExploreCategoryDto, UpdateStateDto } from '../../shared/ipcApi';
import { DEFAULT_SETTINGS, READER_THEMES } from '../../shared/defaults';

export type MainTab = 'bookshelf' | 'discovery' | 'read_record' | 'my';
export type ShelfSection = 'recent' | 'groups' | 'ungrouped' | 'error';
export type SubPage =
  | null
  | 'search'
  | 'book_info'
  | 'reader'
  | 'sources'
  | 'rss'
  | 'rss_sources'
  | 'replace'
  | 'highlights'
  | 'tts'
  | 'ai_center'
  | 'cache'
  | 'theme'
  | 'backup'
  | 'updater'
  | 'logs';

export interface ToastItem {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
  duration: number;
}

export interface SearchSessionState {
  keyword: string;
  activeSearchKey: string;
  searched: boolean;
  currentPage: number;
  hasMore: boolean;
  manualStopped: boolean;
  precisionSearch: boolean;
  selectedGroup: string;
  results: SearchResultBook[];
  scrollTop: number;
}

export interface DiscoverCategoryPageCache {
  books: SearchResultBook[];
  scrollTop: number;
  ts: number;
}

export interface DiscoverSourceCategoriesCache {
  categories: ExploreCategoryDto[];
  exploreForm: Record<string, string>;
  lastCatUrl: string;
  lastPage: number;
  ts: number;
}

export interface DiscoverSessionState {
  selectedSourceUrl: string;
  expandedClassicUrl: string;
  sourceFilter: string;
  categories: ExploreCategoryDto[];
  exploreForm: Record<string, string>;
  selectedCatUrl: string;
  page: number;
  books: SearchResultBook[];
  catsExpanded: boolean;
  scrollTop: number;
  classicScrollTop: number;
  sourceCategoriesCache: Record<string, DiscoverSourceCategoriesCache>;
  pageCache: Record<string, DiscoverCategoryPageCache>;
  catLastPage: Record<string, number>;
}

export interface ShelfSessionState {
  primaryMediaFilter: number;
  activeSection: ShelfSection;
  currentGroupDirId: number | null;
  currentCollectionId: string | null;
  recentLimit: number;
  filterText: string;
  scrollTop: number;
}

export interface RssSessionState {
  activeMode: string;
  scrollTop: number;
  articlesCache: Record<string, { articles: RssArticle[]; scrollTop: number; ts: number }>;
}

export interface BookInfoSessionState {
  bookUrl: string;
  detailTab: 'intro' | 'toc';
  tocReversed: boolean;
  scrollTop: number;
  tocScrollTop: number;
  chapters: BookChapter[];
}

export interface MySessionState {
  searchQuery: string;
  scrollTop: number;
}

function createEmptySearchSession(initialQuery = ''): SearchSessionState {
  return {
    keyword: initialQuery,
    activeSearchKey: '',
    searched: false,
    currentPage: 1,
    hasMore: false,
    manualStopped: false,
    precisionSearch: false,
    selectedGroup: '',
    results: [],
    scrollTop: 0,
  };
}

function createEmptyDiscoverSession(): DiscoverSessionState {
  return {
    selectedSourceUrl: '',
    expandedClassicUrl: '',
    sourceFilter: '',
    categories: [],
    exploreForm: {},
    selectedCatUrl: '',
    page: 1,
    books: [],
    catsExpanded: false,
    scrollTop: 0,
    classicScrollTop: 0,
    sourceCategoriesCache: {},
    pageCache: {},
    catLastPage: {},
  };
}

function createEmptyShelfSession(): ShelfSessionState {
  return {
    primaryMediaFilter: -1,
    activeSection: 'recent',
    currentGroupDirId: null,
    currentCollectionId: null,
    recentLimit: 12,
    filterText: '',
    scrollTop: 0,
  };
}

function createEmptyRssSession(): RssSessionState {
  return {
    activeMode: 'stars',
    scrollTop: 0,
    articlesCache: {},
  };
}

function createEmptyBookInfoSession(): BookInfoSessionState {
  return {
    bookUrl: '',
    detailTab: 'intro',
    tocReversed: false,
    scrollTop: 0,
    tocScrollTop: 0,
    chapters: [],
  };
}

function createEmptyMySession(): MySessionState {
  return {
    searchQuery: '',
    scrollTop: 0,
  };
}

export const useAppStore = defineStore('app', () => {
  const ready = ref(false);
  const activeTab = ref<MainTab>('bookshelf');
  const subPage = ref<SubPage>(null);
  const subPageStack = ref<SubPage[]>([]);
  const activeBookUrl = ref<string | null>(null);
  const activeBookInfo = ref<Book | SearchResultBook | null>(null);
  const shelfMultiSelect = ref(false);
  const miniMode = ref(false);
  const isFullscreen = ref(false);
  const isMaximized = ref(false);
  const commandPaletteOpen = ref(false);
  const searchInitialQuery = ref('');
  const searchTriggerSeq = ref(0);
  const searchSession = ref<SearchSessionState>(createEmptySearchSession());
  const discoverSession = ref<DiscoverSessionState>(createEmptyDiscoverSession());
  const shelfSession = ref<ShelfSessionState>(createEmptyShelfSession());
  const rssSession = ref<RssSessionState>(createEmptyRssSession());
  const bookInfoSession = ref<BookInfoSessionState>(createEmptyBookInfoSession());
  const mySession = ref<MySessionState>(createEmptyMySession());
  const readRecordScrollTop = ref(0);
  const aiInitialPrefill = ref('');
  const aiInitialContext = ref<{ bookUrl?: string; bookName?: string; chapterTitle?: string } | null>(null);

  const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
  const books = ref<Book[]>([]);
  const bookGroups = ref<BookGroup[]>([]);
  const collections = ref<BookCollection[]>([]);
  const shortcuts = ref<BookShortcut[]>([]);
  const bookSources = ref<BookSource[]>([]);
  const replaceRules = ref<ReplaceRule[]>([]);
  const highlightRules = ref<HighlightRule[]>([]);
  const httpTts = ref<HttpTTS[]>([]);
  const ttsScriptEngines = ref<TtsScriptEngine[]>([]);
  const builtinTtsVoices = ref<TtsVoiceInfo[]>([]);
  const rssSources = ref<RssSource[]>([]);
  const rssStars = ref<RssArticle[]>([]);
  const homepageSets = ref<HomepageCustomSet[]>([]);
  const readRecords = ref<ReadRecord[]>([]);
  const readRecordDaily = ref<ReadRecordDaily[]>([]);
  const aiProviders = ref<AiProviderConfig[]>([]);
  const aiCreationProviders = ref<AiCreationProviderConfig[]>([]);
  const aiSessions = ref<AiChatSession[]>([]);
  const creationCards = ref<CreationCard[]>([]);
  const creationResults = ref<CreationResult[]>([]);
  const searchHistory = ref<string[]>([]);
  const appInfo = ref({ version: '1.0.0', platform: 'win32', userDataDir: '', isPackaged: false });
  const updateState = ref<UpdateStateDto>({
    status: 'idle',
    currentVersion: '1.0.0',
    autoCheck: true,
  });

  const toasts = ref<ToastItem[]>([]);
  const systemDark = ref(window.matchMedia('(prefers-color-scheme: dark)').matches);

  // Listen to OS dark mode changes (Modern Web Guidance requirement)
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', (ev) => {
    systemDark.value = ev.matches;
    applyThemeToDom();
  });

  const effectiveTheme = computed<'light' | 'dark' | 'eink'>(() => {
    if (settings.value.themeMode === 'eink') return 'eink';
    if (settings.value.themeMode === 'dark') return 'dark';
    if (settings.value.themeMode === 'light') return 'light';
    return systemDark.value ? 'dark' : 'light';
  });

  // 全屏模式下始终隐藏上方标题栏；阅读页最大化且开启选项时也自动隐藏顶栏（鼠标移至屏幕上边缘浮现）
  const titleBarAutoHide = computed(
    () =>
      isFullscreen.value ||
      (subPage.value === 'reader' &&
        isMaximized.value &&
        settings.value.hideTitleBarOnMaximize !== false),
  );

  watch(
    titleBarAutoHide,
    (hidden) => {
      document.documentElement.style.setProperty('--lc-titlebar-h', hidden ? '0px' : '40px');
    },
    { immediate: true },
  );

  const activeBook = computed(() =>
    activeBookUrl.value ? books.value.find((b) => b.bookUrl === activeBookUrl.value) || null : null,
  );

  const activeReaderTheme = computed(() => {
    const selected =
      READER_THEMES.find((t) => t.id === settings.value.readerThemeId) || READER_THEMES[0];
    if (effectiveTheme.value === 'eink') {
      return READER_THEMES.find((t) => t.id === 'eink-bw') || selected;
    }
    if (effectiveTheme.value === 'dark' && !selected.isDark) {
      return READER_THEMES.find((t) => t.id === 'night-slate') || selected;
    }
    if (effectiveTheme.value === 'light' && (selected.isDark || selected.id === 'eink-bw')) {
      return READER_THEMES.find((t) => t.id === 'warm-paper') || selected;
    }
    return selected;
  });

  const wallpaperUrl = computed(() => {
    if (effectiveTheme.value === 'eink') return '';
    const raw =
      effectiveTheme.value === 'dark' ? settings.value.nightWallpaper : settings.value.dayWallpaper;
    if (!raw) return '';
    if (raw === 'builtin:day') return './themes/bg-day.jpg';
    if (raw === 'builtin:night') return './themes/bg-night.png';
    if (raw === 'builtin:dream') return './themes/bg-dream.png';
    if (/^(https?:|file:|data:|\.\/)/i.test(raw)) return raw;
    return `file:///${raw.replace(/\\/g, '/')}`;
  });

  function applyThemeToDom() {
    const root = document.documentElement;
    root.dataset.theme = effectiveTheme.value;
    root.dataset.glass = settings.value.bottomBarEffectMode;
    root.style.setProperty('--lc-accent', settings.value.accentColor || '#0A84FF');
    root.style.setProperty('--lc-corner-scale', String(settings.value.uiCornerScale ?? 1));

    // Align with legadoC: uiLayoutAlpha 0=opaque, 100=transparent
    const surfaceAlpha = Math.max(0.22, Math.min(1, 1 - (settings.value.uiLayoutAlpha ?? 28) / 100));
    const dialogAlpha = Math.max(0.35, Math.min(1, 1 - (settings.value.dialogAlpha ?? 32) / 100));
    const glassLevel =
      settings.value.bottomBarEffectMode === 'frosted'
        ? settings.value.frostedGlassLevel ?? 70
        : settings.value.liquidGlassLevel ?? 68;
    const blurPx =
      settings.value.bottomBarEffectMode === 'solid'
        ? 0
        : Math.round(8 + (glassLevel / 100) * 20);
    const dialogBlurPx = Math.round(((settings.value.dialogBlur ?? 85) / 100) * 28);

    root.style.setProperty('--lc-surface-alpha', surfaceAlpha.toFixed(2));
    root.style.setProperty('--lc-dialog-alpha', dialogAlpha.toFixed(2));
    root.style.setProperty('--lc-glass-blur', `${blurPx}px`);
    root.style.setProperty('--lc-dialog-blur', `${dialogBlurPx}px`);
    root.style.setProperty('--lc-bar-alpha', Math.max(0.42, surfaceAlpha - 0.06).toFixed(2));
    const panelAlpha = Math.max(0.35, Math.min(1, (settings.value.readerPanelAlpha ?? 90) / 100));
    root.style.setProperty('--rd-panel-alpha', panelAlpha.toFixed(2));
  }

  const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const recentToastTimestamps = new Map<string, number>();

  function clearToastTimer(id: number) {
    const t = toastTimers.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      toastTimers.delete(id);
    }
  }

  function dismissToast(id: number) {
    clearToastTimer(id);
    toasts.value = toasts.value.filter((t) => t.id !== id);
  }

  function scheduleToastDismiss(id: number, duration: number) {
    clearToastTimer(id);
    toastTimers.set(
      id,
      setTimeout(() => {
        dismissToast(id);
      }, duration),
    );
  }

  function pauseToastTimer(id: number) {
    clearToastTimer(id);
  }

  function resumeToastTimer(id: number) {
    const item = toasts.value.find((t) => t.id === id);
    if (!item) return;
    scheduleToastDismiss(id, Math.min(item.duration, 2400));
  }

  function toast(text: string, kind: ToastItem['kind'] = 'info', duration = 2600) {
    const cleaned = String(text ?? '').trim();
    if (!cleaned) return;
    const now = Date.now();

    // 正在显示的同文案通知：直接刷新计时，避免重复堆叠刷屏
    const existing = toasts.value.find((t) => t.text === cleaned);
    if (existing) {
      existing.kind = kind;
      existing.duration = duration;
      scheduleToastDismiss(existing.id, duration);
      return;
    }

    // 1.2s 内同文案刚弹出过则去重抑制
    const lastTs = recentToastTimestamps.get(cleaned) || 0;
    if (now - lastTs < 1200) return;
    recentToastTimestamps.set(cleaned, now);
    if (recentToastTimestamps.size > 40) {
      for (const [k, ts] of recentToastTimestamps) {
        if (now - ts > 10000) recentToastTimestamps.delete(k);
      }
    }

    // 最多同时展示 3 条，超出时移除最早一条
    while (toasts.value.length >= 3) {
      const oldest = toasts.value[0];
      if (oldest) dismissToast(oldest.id);
      else break;
    }

    const id = now + Math.random();
    toasts.value.push({ id, text: cleaned, kind, duration });
    scheduleToastDismiss(id, duration);

    const docWithNotify = document as Document & { ariaNotify?: (msg: string) => void };
    if (typeof docWithNotify.ariaNotify === 'function') {
      try {
        docWithNotify.ariaNotify(cleaned);
      } catch {
        // ignore unsupported environments
      }
    }
  }

  async function bootstrap() {
    const [
      st,
      bList,
      gList,
      cList,
      shList,
      srcList,
      repList,
      hlList,
      hTts,
      scriptTts,
      voices,
      rSrc,
      rStar,
      hpSets,
      recData,
      aiP,
      aiCP,
      aiSess,
      cards,
      results,
      hist,
      info,
      upd,
    ] = await Promise.all([
      window.legado.getSettings(),
      window.legado.getBooks(),
      window.legado.getBookGroups(),
      window.legado.getCollections(),
      window.legado.getShortcuts(),
      window.legado.getBookSources(),
      window.legado.getReplaceRules(),
      window.legado.getHighlightRules(),
      window.legado.getHttpTts(),
      window.legado.getTtsScriptEngines(),
      window.legado.getBuiltinTtsVoices(),
      window.legado.getRssSources(),
      window.legado.getRssStars(),
      window.legado.getHomepageSets(),
      window.legado.getReadRecords(),
      window.legado.getAiProviders(),
      window.legado.getAiCreationProviders(),
      window.legado.getAiSessions(),
      window.legado.getCreationCards(),
      window.legado.getCreationResults(),
      window.legado.getSearchHistory(),
      window.legado.getAppInfo(),
      window.legado.getUpdateState(),
    ]);

    settings.value = st;
    books.value = bList;
    bookGroups.value = gList;
    collections.value = cList;
    shortcuts.value = shList;
    bookSources.value = srcList;
    replaceRules.value = repList;
    highlightRules.value = hlList;
    httpTts.value = hTts;
    ttsScriptEngines.value = scriptTts;
    builtinTtsVoices.value = voices;
    rssSources.value = rSrc;
    rssStars.value = rStar;
    homepageSets.value = hpSets;
    readRecords.value = recData.records;
    readRecordDaily.value = recData.daily;
    aiProviders.value = aiP;
    aiCreationProviders.value = aiCP;
    aiSessions.value = aiSess;
    creationCards.value = cards;
    creationResults.value = results;
    searchHistory.value = hist;
    appInfo.value = info;
    updateState.value = upd;

    window.legado.onUpdateState((next) => {
      updateState.value = next;
    });

    const syncWindowState = async () => {
      try {
        const ws = await window.legado.getWindowState();
        isFullscreen.value = Boolean(ws.isFullscreen);
        isMaximized.value = Boolean(ws.isMaximized);
      } catch {
        // ignore
      }
    };
    await syncWindowState();
    window.legado.onWindowStateChange((ws) => {
      isFullscreen.value = Boolean(ws.isFullscreen);
      isMaximized.value = Boolean(ws.isMaximized);
    });
    window.addEventListener('resize', () => {
      void syncWindowState();
    });

    applyThemeToDom();
    registerCustomFonts();
    ready.value = true;
  }

  function registerCustomFonts() {
    const fonts = settings.value.customFonts || [];
    for (const f of fonts) {
      if (!f.name || !f.filePath) continue;
      const url = `file:///${f.filePath.replace(/\\/g, '/')}`;
      const face = new FontFace(f.name, `url("${url}")`);
      face
        .load()
        .then((loaded) => document.fonts.add(loaded))
        .catch(() => undefined);
    }
  }

  async function toggleMiniMode(force?: boolean) {
    const next = force !== undefined ? force : !miniMode.value;
    miniMode.value = await window.legado.setMiniMode(next);
  }

  async function toggleFullscreen(force?: boolean) {
    isFullscreen.value = await window.legado.windowToggleFullscreen(force);
  }

  async function saveSettings(patch: Partial<AppSettings>) {
    settings.value = await window.legado.updateSettings(patch);
    applyThemeToDom();
    if (patch.customFonts) registerCustomFonts();
  }

  async function reloadBooks() {
    const [b, c, s, g] = await Promise.all([
      window.legado.getBooks(),
      window.legado.getCollections(),
      window.legado.getShortcuts(),
      window.legado.getBookGroups(),
    ]);
    books.value = b;
    collections.value = c;
    shortcuts.value = s;
    bookGroups.value = g;
  }

  async function reloadSources() {
    bookSources.value = await window.legado.getBookSources();
  }

  async function reloadReadRecords() {
    const data = await window.legado.getReadRecords();
    readRecords.value = data.records;
    readRecordDaily.value = data.daily;
  }

  function resetSearchSession(initialQuery = '') {
    searchSession.value = createEmptySearchSession(initialQuery);
  }

  function invalidateDiscoverSourceCache(sourceUrl: string, includeCategories = true) {
    const ds = discoverSession.value;
    if (includeCategories) {
      delete ds.sourceCategoriesCache[sourceUrl];
    }
    const prefix = `${sourceUrl}::`;
    for (const k of Object.keys(ds.pageCache)) {
      if (k.startsWith(prefix)) delete ds.pageCache[k];
    }
    if (includeCategories) {
      for (const k of Object.keys(ds.catLastPage)) {
        if (k.startsWith(prefix)) delete ds.catLastPage[k];
      }
    }
  }

  function pushSubPage(target: Exclude<SubPage, null>) {
    if (subPage.value === target) return;
    if (subPageStack.value[subPageStack.value.length - 1] === target) {
      subPageStack.value.pop();
      subPage.value = target;
      return;
    }
    if (subPage.value !== null) {
      subPageStack.value.push(subPage.value);
    }
    subPage.value = target;
  }

  function openReader(bookUrl: string) {
    activeBookUrl.value = bookUrl;
    pushSubPage('reader');
  }

  function openBookInfo(bookOrResult: Book | SearchResultBook) {
    activeBookInfo.value = bookOrResult;
    pushSubPage('book_info');
  }

  function openSearch(query = '') {
    searchInitialQuery.value = query;
    resetSearchSession(query);
    if (query.trim()) searchTriggerSeq.value++;
    subPageStack.value = [];
    subPage.value = 'search';
  }

  function openAiCenter(prefill = '', context?: { bookUrl?: string; bookName?: string; chapterTitle?: string }) {
    aiInitialPrefill.value = prefill;
    aiInitialContext.value = context || null;
    pushSubPage('ai_center');
  }

  function closeSubPage() {
    const leaving = subPage.value;
    const prev = subPageStack.value.pop() ?? null;
    subPage.value = prev;
    if (leaving === 'search' && prev === null) {
      resetSearchSession('');
    }
  }

  function switchTab(tab: MainTab) {
    activeTab.value = tab;
    subPage.value = null;
    subPageStack.value = [];
    resetSearchSession('');
  }

  return {
    ready,
    activeTab,
    subPage,
    subPageStack,
    activeBookUrl,
    activeBookInfo,
    activeBook,
    shelfMultiSelect,
    miniMode,
    isFullscreen,
    isMaximized,
    titleBarAutoHide,
    commandPaletteOpen,
    toggleMiniMode,
    toggleFullscreen,
    searchInitialQuery,
    searchTriggerSeq,
    searchSession,
    resetSearchSession,
    discoverSession,
    invalidateDiscoverSourceCache,
    shelfSession,
    rssSession,
    bookInfoSession,
    mySession,
    readRecordScrollTop,
    pushSubPage,
    aiInitialPrefill,
    aiInitialContext,
    settings,
    books,
    bookGroups,
    collections,
    shortcuts,
    bookSources,
    replaceRules,
    highlightRules,
    httpTts,
    ttsScriptEngines,
    builtinTtsVoices,
    rssSources,
    rssStars,
    homepageSets,
    readRecords,
    readRecordDaily,
    aiProviders,
    aiCreationProviders,
    aiSessions,
    creationCards,
    creationResults,
    searchHistory,
    appInfo,
    updateState,
    toasts,
    effectiveTheme,
    activeReaderTheme,
    wallpaperUrl,
    applyThemeToDom,
    toast,
    dismissToast,
    pauseToastTimer,
    resumeToastTimer,
    bootstrap,
    saveSettings,
    reloadBooks,
    reloadSources,
    reloadReadRecords,
    openReader,
    openBookInfo,
    openSearch,
    openAiCenter,
    closeSubPage,
    switchTab,
  };
});
