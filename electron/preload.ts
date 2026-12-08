import { contextBridge, ipcRenderer } from 'electron';
import type {
  AiStreamChunkEvent,
  LegadoApi,
  SourceShowBrowserEvent,
  UpdateStateDto,
  WindowStateDto,
} from '../shared/ipcApi';

const api: LegadoApi = {
  // Window & App
  windowMinimize: () => ipcRenderer.invoke('win:minimize'),
  windowMaximize: () => ipcRenderer.invoke('win:maximize'),
  windowToggleFullscreen: (force) => ipcRenderer.invoke('win:fullscreen', force),
  getWindowState: () => ipcRenderer.invoke('win:state'),
  onWindowStateChange: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: WindowStateDto) => cb(data);
    ipcRenderer.on('win:state-changed', listener);
    return () => ipcRenderer.removeListener('win:state-changed', listener);
  },
  windowClose: () => ipcRenderer.invoke('win:close'),
  windowHide: () => ipcRenderer.invoke('win:hide'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('win:always-on-top', flag),
  setWindowOpacity: (opacity) => ipcRenderer.invoke('win:opacity', opacity),
  setKeepScreenOn: (flag) => ipcRenderer.invoke('win:keep-screen-on', flag),
  setMiniMode: (flag) => ipcRenderer.invoke('win:mini-mode', flag),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getLogs: () => ipcRenderer.invoke('app:logs'),
  clearLogs: () => ipcRenderer.invoke('app:logs-clear'),

  // Dialogs
  pickFiles: (opts) => ipcRenderer.invoke('dialog:pick-files', opts),
  pickSaveFile: (opts) => ipcRenderer.invoke('dialog:pick-save', opts),

  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),

  // Bookshelf
  getBooks: () => ipcRenderer.invoke('books:list'),
  saveBook: (book) => ipcRenderer.invoke('books:save', book),
  deleteBook: (bookUrl) => ipcRenderer.invoke('books:delete', bookUrl),
  importLocalBooks: (filePaths) => ipcRenderer.invoke('books:import-local', filePaths),
  getBookGroups: () => ipcRenderer.invoke('groups:list'),
  saveBookGroup: (group) => ipcRenderer.invoke('groups:save', group),
  deleteBookGroup: (groupId) => ipcRenderer.invoke('groups:delete', groupId),
  getCollections: () => ipcRenderer.invoke('collections:list'),
  saveCollection: (col) => ipcRenderer.invoke('collections:save', col),
  deleteCollection: (id) => ipcRenderer.invoke('collections:delete', id),
  moveBooksToCollection: (bookUrls, targetId) =>
    ipcRenderer.invoke('collections:move-books', bookUrls, targetId),
  getShortcuts: () => ipcRenderer.invoke('shortcuts:list'),
  createShortcut: (bookUrl, colId, groupId) =>
    ipcRenderer.invoke('shortcuts:create', bookUrl, colId, groupId),
  deleteShortcut: (id) => ipcRenderer.invoke('shortcuts:delete', id),

  // Chapters & Reading
  getChapters: (bookUrl) => ipcRenderer.invoke('chapters:list', bookUrl),
  refreshChapters: (bookUrl) => ipcRenderer.invoke('chapters:refresh', bookUrl),
  fetchBookInfo: (bookUrl) => ipcRenderer.invoke('books:fetch-info', bookUrl),
  getChapterContent: (bookUrl, index, force, silent) =>
    ipcRenderer.invoke('chapters:content', bookUrl, index, force, silent),
  getCachedChapterIndices: (bookUrl) => ipcRenderer.invoke('chapters:cached-indices', bookUrl),
  cacheChaptersBatch: (bookUrl, start, end) =>
    ipcRenderer.invoke('chapters:cache-batch', bookUrl, start, end),
  searchInBook: (bookUrl, query, opts) =>
    ipcRenderer.invoke('books:search-content', bookUrl, query, opts),
  exportBookFile: (bookUrl, destPath, format) =>
    ipcRenderer.invoke('books:export', bookUrl, destPath, format),
  importBookArchiveZip: (zipPath) => ipcRenderer.invoke('books:import-archive', zipPath),
  debugBookSource: (sourceUrl, keyword) =>
    ipcRenderer.invoke('sources:debug', sourceUrl, keyword),
  exportBookSourcesJson: (destPath) => ipcRenderer.invoke('sources:export-json', destPath),

  // Book Sources
  getBookSources: () => ipcRenderer.invoke('sources:list'),
  saveBookSources: (sources) => ipcRenderer.invoke('sources:save', sources),
  deleteBookSources: (urls) => ipcRenderer.invoke('sources:delete', urls),
  importSourcesFromUrl: (url) => ipcRenderer.invoke('sources:import-url', url),
  importSourcesFromFile: (filePath) => ipcRenderer.invoke('sources:import-file', filePath),
  searchBooks: (keyword, opts) => ipcRenderer.invoke('sources:search', keyword, opts),
  getExploreCategories: (sourceUrl) => ipcRenderer.invoke('sources:explore-cats', sourceUrl),
  fetchExploreBooks: (sourceUrl, exploreUrl, page) =>
    ipcRenderer.invoke('sources:explore-books', sourceUrl, exploreUrl, page),
  openSourceLoginBrowser: (url, title) => ipcRenderer.invoke('sources:login-browser', url, title),
  resolveSourceLoginUi: (sourceUrl) => ipcRenderer.invoke('sources:login-ui', sourceUrl),
  runSourceLoginAction: (sourceUrl, actionJs, formValues, saveLoginInfo = true) =>
    ipcRenderer.invoke('sources:login-action', sourceUrl, actionJs, formValues, saveLoginInfo),
  runSourceContentAction: (sourceUrl, actionJs, ctx) =>
    ipcRenderer.invoke('sources:content-action', sourceUrl, actionJs, ctx),
  submitSourceLogin: (sourceUrl, formValues) =>
    ipcRenderer.invoke('sources:login-submit', sourceUrl, formValues),
  clearSourceLoginHeader: (sourceUrl) => ipcRenderer.invoke('sources:login-clear-header', sourceUrl),
  saveSourceVariable: (sourceUrl, value) => ipcRenderer.invoke('sources:save-var', sourceUrl, value),
  onSourceToast: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: { message: string; long: boolean }) =>
      cb(data);
    ipcRenderer.on('source:toast', listener);
    return () => ipcRenderer.removeListener('source:toast', listener);
  },
  onSourceShowBrowser: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: SourceShowBrowserEvent) => cb(data);
    ipcRenderer.on('source:show-browser', listener);
    return () => ipcRenderer.removeListener('source:show-browser', listener);
  },
  fuseAudioAndTextBooks: (audioUrl, textUrl) =>
    ipcRenderer.invoke('sources:fuse', audioUrl, textUrl),
  clearAudioTextFusion: (audioUrl) => ipcRenderer.invoke('sources:fuse-clear', audioUrl),
  getSearchHistory: () => ipcRenderer.invoke('search:history'),
  addSearchHistory: (keyword) => ipcRenderer.invoke('search:history-add', keyword),
  clearSearchHistory: () => ipcRenderer.invoke('search:history-clear'),

  // Rules, Bookmarks, Highlights, Illustrations
  getReplaceRules: () => ipcRenderer.invoke('replace:list'),
  saveReplaceRules: (rules) => ipcRenderer.invoke('replace:save', rules),
  deleteReplaceRule: (id) => ipcRenderer.invoke('replace:delete', id),
  getBookmarks: (bookUrl) => ipcRenderer.invoke('bookmarks:list', bookUrl),
  saveBookmark: (bm) => ipcRenderer.invoke('bookmarks:save', bm),
  deleteBookmark: (time) => ipcRenderer.invoke('bookmarks:delete', time),
  getHighlightRules: () => ipcRenderer.invoke('highlights:list'),
  saveHighlightRule: (rule) => ipcRenderer.invoke('highlights:save', rule),
  deleteHighlightRule: (id) => ipcRenderer.invoke('highlights:delete', id),
  getIllustrations: (bookUrl, chapterIndex) =>
    ipcRenderer.invoke('illustrations:list', bookUrl, chapterIndex),
  saveIllustration: (ill) => ipcRenderer.invoke('illustrations:save', ill),
  deleteIllustration: (id) => ipcRenderer.invoke('illustrations:delete', id),

  // Reviews
  fetchReviews: (bookUrl, chapterIndex, bubble, force) =>
    ipcRenderer.invoke('reviews:fetch', bookUrl, chapterIndex, bubble, force),
  submitPendingReview: (input) => ipcRenderer.invoke('reviews:submit', input),
  getPendingReviews: (bookUrl) => ipcRenderer.invoke('reviews:pending-list', bookUrl),
  deletePendingReview: (id) => ipcRenderer.invoke('reviews:pending-delete', id),

  // TTS
  getBuiltinTtsVoices: () => ipcRenderer.invoke('tts:voices'),
  getHttpTts: () => ipcRenderer.invoke('tts:http-list'),
  saveHttpTts: (items) => ipcRenderer.invoke('tts:http-save', items),
  deleteHttpTts: (id) => ipcRenderer.invoke('tts:http-delete', id),
  getTtsScriptEngines: () => ipcRenderer.invoke('tts:script-list'),
  saveTtsScriptEngine: (engine) => ipcRenderer.invoke('tts:script-save', engine),
  deleteTtsScriptEngine: (id) => ipcRenderer.invoke('tts:script-delete', id),
  importTtsScriptText: (text) => ipcRenderer.invoke('tts:script-import', text),
  restoreBuiltinTtsScripts: () => ipcRenderer.invoke('tts:script-restore'),
  getTtsScriptOptions: (engineId) => ipcRenderer.invoke('tts:script-options', engineId),
  fetchTtsScriptVoices: (engineId, forceRefresh) =>
    ipcRenderer.invoke('tts:script-voices', engineId, forceRefresh),
  getTtsVoiceBindings: (bookUrl) => ipcRenderer.invoke('tts:bindings-list', bookUrl),
  saveTtsVoiceBinding: (binding) => ipcRenderer.invoke('tts:bindings-save', binding),
  deleteTtsVoiceBinding: (id) => ipcRenderer.invoke('tts:bindings-delete', id),
  synthesizeTts: (opts) => ipcRenderer.invoke('tts:synthesize', opts),
  resolveVoiceForSegment: (bookUrl, segment, fallbackEngine, fallbackVoiceId, fallbackScriptEngineId) =>
    ipcRenderer.invoke('tts:resolve-segment', bookUrl, segment, fallbackEngine, fallbackVoiceId, fallbackScriptEngineId),

  // Cache Manager
  getAllCacheStats: () => ipcRenderer.invoke('cache:stats'),
  cacheChapterTtsAudio: (bookUrl, start, end) =>
    ipcRenderer.invoke('cache:tts', bookUrl, start, end),
  cacheChapterReviews: (bookUrl, start, end) =>
    ipcRenderer.invoke('cache:reviews', bookUrl, start, end),
  clearBookCache: (bookUrl, scope) => ipcRenderer.invoke('cache:clear', bookUrl, scope),

  // Local Web Server
  getWebServerStatus: () => ipcRenderer.invoke('web:status'),
  startWebServer: (port) => ipcRenderer.invoke('web:start', port),
  stopWebServer: () => ipcRenderer.invoke('web:stop'),

  // AI Suite
  getAiProviders: () => ipcRenderer.invoke('ai:providers-list'),
  saveAiProviders: (providers) => ipcRenderer.invoke('ai:providers-save', providers),
  getAiCreationProviders: () => ipcRenderer.invoke('ai:creation-providers-list'),
  saveAiCreationProviders: (providers) => ipcRenderer.invoke('ai:creation-providers-save', providers),
  getAiSessions: () => ipcRenderer.invoke('ai:sessions-list'),
  saveAiSession: (session) => ipcRenderer.invoke('ai:sessions-save', session),
  deleteAiSession: (id) => ipcRenderer.invoke('ai:sessions-delete', id),
  streamAiChat: (req) => ipcRenderer.invoke('ai:chat-stream', req),
  onAiStreamChunk: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: AiStreamChunkEvent) => cb(data);
    ipcRenderer.on('ai:stream-chunk', listener);
    return () => ipcRenderer.removeListener('ai:stream-chunk', listener);
  },
  purifyChapterWithAi: (bookName, paragraphs, cfg) =>
    ipcRenderer.invoke('ai:purify', bookName, paragraphs, cfg),
  analyzeStoryboard: (paragraphs) => ipcRenderer.invoke('ai:storyboard', paragraphs),
  getCreationCards: () => ipcRenderer.invoke('ai:cards-list'),
  saveCreationCard: (card) => ipcRenderer.invoke('ai:cards-save', card),
  deleteCreationCard: (id) => ipcRenderer.invoke('ai:cards-delete', id),
  getCreationResults: () => ipcRenderer.invoke('ai:results-list'),
  deleteCreationResult: (id) => ipcRenderer.invoke('ai:results-delete', id),
  composeCreationPrompt: (cards) => ipcRenderer.invoke('ai:compose-prompt', cards),
  generateCreationImage: (params) => ipcRenderer.invoke('ai:generate-image', params),
  generateCreationVideo: (params) => ipcRenderer.invoke('ai:generate-video', params),

  // RSS, Homepage, ReadRecord
  getRssSources: () => ipcRenderer.invoke('rss:sources-list'),
  saveRssSources: (sources) => ipcRenderer.invoke('rss:sources-save', sources),
  deleteRssSource: (sourceUrl) => ipcRenderer.invoke('rss:sources-delete', sourceUrl),
  fetchRssArticles: (sourceUrl) => ipcRenderer.invoke('rss:fetch', sourceUrl),
  getRssStars: () => ipcRenderer.invoke('rss:stars-list'),
  toggleRssStar: (article) => ipcRenderer.invoke('rss:stars-toggle', article),
  getHomepageSets: () => ipcRenderer.invoke('homepage:sets-list'),
  saveHomepageSets: (sets) => ipcRenderer.invoke('homepage:sets-save', sets),
  getReadRecords: () => ipcRenderer.invoke('record:list'),
  addReadTime: (bookName, author, deltaMs, words, chapters) =>
    ipcRenderer.invoke('record:add', bookName, author, deltaMs, words, chapters),

  // Backup & WebDAV & Phone Sync
  exportBackupZip: (destPath) => ipcRenderer.invoke('backup:export-zip', destPath),
  restoreBackupZip: (filePath) => ipcRenderer.invoke('backup:restore-zip', filePath),
  webdavUploadBackup: () => ipcRenderer.invoke('webdav:upload-backup'),
  webdavListBackups: () => ipcRenderer.invoke('webdav:list-backups'),
  webdavRestoreBackup: (fileName) => ipcRenderer.invoke('webdav:restore-backup', fileName),
  syncBookProgressToWebDav: (bookUrl) => ipcRenderer.invoke('webdav:sync-progress', bookUrl),
  pullBookProgressFromWebDav: (bookUrl) => ipcRenderer.invoke('webdav:pull-progress', bookUrl),
  syncFromPhoneWebService: (phoneUrl) => ipcRenderer.invoke('sync:phone', phoneUrl),

  // Updater
  getUpdateState: () => ipcRenderer.invoke('updater:state'),
  checkForUpdates: (manual) => ipcRenderer.invoke('updater:check', manual),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  quitAndInstallUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdateState: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, data: UpdateStateDto) => cb(data);
    ipcRenderer.on('updater:state', listener);
    return () => ipcRenderer.removeListener('updater:state', listener);
  },
};

contextBridge.exposeInMainWorld('__legadoRaw', api);
