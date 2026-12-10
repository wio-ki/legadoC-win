import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getBookGroupIds,
  withBookGroupIds,
  type AiChatSession,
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
  ReviewSnapshot,
  RssArticle,
  RssSource,
  TtsScriptEngine,
} from '../shared/types';
import {
  BUILTIN_GROUPS,
  DEFAULT_AI_PROVIDERS,
  DEFAULT_CREATION_PROVIDERS,
  DEFAULT_HOMEPAGE_SETS,
  DEFAULT_SETTINGS,
} from '../shared/defaults';
import log from './logger';

export interface DatabaseSnapshot {
  books: Book[];
  bookSources: BookSource[];
  bookGroups: BookGroup[];
  collections: BookCollection[];
  shortcuts: BookShortcut[];
  replaceRules: ReplaceRule[];
  bookmarks: Bookmark[];
  highlightRules: HighlightRule[];
  illustrations: BookIllustration[];
  httpTts: HttpTTS[];
  ttsScriptEngines: TtsScriptEngine[];
  deletedTtsScriptIds: string[];
  ttsVoiceBindings: BookTtsVoiceBinding[];
  rssSources: RssSource[];
  rssStars: RssArticle[];
  readRecords: ReadRecord[];
  readRecordDaily: ReadRecordDaily[];
  homepageSets: HomepageCustomSet[];
  aiProviders: AiProviderConfig[];
  aiCreationProviders: AiCreationProviderConfig[];
  aiSessions: AiChatSession[];
  creationCards: CreationCard[];
  creationResults: CreationResult[];
  pendingReviews: PendingReviewComment[];
  searchHistory: string[];
  sourceVariables: Record<string, string>;
  sourceLoginInfo: Record<string, string>;
  sourceLoginHeader: Record<string, string>;
  sourceCookies: Record<string, string>;
  settings: AppSettings;
}

function md5Hex(text: string): string {
  return crypto.createHash('md5').update(text).digest('hex');
}

function atomicWriteJson(filePath: string, data: unknown) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch (e) {
    log.error(`[store] Failed reading ${filePath}:`, e);
    return fallback;
  }
}

export class LegadoStore {
  public readonly baseDir: string;
  public readonly dataDir: string;
  public readonly chaptersDir: string;
  public readonly cacheDir: string;
  public readonly reviewsDir: string;
  public readonly mediaDir: string;
  public readonly deviceId: string;

