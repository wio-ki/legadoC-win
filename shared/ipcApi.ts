import type {
  AiChapterPurifyConfig,
  AiChatSession,
  AiCreationProviderConfig,
  AiProviderConfig,
  AppSettings,
  Book,
  BookChapter,
  BookCollection,
  BookGroup,
  BookIllustration,
  Bookmark,
  BookShortcut,
  BookSource,
  BookTtsVoiceBinding,
  CreationCard,
  CreationResult,
  HighlightRule,
  HomepageCustomSet,
  HttpTTS,
  PendingReviewComment,
  ReadRecord,
  ReadRecordDaily,
  ReplaceRule,
  ReviewBubble,
  ReviewSnapshot,
  RichContentImage,
  RssArticle,
  RssSource,
  SearchResultBook,
  StoryboardSegment,
  TtsEngineKind,
  TtsScriptEngine,
  TtsScriptOption,
  TtsScriptVoice,
  TtsVoiceInfo,
} from './types';

export interface UpdateStateDto {
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  releaseNotes?: string;
  releaseDate?: string;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  error?: string;
  mirrorUrl?: string;
  autoCheck: boolean;
}

export interface ParsedChapterParagraphDto {
  index: number;
  text: string;
  images: string[];
  richImages?: RichContentImage[];
  bubbles: ReviewBubble[];
  rawUseHtml?: string;
}

export interface ChapterContentResponse {
  rawContent: string;
  cleanText: string;
  audioUrl?: string;
  videoUrl?: string;
  mediaHeaders?: Record<string, string>;
  updatedBook?: Book;
  paragraphs: ParsedChapterParagraphDto[];
}

export interface SourceShowBrowserEvent {
  url: string;
  html?: string;
  title?: string;
  preloadJs?: string;
  config?: string;
  sourceUrl?: string;
}

export interface AiStreamChunkEvent {
  sessionId: string;
  deltaContent: string;
  deltaReasoning: string;
  content: string;
  reasoning: string;
}

export interface ExploreCategoryDto {
  title: string;
  url: string;
  type?: 'link' | 'select' | 'text' | 'button';
  action?: string;
  chars?: string[];
  default?: string;
  viewName?: string;
  style?: {
    layout_flexGrow?: number;
    layout_flexBasisPercent?: number;
  };
}

export interface SourceLoginUiDto {
  isUrlLogin: boolean;
  loginUrl: string;
  rows: Array<{
    name: string;
    type: 'text' | 'password' | 'button' | 'toggle' | 'select';
    action?: string;
    default?: string;
    viewName?: string;
    chars?: string[];
    style?: { layout_flexGrow?: number; layout_flexBasisPercent?: number };
  }>;
  loginInfo: Record<string, string>;
  loginHeader: string;
  variable: string;
}

export interface JsExecutionOutcomeDto {
  ok: boolean;
  value: unknown;
  error?: string;
  toasts: string[];
  logs: string[];
  refreshExplore: boolean;
  reLoginView: boolean;
  openSearchKey?: string;
  updatedLoginInfo?: Record<string, string>;
}

export interface WindowStateDto {
  isFullscreen: boolean;
  isMaximized: boolean;
}

export interface LegadoApi {
  // Window & App
  windowMinimize(): Promise<void>;
  windowMaximize(): Promise<boolean>;
  windowToggleFullscreen(force?: boolean): Promise<boolean>;
  getWindowState(): Promise<WindowStateDto>;
  onWindowStateChange(cb: (state: WindowStateDto) => void): () => void;
  windowClose(): Promise<void>;
  windowHide(): Promise<void>;
  setAlwaysOnTop(flag: boolean): Promise<void>;
  setWindowOpacity(opacity: number): Promise<void>;
  setKeepScreenOn(flag: boolean): Promise<void>;
  setMiniMode(flag: boolean): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  getAppInfo(): Promise<{ version: string; platform: string; userDataDir: string; isPackaged: boolean }>;
  getLogs(): Promise<Array<{ time: number; level: string; message: string }>>;
  clearLogs(): Promise<void>;

  // Dialogs
  pickFiles(opts: {
    title?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
    multi?: boolean;
  }): Promise<string[]>;
  pickSaveFile(opts: {
    title?: string;
    defaultName?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }): Promise<string | null>;

  // Settings
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;