  private db: DatabaseSnapshot;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
    this.dataDir = path.join(baseDir, 'data');
    this.chaptersDir = path.join(baseDir, 'chapters');
    this.cacheDir = path.join(baseDir, 'cache');
    this.reviewsDir = path.join(baseDir, 'reviews');
    this.mediaDir = path.join(baseDir, 'media');
    for (const d of [
      this.dataDir,
      this.chaptersDir,
      this.cacheDir,
      this.reviewsDir,
      this.mediaDir,
    ]) {
      fs.mkdirSync(d, { recursive: true });
    }
    this.deviceId = this.loadOrCreateDeviceId();
    this.db = this.loadAll();
  }

  private loadOrCreateDeviceId(): string {
    const p = path.join(this.dataDir, 'device_id.txt');
    if (fs.existsSync(p)) {
      const id = fs.readFileSync(p, 'utf8').trim();
      if (id) return id;
    }
    const id = `win-${crypto.randomBytes(6).toString('hex')}`;
    fs.writeFileSync(p, id, 'utf8');
    return id;
  }

  private tablePath(name: string): string {
    return path.join(this.dataDir, `${name}.json`);
  }

  private loadAll(): DatabaseSnapshot {
    const rawSettings = readJsonSafe<Partial<AppSettings>>(this.tablePath('settings'), {});
    const settings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...rawSettings,
      aiPurify: { ...DEFAULT_SETTINGS.aiPurify, ...(rawSettings.aiPurify || {}) },
    };
    if ((settings.autoReadMode as string) !== 'timed') {
      settings.autoReadMode = 'scroll';
    }
    if (!Number.isFinite(settings.autoReadSpeed) || settings.autoReadSpeed < 1 || settings.autoReadSpeed > 120) {
      settings.autoReadSpeed = 10;
    }
    // 1:1 对齐 ReadView.kt: isScroll = (pageAnim == scroll)，避免旧版本 settings.json 的 pageMode='scroll' 覆盖新默认左右翻页
    if (!rawSettings.pageAnim) {
      settings.pageAnim = 'cover';
    }
    settings.pageMode =
      settings.pageAnim === 'scroll'
        ? 'scroll'
        : settings.doublePageHorizontal
          ? 'double'
          : 'paged';

    const rawGroups = readJsonSafe<BookGroup[]>(this.tablePath('bookGroups'), []);
    const mergedGroups = [...BUILTIN_GROUPS];
    for (const g of rawGroups) {
      const idx = mergedGroups.findIndex((x) => x.groupId === g.groupId);
      if (idx >= 0) mergedGroups[idx] = { ...mergedGroups[idx], ...g };
      else mergedGroups.push(g);
    }

    const aiProviders = readJsonSafe<AiProviderConfig[]>(
      this.tablePath('aiProviders'),
      DEFAULT_AI_PROVIDERS,
    );
    const aiCreationProviders = readJsonSafe<AiCreationProviderConfig[]>(
      this.tablePath('aiCreationProviders'),
      DEFAULT_CREATION_PROVIDERS,
    );

    return {
      books: readJsonSafe<Book[]>(this.tablePath('books'), []),
      bookSources: readJsonSafe<BookSource[]>(this.tablePath('bookSources'), []),
      bookGroups: mergedGroups,
      collections: readJsonSafe<BookCollection[]>(this.tablePath('collections'), []),
      shortcuts: readJsonSafe<BookShortcut[]>(this.tablePath('shortcuts'), []),
      replaceRules: readJsonSafe<ReplaceRule[]>(this.tablePath('replaceRules'), []),
      bookmarks: readJsonSafe<Bookmark[]>(this.tablePath('bookmarks'), []),
      highlightRules: readJsonSafe<HighlightRule[]>(this.tablePath('highlightRules'), []),
      illustrations: readJsonSafe<BookIllustration[]>(this.tablePath('illustrations'), []),
      httpTts: readJsonSafe<HttpTTS[]>(this.tablePath('httpTts'), []),
      ttsScriptEngines: readJsonSafe<TtsScriptEngine[]>(this.tablePath('ttsScriptEngines'), []),
      deletedTtsScriptIds: readJsonSafe<string[]>(this.tablePath('deletedTtsScriptIds'), []),
      ttsVoiceBindings: readJsonSafe<BookTtsVoiceBinding[]>(
        this.tablePath('ttsVoiceBindings'),
        [],
      ),
      rssSources: readJsonSafe<RssSource[]>(this.tablePath('rssSources'), []),
      rssStars: readJsonSafe<RssArticle[]>(this.tablePath('rssStars'), []),
      readRecords: readJsonSafe<ReadRecord[]>(this.tablePath('readRecords'), []),
      readRecordDaily: readJsonSafe<ReadRecordDaily[]>(this.tablePath('readRecordDaily'), []),
      homepageSets: readJsonSafe<HomepageCustomSet[]>(
        this.tablePath('homepageSets'),
        DEFAULT_HOMEPAGE_SETS,
      ),
      aiProviders: aiProviders.length > 0 ? aiProviders : DEFAULT_AI_PROVIDERS,
      aiCreationProviders:
        aiCreationProviders.length > 0 ? aiCreationProviders : DEFAULT_CREATION_PROVIDERS,
      aiSessions: readJsonSafe<AiChatSession[]>(this.tablePath('aiSessions'), []),
      creationCards: readJsonSafe<CreationCard[]>(this.tablePath('creationCards'), []),
      creationResults: readJsonSafe<CreationResult[]>(this.tablePath('creationResults'), []),
      pendingReviews: readJsonSafe<PendingReviewComment[]>(this.tablePath('pendingReviews'), []),
      searchHistory: readJsonSafe<string[]>(this.tablePath('searchHistory'), []),
      sourceVariables: readJsonSafe<Record<string, string>>(this.tablePath('sourceVariables'), {}),
      sourceLoginInfo: readJsonSafe<Record<string, string>>(this.tablePath('sourceLoginInfo'), {}),
      sourceLoginHeader: readJsonSafe<Record<string, string>>(this.tablePath('sourceLoginHeader'), {}),
      sourceCookies: readJsonSafe<Record<string, string>>(this.tablePath('sourceCookies'), {}),
      settings,
    };
  }

  private saveTable<K extends keyof DatabaseSnapshot>(key: K) {
    atomicWriteJson(this.tablePath(key), this.db[key]);
  }

  // ==================== Generic Getters / Setters ====================

  getSnapshot(): DatabaseSnapshot {
    return this.db;
  }

  getSettings(): AppSettings {
    return this.db.settings;
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.db.settings = {
      ...this.db.settings,
      ...patch,
      aiPurify: patch.aiPurify
        ? { ...this.db.settings.aiPurify, ...patch.aiPurify }
        : this.db.settings.aiPurify,
    };
    this.saveTable('settings');
    return this.db.settings;
  }

  // ==================== Books & Chapters ====================

  getBooks(): Book[] {
    return this.db.books;
  }

  getBook(bookUrl: string): Book | undefined {
    return this.db.books.find((b) => b.bookUrl === bookUrl);
  }

  saveBook(book: Book): Book {
    const idx = this.db.books.findIndex((b) => b.bookUrl === book.bookUrl);
    if (idx >= 0) {
      this.db.books[idx] = { ...this.db.books[idx], ...book };
    } else {
      this.db.books.unshift(book);
    }
    this.saveTable('books');
    return this.getBook(book.bookUrl)!;
  }

  deleteBook(bookUrl: string) {
    this.db.books = this.db.books.filter((b) => b.bookUrl !== bookUrl);
    for (const c of this.db.collections) {
      c.bookUrls = c.bookUrls.filter((u) => u !== bookUrl);
    }
    this.db.shortcuts = this.db.shortcuts.filter((s) => s.bookUrl !== bookUrl);
    this.saveTable('books');
    this.saveTable('collections');
    this.saveTable('shortcuts');
    // remove cached chapter list & content dir
    const bookDir = this.getBookCacheDir(bookUrl);
    if (fs.existsSync(bookDir)) {
      try {
        fs.rmSync(bookDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  private getBookCacheDir(bookUrl: string): string {
    return path.join(this.chaptersDir, md5Hex(bookUrl));
  }

  getChapters(bookUrl: string): BookChapter[] {
    const p = path.join(this.getBookCacheDir(bookUrl), 'toc.json');
    return readJsonSafe<BookChapter[]>(p, []);
  }

  saveChapters(bookUrl: string, chapters: BookChapter[]) {
    const dir = this.getBookCacheDir(bookUrl);
    fs.mkdirSync(dir, { recursive: true });
    atomicWriteJson(path.join(dir, 'toc.json'), chapters);
  }

  getChapterContent(bookUrl: string, index: number): string | null {
    const p = path.join(this.getBookCacheDir(bookUrl), 'content', `${index}.txt`);
    if (!fs.existsSync(p)) return null;
    try {
      return fs.readFileSync(p, 'utf8');
    } catch {
      return null;
    }
  }

  getChapterContentMtime(bookUrl: string, index: number): number {
    const p = path.join(this.getBookCacheDir(bookUrl), 'content', `${index}.txt`);
    try {
      return fs.statSync(p).mtimeMs;
    } catch {
      return 0;
    }
  }

  saveChapterContent(bookUrl: string, index: number, content: string) {
    const dir = path.join(this.getBookCacheDir(bookUrl), 'content');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${index}.txt`), content, 'utf8');
  }

  getCachedChapterIndices(bookUrl: string): number[] {
    const dir = path.join(this.getBookCacheDir(bookUrl), 'content');
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.txt'))
      .map((f) => parseInt(f.replace('.txt', ''), 10))
      .filter((n) => !Number.isNaN(n))
      .sort((a, b) => a - b);
  }

  // ==================== Book Groups, Nested Collections & Shortcuts ====================

  getBookGroups(): BookGroup[] {
    return this.db.bookGroups;
  }

  /** 防环校验：检查 candidateParentId 是否为 targetGroupId 的自身或后代分组 */
  private isDescendantGroup(targetGroupId: number, candidateParentId?: number | null): boolean {
    let cur = candidateParentId ?? null;
    const visited = new Set<number>();
    while (cur !== null && cur > 0) {
      if (cur === targetGroupId) return true;
      if (visited.has(cur)) return true;
      visited.add(cur);
      const g = this.db.bookGroups.find((x) => x.groupId === cur);
      cur = g?.parentId ?? null;
    }
    return false;
  }

  saveBookGroup(group: BookGroup): BookGroup[] {
    const normalized: BookGroup = {
      ...group,
      parentId: group.parentId && group.parentId > 0 ? group.parentId : null,
    };
    if (normalized.groupId > 0 && this.isDescendantGroup(normalized.groupId, normalized.parentId)) {
      throw new Error('不能将分组移动到自身或其子目录中');
    }
    const idx = this.db.bookGroups.findIndex((g) => g.groupId === normalized.groupId);
    if (idx >= 0) this.db.bookGroups[idx] = normalized;
    else this.db.bookGroups.push(normalized);
    this.saveTable('bookGroups');
    return this.db.bookGroups;
  }

  deleteBookGroup(groupId: number): BookGroup[] {
    if (groupId < 0) return this.db.bookGroups;
    const target = this.db.bookGroups.find((g) => g.groupId === groupId);
    const parentId = target?.parentId && target.parentId > 0 ? target.parentId : null;
    this.db.bookGroups = this.db.bookGroups
      .filter((g) => g.groupId !== groupId)
      .map((g) => (g.parentId === groupId ? { ...g, parentId } : g));
    for (let i = 0; i < this.db.books.length; i++) {
      const b = this.db.books[i];
      const ids = getBookGroupIds(b);
      if (ids.includes(groupId)) {
        const nextIds = ids.filter((id) => id !== groupId);
        if (parentId && parentId > 0 && !nextIds.includes(parentId)) {
          nextIds.push(parentId);
        }
        this.db.books[i] = withBookGroupIds(b, nextIds);
      }
    }
    this.saveTable('bookGroups');
    this.saveTable('books');
    return this.db.bookGroups;
  }

  getCollections(): BookCollection[] {
    return this.db.collections;
  }

  /** 防环校验：检查 candidateParentId 是否是 targetId 的后代 */
  private isDescendantCollection(targetId: string, candidateParentId: string | null): boolean {
    let cur = candidateParentId;
    const visited = new Set<string>();
    while (cur) {
      if (cur === targetId) return true;
      if (visited.has(cur)) return true;
      visited.add(cur);
      const col = this.db.collections.find((c) => c.id === cur);
      cur = col?.parentId ?? null;
    }
    return false;
  }

  saveCollection(col: BookCollection): BookCollection[] {
    if (col.parentId && this.isDescendantCollection(col.id, col.parentId)) {
      throw new Error('无法将合集移动到自身或子合集内');
    }
    const idx = this.db.collections.findIndex((c) => c.id === col.id);
    if (idx >= 0) {
      this.db.collections[idx] = { ...col, updatedAt: Date.now() };
    } else {
      this.db.collections.push({
        ...col,
        createdAt: col.createdAt || Date.now(),
        updatedAt: Date.now(),
      });
    }
    this.saveTable('collections');
    return this.db.collections;
  }

  /** 删除合集并自动释放内部书籍和子合集至上级目录（对齐阅读C行为） */
  deleteCollection(id: string): BookCollection[] {
    const target = this.db.collections.find((c) => c.id === id);
    if (!target) return this.db.collections;
    const parentId = target.parentId;
    // Move child collections up to parentId
    for (const c of this.db.collections) {
      if (c.parentId === id) {
        c.parentId = parentId;
      }
    }
    // If parent is another collection, release books into parent collection
    if (parentId) {
      const parentCol = this.db.collections.find((c) => c.id === parentId);
      if (parentCol) {
        for (const u of target.bookUrls) {
          if (!parentCol.bookUrls.includes(u)) parentCol.bookUrls.push(u);
        }
      }
    }
    this.db.collections = this.db.collections.filter((c) => c.id !== id);
    this.db.shortcuts = this.db.shortcuts.filter((s) => s.collectionId !== id);
    this.saveTable('collections');
    this.saveTable('shortcuts');
    return this.db.collections;
  }

  moveBooksToCollection(bookUrls: string[], targetCollectionId: string | null): BookCollection[] {
    // Remove books from all existing collections first
    for (const col of this.db.collections) {
      col.bookUrls = col.bookUrls.filter((u) => !bookUrls.includes(u));
    }
    if (targetCollectionId) {
      const target = this.db.collections.find((c) => c.id === targetCollectionId);
      if (target) {
        for (const u of bookUrls) {
          if (!target.bookUrls.includes(u)) target.bookUrls.push(u);
        }
        target.updatedAt = Date.now();
      }
    }
    this.saveTable('collections');
    return this.db.collections;
  }

  getShortcuts(): BookShortcut[] {
    return this.db.shortcuts;
  }

  createShortcut(bookUrl: string, collectionId: string | null, groupId = -1): BookShortcut[] {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    this.db.shortcuts.push({
      id,
      bookUrl,
      groupId,
      collectionId,
      order: this.db.shortcuts.length,
      createdAt: Date.now(),
    });
    this.saveTable('shortcuts');
    return this.db.shortcuts;
  }

  deleteShortcut(shortcutId: number): BookShortcut[] {
    this.db.shortcuts = this.db.shortcuts.filter((s) => s.id !== shortcutId);
    this.saveTable('shortcuts');
    return this.db.shortcuts;
  }

  // ==================== Book Sources ====================

  getBookSources(): BookSource[] {
    return this.db.bookSources;
  }

  getBookSource(url: string): BookSource | undefined {
    return this.db.bookSources.find((s) => s.bookSourceUrl === url);
  }

  saveBookSources(sources: BookSource[]): { added: number; updated: number; total: number } {
    let added = 0;
    let updated = 0;
    for (const src of sources) {
      if (!src || !src.bookSourceUrl) continue;
      const normalized: BookSource = {
        ...src,
        bookSourceName: src.bookSourceName || src.bookSourceUrl,
        bookSourceType: Number(src.bookSourceType) || 0,
        customOrder: Number(src.customOrder) || 0,
        enabled: src.enabled !== false,
        enabledExplore: src.enabledExplore !== false,
        enabledCookieJar: src.enabledCookieJar !== false,
        lastUpdateTime: src.lastUpdateTime || Date.now(),
        respondTime: Number(src.respondTime) || 180000,
        weight: Number(src.weight) || 0,
      };
      const idx = this.db.bookSources.findIndex(
        (s) => s.bookSourceUrl === normalized.bookSourceUrl,
      );
      if (idx >= 0) {
        this.db.bookSources[idx] = normalized;
        updated++;
      } else {
        this.db.bookSources.push(normalized);
        added++;
      }
    }
    this.saveTable('bookSources');
    return { added, updated, total: this.db.bookSources.length };
  }

  deleteBookSources(urls: string[]): number {
    const set = new Set(urls);
    const before = this.db.bookSources.length;
    this.db.bookSources = this.db.bookSources.filter((s) => !set.has(s.bookSourceUrl));
    this.saveTable('bookSources');
    return before - this.db.bookSources.length;
  }

  // ==================== Replace Rules, Bookmarks, Highlights, Illustrations ====================

  getReplaceRules(): ReplaceRule[] {
    return this.db.replaceRules;
  }

  saveReplaceRules(rules: ReplaceRule[]): ReplaceRule[] {
    for (const r of rules) {
      const idx = this.db.replaceRules.findIndex((x) => x.id === r.id);
      if (idx >= 0) this.db.replaceRules[idx] = r;
      else this.db.replaceRules.push(r);
    }
    this.saveTable('replaceRules');
    return this.db.replaceRules;
  }

  deleteReplaceRule(id: number): ReplaceRule[] {
    this.db.replaceRules = this.db.replaceRules.filter((r) => r.id !== id);
    this.saveTable('replaceRules');
    return this.db.replaceRules;
  }

  getBookmarks(bookUrl?: string): Bookmark[] {
    return bookUrl
      ? this.db.bookmarks.filter((b) => b.bookUrl === bookUrl)
      : this.db.bookmarks;
  }

  saveBookmark(bm: Bookmark): Bookmark[] {
    const idx = this.db.bookmarks.findIndex((x) => x.time === bm.time);
    if (idx >= 0) this.db.bookmarks[idx] = bm;
    else this.db.bookmarks.unshift(bm);
    this.saveTable('bookmarks');
    return this.getBookmarks(bm.bookUrl);
  }

  deleteBookmark(time: number): Bookmark[] {
    this.db.bookmarks = this.db.bookmarks.filter((b) => b.time !== time);
    this.saveTable('bookmarks');
    return this.db.bookmarks;
  }

  getHighlightRules(): HighlightRule[] {
    return this.db.highlightRules;
  }

  saveHighlightRule(rule: HighlightRule): HighlightRule[] {
    const idx = this.db.highlightRules.findIndex((x) => x.id === rule.id);
    if (idx >= 0) this.db.highlightRules[idx] = rule;
    else this.db.highlightRules.push(rule);
    this.saveTable('highlightRules');
    return this.db.highlightRules;
  }

  deleteHighlightRule(id: string): HighlightRule[] {
    this.db.highlightRules = this.db.highlightRules.filter((x) => x.id !== id);
    this.saveTable('highlightRules');
    return this.db.highlightRules;
  }

  getIllustrations(bookUrl?: string, chapterIndex?: number): BookIllustration[] {
    return this.db.illustrations.filter(
      (i) =>
        (!bookUrl || i.bookUrl === bookUrl) &&
        (chapterIndex === undefined || i.chapterIndex === chapterIndex),
    );
  }

  saveIllustration(ill: BookIllustration): BookIllustration[] {
    const idx = this.db.illustrations.findIndex((x) => x.id === ill.id);
    if (idx >= 0) this.db.illustrations[idx] = ill;
    else this.db.illustrations.push(ill);
    this.saveTable('illustrations');
    return this.getIllustrations(ill.bookUrl, ill.chapterIndex);
  }

  deleteIllustration(id: string): BookIllustration[] {
    this.db.illustrations = this.db.illustrations.filter((x) => x.id !== id);
    this.saveTable('illustrations');
    return this.db.illustrations;
  }

  // ==================== Reviews Offline Snapshots & Pending Ledger ====================

  private reviewSnapshotPath(bookUrl: string, key: string): string {
    const bookHash = md5Hex(bookUrl);
    const keyHash = md5Hex(key).slice(0, 16);
    return path.join(this.reviewsDir, bookHash, `r_${keyHash}.json`);
  }

  getReviewSnapshot(bookUrl: string, key: string): ReviewSnapshot | null {
    const p = this.reviewSnapshotPath(bookUrl, key);
    return readJsonSafe<ReviewSnapshot | null>(p, null);
  }

  saveReviewSnapshot(snapshot: ReviewSnapshot) {
    const p = this.reviewSnapshotPath(snapshot.bookUrl, snapshot.key);
    atomicWriteJson(p, snapshot);
  }

  getPendingReviews(bookUrl?: string): PendingReviewComment[] {
    return bookUrl
      ? this.db.pendingReviews.filter((r) => r.bookUrl === bookUrl)
      : this.db.pendingReviews;
  }

  savePendingReview(item: PendingReviewComment): PendingReviewComment[] {
    const idx = this.db.pendingReviews.findIndex((x) => x.id === item.id);
    if (idx >= 0) this.db.pendingReviews[idx] = item;
    else this.db.pendingReviews.unshift(item);
    this.saveTable('pendingReviews');
    return this.db.pendingReviews;
  }

  deletePendingReview(id: string): PendingReviewComment[] {
    this.db.pendingReviews = this.db.pendingReviews.filter((x) => x.id !== id);
    this.saveTable('pendingReviews');
    return this.db.pendingReviews;
  }

  // ==================== TTS, AI, RSS, Homepage, ReadRecord ====================

  getHttpTts(): HttpTTS[] {
    return this.db.httpTts;
  }

  saveHttpTts(items: HttpTTS[]): HttpTTS[] {
    for (const t of items) {
      const idx = this.db.httpTts.findIndex((x) => x.id === t.id);
      if (idx >= 0) this.db.httpTts[idx] = t;
      else this.db.httpTts.push(t);
    }
    this.saveTable('httpTts');
    return this.db.httpTts;
  }

  deleteHttpTts(id: number): HttpTTS[] {
    this.db.httpTts = this.db.httpTts.filter((x) => x.id !== id);
    this.saveTable('httpTts');
    return this.db.httpTts;
  }

  getSavedTtsScriptEngines(): TtsScriptEngine[] {
    return this.db.ttsScriptEngines;
  }

  getDeletedTtsScriptIds(): string[] {
    return this.db.deletedTtsScriptIds;
  }

  saveTtsScriptEngine(engine: TtsScriptEngine): TtsScriptEngine[] {
    const idx = this.db.ttsScriptEngines.findIndex((x) => x.id === engine.id);
    if (idx >= 0) this.db.ttsScriptEngines[idx] = engine;
    else this.db.ttsScriptEngines.push(engine);
    if (this.db.deletedTtsScriptIds.includes(engine.id)) {
      this.db.deletedTtsScriptIds = this.db.deletedTtsScriptIds.filter((id) => id !== engine.id);
      this.saveTable('deletedTtsScriptIds');
    }
    this.saveTable('ttsScriptEngines');
    return this.db.ttsScriptEngines;
  }

  deleteTtsScriptEngine(id: string): TtsScriptEngine[] {
    this.db.ttsScriptEngines = this.db.ttsScriptEngines.filter((x) => x.id !== id);
    if (!this.db.deletedTtsScriptIds.includes(id)) {
      this.db.deletedTtsScriptIds.push(id);
      this.saveTable('deletedTtsScriptIds');
    }
    this.saveTable('ttsScriptEngines');
    return this.db.ttsScriptEngines;
  }

  clearDeletedTtsScriptIds() {
    this.db.deletedTtsScriptIds = [];
    this.saveTable('deletedTtsScriptIds');
  }

  getTtsVoiceBindings(bookUrl?: string): BookTtsVoiceBinding[] {
    return bookUrl
      ? this.db.ttsVoiceBindings.filter((b) => b.bookUrl === bookUrl)
      : this.db.ttsVoiceBindings;
  }

  saveTtsVoiceBinding(binding: BookTtsVoiceBinding): BookTtsVoiceBinding[] {
    const idx = this.db.ttsVoiceBindings.findIndex(
      (b) =>
        b.bookUrl === binding.bookUrl &&
        b.targetType === binding.targetType &&
        b.targetKey === binding.targetKey,
    );
    if (idx >= 0) this.db.ttsVoiceBindings[idx] = binding;
    else this.db.ttsVoiceBindings.push(binding);
    this.saveTable('ttsVoiceBindings');
    return this.getTtsVoiceBindings(binding.bookUrl);
  }

  deleteTtsVoiceBinding(id: string): BookTtsVoiceBinding[] {
    this.db.ttsVoiceBindings = this.db.ttsVoiceBindings.filter((b) => b.id !== id);
    this.saveTable('ttsVoiceBindings');
    return this.db.ttsVoiceBindings;
  }

  getAiProviders(): AiProviderConfig[] {
    return this.db.aiProviders;
  }

  saveAiProviders(providers: AiProviderConfig[]): AiProviderConfig[] {
    this.db.aiProviders = providers;
    this.saveTable('aiProviders');
    return this.db.aiProviders;
  }

  getAiCreationProviders(): AiCreationProviderConfig[] {
    return this.db.aiCreationProviders;
  }

  saveAiCreationProviders(providers: AiCreationProviderConfig[]): AiCreationProviderConfig[] {
    this.db.aiCreationProviders = providers;
    this.saveTable('aiCreationProviders');
    return this.db.aiCreationProviders;
  }

  getAiSessions(): AiChatSession[] {
    return this.db.aiSessions;
  }

  saveAiSession(session: AiChatSession): AiChatSession[] {
    const idx = this.db.aiSessions.findIndex((s) => s.id === session.id);
    if (idx >= 0) this.db.aiSessions[idx] = session;
    else this.db.aiSessions.unshift(session);
    this.saveTable('aiSessions');
    return this.db.aiSessions;
  }

  deleteAiSession(id: string): AiChatSession[] {
    this.db.aiSessions = this.db.aiSessions.filter((s) => s.id !== id);
    this.saveTable('aiSessions');
    return this.db.aiSessions;
  }

  getCreationCards(): CreationCard[] {
    return this.db.creationCards;
  }

  saveCreationCard(card: CreationCard): CreationCard[] {
    const idx = this.db.creationCards.findIndex((c) => c.id === card.id);
    if (idx >= 0) this.db.creationCards[idx] = card;
    else this.db.creationCards.unshift(card);
    this.saveTable('creationCards');
    return this.db.creationCards;
  }

  deleteCreationCard(id: string): CreationCard[] {
    this.db.creationCards = this.db.creationCards.filter((c) => c.id !== id);
    this.saveTable('creationCards');
    return this.db.creationCards;
  }

  getCreationResults(): CreationResult[] {
    return this.db.creationResults;
  }

  saveCreationResult(res: CreationResult): CreationResult[] {
    this.db.creationResults.unshift(res);
    this.saveTable('creationResults');
    return this.db.creationResults;
  }

  deleteCreationResult(id: string): CreationResult[] {
    this.db.creationResults = this.db.creationResults.filter((r) => r.id !== id);
    this.saveTable('creationResults');
    return this.db.creationResults;
  }

  getRssSources(): RssSource[] {
    return this.db.rssSources;
  }

  saveRssSources(sources: RssSource[]): RssSource[] {
    for (const s of sources) {
      if (!s.sourceUrl) continue;
      const idx = this.db.rssSources.findIndex((x) => x.sourceUrl === s.sourceUrl);
      if (idx >= 0) this.db.rssSources[idx] = s;
      else this.db.rssSources.push(s);
    }
    this.saveTable('rssSources');
    return this.db.rssSources;
  }

  deleteRssSource(sourceUrl: string): RssSource[] {
    this.db.rssSources = this.db.rssSources.filter((s) => s.sourceUrl !== sourceUrl);
    this.saveTable('rssSources');
    return this.db.rssSources;
  }

  getRssStars(): RssArticle[] {
    return this.db.rssStars;
  }

  toggleRssStar(article: RssArticle): RssArticle[] {
    const idx = this.db.rssStars.findIndex((a) => a.link === article.link);
    if (idx >= 0) this.db.rssStars.splice(idx, 1);
    else this.db.rssStars.unshift({ ...article, starred: true });
    this.saveTable('rssStars');
    return this.db.rssStars;
  }

  getHomepageSets(): HomepageCustomSet[] {
    return this.db.homepageSets;
  }

  saveHomepageSets(sets: HomepageCustomSet[]): HomepageCustomSet[] {
    this.db.homepageSets = sets;
    this.saveTable('homepageSets');
    return this.db.homepageSets;
  }

  getReadRecords(): { records: ReadRecord[]; daily: ReadRecordDaily[] } {
    return {
      records: this.db.readRecords,
      daily: this.db.readRecordDaily,
    };
  }

  addReadTime(bookName: string, bookAuthor: string, deltaMs: number, wordsRead = 0, chaptersDelta = 0) {
    if (deltaMs <= 0 && chaptersDelta <= 0) return;
    const now = Date.now();
    const rec = this.db.readRecords.find((r) => r.bookName === bookName);
    if (rec) {
      rec.readTime += deltaMs;
      rec.lastRead = now;
      rec.wordsRead = (rec.wordsRead || 0) + wordsRead;
      if (bookAuthor) rec.bookAuthor = bookAuthor;
    } else {
      this.db.readRecords.push({
        deviceId: this.deviceId,
        bookName,
        bookAuthor,
        readTime: deltaMs,
        lastRead: now,
        wordsRead,
      });
    }
    const today = new Date().toISOString().slice(0, 10);
    const day = this.db.readRecordDaily.find((d) => d.date === today);
    if (day) {
      day.readTime += deltaMs;
      day.wordsRead += wordsRead;
      day.chaptersRead += chaptersDelta;
    } else {
      this.db.readRecordDaily.push({
        date: today,
        readTime: deltaMs,
        chaptersRead: chaptersDelta,
        wordsRead,
      });
    }
    this.saveTable('readRecords');
    this.saveTable('readRecordDaily');
  }

  getSearchHistory(): string[] {
    return this.db.searchHistory;
  }

  addSearchHistory(keyword: string): string[] {
    const k = keyword.trim();
    if (!k) return this.db.searchHistory;
    this.db.searchHistory = [k, ...this.db.searchHistory.filter((x) => x !== k)].slice(0, 30);
    this.saveTable('searchHistory');
    return this.db.searchHistory;
  }

  clearSearchHistory(): string[] {
    this.db.searchHistory = [];
    this.saveTable('searchHistory');
    return [];
  }

  // ==================== KV Cache & Cookies for BookSource Engine ====================

  getEngineCache(key: string): string | null {
    const p = path.join(this.cacheDir, `kv_${md5Hex(key)}.json`);
    const item = readJsonSafe<{ value: string; expireAt?: number } | null>(p, null);
    if (!item) return null;
    if (item.expireAt && item.expireAt < Date.now()) return null;
    return item.value;
  }

  putEngineCache(key: string, value: string, saveTimeSec = 0) {
    const p = path.join(this.cacheDir, `kv_${md5Hex(key)}.json`);
    atomicWriteJson(p, {
      value,
      expireAt: saveTimeSec > 0 ? Date.now() + saveTimeSec * 1000 : undefined,
    });
  }

  deleteEngineCache(key: string) {
    const p = path.join(this.cacheDir, `kv_${md5Hex(key)}.json`);
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
  }

  // ==================== Source Variables / LoginInfo / LoginHeader / Cookies ====================

  getSourceVariable(sourceKey: string): string {
    return this.db.sourceVariables[sourceKey] || '';
  }

  setSourceVariable(sourceKey: string, val: string) {
    if (!val) delete this.db.sourceVariables[sourceKey];
    else this.db.sourceVariables[sourceKey] = val;
    this.saveTable('sourceVariables');
  }

  getSourceLoginInfo(sourceKey: string): string {
    return this.db.sourceLoginInfo[sourceKey] || '';
  }

  putSourceLoginInfo(sourceKey: string, jsonStr: string) {
    if (!jsonStr) delete this.db.sourceLoginInfo[sourceKey];
    else this.db.sourceLoginInfo[sourceKey] = jsonStr;
    this.saveTable('sourceLoginInfo');
  }

  removeSourceLoginInfo(sourceKey: string) {
    delete this.db.sourceLoginInfo[sourceKey];
    this.saveTable('sourceLoginInfo');
  }

  getSourceLoginHeader(sourceKey: string): string {
    return this.db.sourceLoginHeader[sourceKey] || '';
  }

  putSourceLoginHeader(sourceKey: string, headerStr: string) {
    if (!headerStr) delete this.db.sourceLoginHeader[sourceKey];
    else this.db.sourceLoginHeader[sourceKey] = headerStr;
    this.saveTable('sourceLoginHeader');
  }

  removeSourceLoginHeader(sourceKey: string) {
    delete this.db.sourceLoginHeader[sourceKey];
    this.saveTable('sourceLoginHeader');
  }

  private normalizeCookieHost(urlOrHost: string): string {
    const raw = (urlOrHost || '').trim();
    if (!raw) return '';
    try {
      const u = raw.includes('://') ? new URL(raw) : new URL(`https://${raw}`);
      return u.hostname.toLowerCase();
    } catch {
      return raw.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
    }
  }

  getSourceCookie(urlOrHost: string): string {
    const host = this.normalizeCookieHost(urlOrHost);
    if (!host) return '';
    if (this.db.sourceCookies[host]) return this.db.sourceCookies[host];
    // Match parent domain (e.g. fanqienovel.com matches www.fanqienovel.com)
    for (const [k, v] of Object.entries(this.db.sourceCookies)) {
      if (host === k || host.endsWith(`.${k}`) || k.endsWith(`.${host}`)) {
        return v;
      }
    }
    return '';
  }

  setSourceCookie(urlOrHost: string, cookieStr: string) {
    const host = this.normalizeCookieHost(urlOrHost);
    if (!host) return;
    const existing = this.db.sourceCookies[host] || '';
    const map = new Map<string, string>();
    for (const src of [existing, cookieStr]) {
      for (const pair of src.split(';')) {
        const trimmed = pair.trim();
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const k = trimmed.slice(0, eq).trim();
        const v = trimmed.slice(eq + 1).trim();
        if (/^(path|domain|expires|max-age|samesite|secure|httponly)$/i.test(k)) continue;
        map.set(k, v);
      }
    }
    this.db.sourceCookies[host] = Array.from(map.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    this.saveTable('sourceCookies');
  }

  removeSourceCookie(urlOrHost: string) {
    const host = this.normalizeCookieHost(urlOrHost);
    if (!host) return;
    for (const k of Object.keys(this.db.sourceCookies)) {
      if (k === host || k.endsWith(`.${host}`) || host.endsWith(`.${k}`)) {
        delete this.db.sourceCookies[k];
      }
    }
    this.saveTable('sourceCookies');
  }

  saveMediaFile(buffer: Buffer, ext: string): string {
    const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 20);
    const filename = `${hash}.${ext.replace(/^\./, '')}`;
    const target = path.join(this.mediaDir, filename);
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, buffer);
    }
    return target;
  }

  /** 批量替换整个数据库表（用于备份恢复） */
  replaceTablesFromBackup(partial: Partial<DatabaseSnapshot>) {
    if (partial.books) {
      // 按 (name, author, mediaType) 身份收敛合并，对齐阅读C 2026-10-08 恢复规则
      for (const incoming of partial.books) {
        const existIdx = this.db.books.findIndex(
          (b) =>
            b.bookUrl === incoming.bookUrl ||
            (b.name === incoming.name &&
              b.author === incoming.author &&
              b.mediaType === incoming.mediaType),
        );
        if (existIdx >= 0) {
          this.db.books[existIdx] = { ...this.db.books[existIdx], ...incoming };
        } else {
          this.db.books.push(incoming);
        }
      }
      this.saveTable('books');
    }
    if (partial.bookSources) this.saveBookSources(partial.bookSources);
    if (partial.bookGroups) {
      for (const g of partial.bookGroups) this.saveBookGroup(g);
    }
    if (partial.collections) {
      this.db.collections = partial.collections;
      this.saveTable('collections');
    }
    if (partial.replaceRules) this.saveReplaceRules(partial.replaceRules);
    if (partial.bookmarks) {
      for (const bm of partial.bookmarks) this.saveBookmark(bm);
    }
    if (partial.highlightRules) {
      this.db.highlightRules = partial.highlightRules;
      this.saveTable('highlightRules');
    }
    if (partial.httpTts) this.saveHttpTts(partial.httpTts);
    if (partial.rssSources) this.saveRssSources(partial.rssSources);
    if (partial.readRecords) {
      this.db.readRecords = partial.readRecords;
      this.saveTable('readRecords');
    }
    if (partial.readRecordDaily) {
      this.db.readRecordDaily = partial.readRecordDaily;
      this.saveTable('readRecordDaily');
    }
    if (partial.illustrations) {
      this.db.illustrations = partial.illustrations;
      this.saveTable('illustrations');
    }
    if (partial.homepageSets) {
      this.db.homepageSets = partial.homepageSets;
      this.saveTable('homepageSets');
    }
  }
}