  // Bookshelf, Groups, Collections, Shortcuts
  getBooks(): Promise<Book[]>;
  saveBook(book: Book): Promise<Book>;
  deleteBook(bookUrl: string): Promise<void>;
  importLocalBooks(filePaths: string[]): Promise<Book[]>;
  getBookGroups(): Promise<BookGroup[]>;
  saveBookGroup(group: BookGroup): Promise<BookGroup[]>;
  deleteBookGroup(groupId: number): Promise<BookGroup[]>;
  getCollections(): Promise<BookCollection[]>;
  saveCollection(col: BookCollection): Promise<BookCollection[]>;
  deleteCollection(id: string): Promise<BookCollection[]>;
  moveBooksToCollection(bookUrls: string[], targetCollectionId: string | null): Promise<BookCollection[]>;
  getShortcuts(): Promise<BookShortcut[]>;
  createShortcut(bookUrl: string, collectionId: string | null, groupId?: number): Promise<BookShortcut[]>;
  deleteShortcut(shortcutId: number): Promise<BookShortcut[]>;

  // Chapters & Reading
  getChapters(bookUrl: string): Promise<BookChapter[]>;
  refreshChapters(bookUrl: string): Promise<BookChapter[]>;
  fetchBookInfo(bookUrl: string): Promise<Book>;
  getChapterContent(
    bookUrl: string,
    chapterIndex: number,
    forceRefresh?: boolean,
    silent?: boolean,
  ): Promise<ChapterContentResponse>;
  getCachedChapterIndices(bookUrl: string): Promise<number[]>;
  cacheChaptersBatch(bookUrl: string, startIndex: number, endIndex: number): Promise<{ done: number; failed: number }>;
  searchInBook(bookUrl: string, query: string, opts?: { isRegex?: boolean }): Promise<Array<{ chapterIndex: number; chapterTitle: string; paragraphIndex: number; snippet: string; matchText: string }>>;
  exportBookFile(bookUrl: string, destPath: string, format: 'txt' | 'zip'): Promise<{ filePath: string; size: number; planned: number; exported: number; missing: number; report: string }>;
  importBookArchiveZip(zipPath: string): Promise<Book>;
  debugBookSource(sourceUrl: string, keyword: string): Promise<{ ok: boolean; steps: Array<{ stage: string; ok: boolean; ms: number; detail: string }> }>;
  exportBookSourcesJson(destPath: string): Promise<{ count: number; filePath: string }>;

  // Book Sources, Search, Explore, Fusion, Login
  getBookSources(): Promise<BookSource[]>;
  saveBookSources(sources: BookSource[]): Promise<{ added: number; updated: number; total: number }>;
  deleteBookSources(urls: string[]): Promise<number>;
  importSourcesFromUrl(url: string): Promise<{ added: number; updated: number; total: number }>;
  importSourcesFromFile(filePath: string): Promise<{ added: number; updated: number; total: number }>;
  searchBooks(keyword: string, opts?: { sourceUrls?: string[]; page?: number }): Promise<SearchResultBook[]>;
  getExploreCategories(sourceUrl: string): Promise<ExploreCategoryDto[]>;
  fetchExploreBooks(sourceUrl: string, exploreUrl: string, page?: number): Promise<SearchResultBook[]>;
  openSourceLoginBrowser(url: string, title?: string): Promise<{ closed: boolean; cookies: string }>;
  resolveSourceLoginUi(sourceUrl: string): Promise<SourceLoginUiDto>;
  runSourceLoginAction(sourceUrl: string, actionJs: string, formValues: Record<string, string>, saveLoginInfo?: boolean): Promise<JsExecutionOutcomeDto>;
  runSourceContentAction(sourceUrl: string, actionJs: string, ctx?: { bookUrl?: string; chapterIndex?: number }): Promise<JsExecutionOutcomeDto>;
  submitSourceLogin(sourceUrl: string, formValues: Record<string, string>): Promise<JsExecutionOutcomeDto>;
  clearSourceLoginHeader(sourceUrl: string): Promise<void>;
  saveSourceVariable(sourceUrl: string, value: string): Promise<void>;
  onSourceToast(cb: (ev: { message: string; long: boolean }) => void): () => void;
  onSourceShowBrowser(cb: (ev: SourceShowBrowserEvent) => void): () => void;
  fuseAudioAndTextBooks(audioBookUrl: string, textBookUrl: string): Promise<{ matchedChapters: number; fusedBubbles: number }>;
  clearAudioTextFusion(audioBookUrl: string): Promise<number>;
  getSearchHistory(): Promise<string[]>;
  addSearchHistory(keyword: string): Promise<string[]>;
  clearSearchHistory(): Promise<string[]>;

  // Replace Rules, Bookmarks, Highlights, Illustrations
  getReplaceRules(): Promise<ReplaceRule[]>;
  saveReplaceRules(rules: ReplaceRule[]): Promise<ReplaceRule[]>;
  deleteReplaceRule(id: number): Promise<ReplaceRule[]>;
  getBookmarks(bookUrl?: string): Promise<Bookmark[]>;
  saveBookmark(bm: Bookmark): Promise<Bookmark[]>;
  deleteBookmark(time: number): Promise<Bookmark[]>;
  getHighlightRules(): Promise<HighlightRule[]>;
  saveHighlightRule(rule: HighlightRule): Promise<HighlightRule[]>;
  deleteHighlightRule(id: string): Promise<HighlightRule[]>;
  getIllustrations(bookUrl?: string, chapterIndex?: number): Promise<BookIllustration[]>;
  saveIllustration(ill: BookIllustration): Promise<BookIllustration[]>;
  deleteIllustration(id: string): Promise<BookIllustration[]>;

  // Reviews
  fetchReviews(bookUrl: string, chapterIndex: number, bubble: ReviewBubble, forceRefresh?: boolean): Promise<ReviewSnapshot>;
  submitPendingReview(input: { bookUrl: string; chapterIndex: number; paragraphIndex: number; kind: 0 | 1; content: string }): Promise<PendingReviewComment>;
  getPendingReviews(bookUrl?: string): Promise<PendingReviewComment[]>;
  deletePendingReview(id: string): Promise<PendingReviewComment[]>;

  // TTS
  getBuiltinTtsVoices(): Promise<TtsVoiceInfo[]>;
  getHttpTts(): Promise<HttpTTS[]>;
  saveHttpTts(items: HttpTTS[]): Promise<HttpTTS[]>;
  deleteHttpTts(id: number): Promise<HttpTTS[]>;
  getTtsScriptEngines(): Promise<TtsScriptEngine[]>;
  saveTtsScriptEngine(engine: TtsScriptEngine): Promise<TtsScriptEngine[]>;
  deleteTtsScriptEngine(id: string): Promise<TtsScriptEngine[]>;
  importTtsScriptText(text: string): Promise<{ kind: 'script' | 'http'; count: number; engines?: TtsScriptEngine[]; httpTts?: HttpTTS[] }>;
  restoreBuiltinTtsScripts(): Promise<TtsScriptEngine[]>;
  getTtsScriptOptions(engineId: string): Promise<TtsScriptOption[]>;
  fetchTtsScriptVoices(engineId: string, forceRefresh?: boolean): Promise<TtsScriptVoice[]>;
  getTtsVoiceBindings(bookUrl?: string): Promise<BookTtsVoiceBinding[]>;
  saveTtsVoiceBinding(binding: BookTtsVoiceBinding): Promise<BookTtsVoiceBinding[]>;
  deleteTtsVoiceBinding(id: string): Promise<BookTtsVoiceBinding[]>;
  synthesizeTts(opts: {
    bookUrl?: string;
    text: string;
    engine: TtsEngineKind;
    voiceId: string;
    rate?: number;
    pitch?: number;
    volume?: number;
    httpTtsId?: number;
    scriptEngineId?: string;
    styleId?: string;
    model?: string;
    emotion?: string;
    skipCache?: boolean;
  }): Promise<{ audioBase64: string; mimeType: string; usedEngine: TtsEngineKind; fromCache?: boolean }>;
  resolveVoiceForSegment(
    bookUrl: string,
    segment: StoryboardSegment,
    fallbackEngine: TtsEngineKind,
    fallbackVoiceId: string,
    fallbackScriptEngineId?: string,
  ): Promise<{ engine: TtsEngineKind; voiceId: string; scriptEngineId?: string; httpTtsId?: number; styleId?: string; rate?: number }>;

  // Cache Manager
  getAllCacheStats(): Promise<Array<{ bookUrl: string; bookName: string; totalChapters: number; cachedChapters: number; ttsAudioFiles: number; ttsSizeBytes: number; reviewSnapshots: number }>>;
  cacheChapterTtsAudio(bookUrl: string, startIndex: number, endIndex: number): Promise<{ chaptersDone: number; segmentsCached: number; failed: number }>;
  cacheChapterReviews(bookUrl: string, startIndex: number, endIndex: number): Promise<{ chaptersDone: number; bubblesCached: number; failed: number }>;
  clearBookCache(bookUrl: string, scope: 'text' | 'tts' | 'reviews' | 'all'): Promise<void>;

  // Local Web Server (Windows -> Phone Sync)
  getWebServerStatus(): Promise<{ running: boolean; port: number; urls: string[] }>;
  startWebServer(port?: number): Promise<{ running: boolean; port: number; urls: string[] }>;
  stopWebServer(): Promise<{ running: boolean; port: number; urls: string[] }>;

  // AI Suite
  getAiProviders(): Promise<AiProviderConfig[]>;
  saveAiProviders(providers: AiProviderConfig[]): Promise<AiProviderConfig[]>;
  getAiCreationProviders(): Promise<AiCreationProviderConfig[]>;
  saveAiCreationProviders(providers: AiCreationProviderConfig[]): Promise<AiCreationProviderConfig[]>;
  getAiSessions(): Promise<AiChatSession[]>;
  saveAiSession(session: AiChatSession): Promise<AiChatSession[]>;
  deleteAiSession(id: string): Promise<AiChatSession[]>;
  streamAiChat(req: { sessionId: string; providerId?: string; model?: string; messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> }): Promise<{ content: string; reasoning: string; usage: { promptTokens?: number; completionTokens?: number; totalTokens?: number; durationMs: number } }>;
  onAiStreamChunk(cb: (ev: AiStreamChunkEvent) => void): () => void;
  purifyChapterWithAi(bookName: string, paragraphs: string[], cfg: AiChapterPurifyConfig): Promise<{ cleanedParagraphs: string[]; removedAdIndices: number[]; suggestedRules: ReplaceRule[]; summary: string }>;
  analyzeStoryboard(paragraphs: string[]): Promise<StoryboardSegment[]>;
  getCreationCards(): Promise<CreationCard[]>;
  saveCreationCard(card: CreationCard): Promise<CreationCard[]>;
  deleteCreationCard(id: string): Promise<CreationCard[]>;
  getCreationResults(): Promise<CreationResult[]>;
  deleteCreationResult(id: string): Promise<CreationResult[]>;
  composeCreationPrompt(cards: CreationCard[]): Promise<string>;
  generateCreationImage(params: { prompt: string; providerId?: string; size?: string; bookUrl?: string; chapterIndex?: number; paragraphIndex?: number }): Promise<CreationResult>;
  generateCreationVideo(params: { prompt: string; apiKey?: string; model?: string; imageUrl?: string }): Promise<CreationResult>;

  // RSS, Homepage, ReadRecord
  getRssSources(): Promise<RssSource[]>;
  saveRssSources(sources: RssSource[]): Promise<RssSource[]>;
  deleteRssSource(sourceUrl: string): Promise<RssSource[]>;
  fetchRssArticles(sourceUrl: string): Promise<RssArticle[]>;
  getRssStars(): Promise<RssArticle[]>;
  toggleRssStar(article: RssArticle): Promise<RssArticle[]>;
  getHomepageSets(): Promise<HomepageCustomSet[]>;
  saveHomepageSets(sets: HomepageCustomSet[]): Promise<HomepageCustomSet[]>;
  getReadRecords(): Promise<{ records: ReadRecord[]; daily: ReadRecordDaily[] }>;
  addReadTime(bookName: string, bookAuthor: string, deltaMs: number, wordsRead?: number, chaptersDelta?: number): Promise<void>;

  // Backup, WebDAV & Phone Sync
  exportBackupZip(destPath: string): Promise<{ filePath: string; size: number }>;
  restoreBackupZip(filePath: string): Promise<{ summary: string }>;
  webdavUploadBackup(): Promise<{ fileName: string; url: string }>;
  webdavListBackups(): Promise<string[]>;
  webdavRestoreBackup(fileName: string): Promise<{ summary: string }>;
  syncBookProgressToWebDav(bookUrl: string): Promise<{ uploaded: boolean }>;
  pullBookProgressFromWebDav(bookUrl: string): Promise<{ found: boolean; durChapterIndex?: number; durChapterPos?: number; durChapterTime?: number }>;
  syncFromPhoneWebService(phoneUrl: string): Promise<{ booksImported: number; sourcesImported: number }>;

  // Auto Updater
  getUpdateState(): Promise<UpdateStateDto>;
  checkForUpdates(manual?: boolean): Promise<UpdateStateDto>;
  downloadUpdate(): Promise<UpdateStateDto>;
  quitAndInstallUpdate(): Promise<void>;
  onUpdateState(cb: (state: UpdateStateDto) => void): () => void;
}
