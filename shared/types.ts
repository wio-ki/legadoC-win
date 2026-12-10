// 阅读C Windows 桌面版 — 与 CCSSNE/legadoC 对齐的完整数据模型

export const BookType = {
  video: 4,
  text: 8,
  updateError: 16,
  audio: 32,
  image: 64,
  webFile: 128,
  local: 256,
  archive: 512,
  notShelf: 1024,
} as const;

/** 0=文本, 1=音频, 2=图片/漫画, 3=视频, 4=文件 */
export type MediaType = 0 | 1 | 2 | 3 | 4;

export function mediaTypeFromBookType(type: number): MediaType {
  if ((type & BookType.video) !== 0) return 3;
  if ((type & BookType.audio) !== 0) return 1;
  if ((type & BookType.image) !== 0) return 2;
  if ((type & BookType.webFile) !== 0) return 4;
  return 0;
}

export interface BookReadConfig {
  reverseToc?: boolean;
  pageAnim?: number;
  reSegment?: boolean;
  imageStyle?: string;
  useReplaceRule?: boolean;
  delTag?: number;
  ttsEngine?: string;
  ttsVoiceId?: string;
  ttsStyleId?: string;
  splitLongChapter?: boolean;
  readSimulating?: boolean;
  aiChapterPurifyEnabled?: boolean;
  openCredits?: number;
  closeCredits?: number;
  playMode?: number;
  playSpeed?: number;
  sourceAudioChapterIndex?: number;
  sourceAudioPosition?: number;
  mangaHorizontal?: boolean;
  mangaFooterHidden?: boolean;
  mangaPreDownload?: number;
  mangaDoublePage?: boolean;
}

export interface Book {
  bookUrl: string;
  tocUrl: string;
  origin: string; // 'loc_book' for local, or bookSourceUrl
  originName: string;
  name: string;
  author: string;
  kind?: string;
  customTag?: string;
  coverUrl?: string;
  customCoverUrl?: string;
  intro?: string;
  customIntro?: string;
  charset?: string;
  type: number;
  mediaType: MediaType;
  group: number; // 主分组 ID（兼容旧数据与 WebDAV；多分组以 groupIds 为准）
  /** 多分组 ID 列表：支持一本小说/短剧/漫画同时属于多个分组目录 */
  groupIds?: number[];
  latestChapterTitle?: string;
  latestChapterTime: number;
  lastCheckTime: number;
  lastCheckCount: number;
  totalChapterNum: number;
  durChapterTitle?: string;
  durChapterIndex: number;
  durChapterPos: number;
  durChapterTime: number;
  durVolumeIndex?: number;
  chapterInVolumeIndex?: number;
  wordCount?: string;
  canUpdate: boolean;
  order: number;
  originOrder: number;
  variable?: string;
  readConfig?: BookReadConfig;
  syncTime?: number;
  /** 本地文件路径（本地 TXT/EPUB/CBZ） */
  localPath?: string;
  /** 非持久化：若 >0 表示以快捷方式呈现 */
  shortcutId?: number;
}

export interface BookChapter {
  url: string;
  title: string;
  isVolume?: boolean;
  baseUrl?: string;
  bookUrl: string;
  index: number;
  isVip?: boolean;
  isPay?: boolean;
  resourceUrl?: string;
  tag?: string;
  wordCount?: string;
  start?: number;
  end?: number;
  imgUrl?: string;
  variable?: string; // JSON string: { lyric?, danmaku?, audioTextFusion? }
}

export interface AudioTextOverlayInsertion {
  anchor: string;
  occurrence: number;
  payload: string;
  textBookUrl: string;
  textChapterUrl: string;
  count?: number;
  clickUrl?: string;
}

export interface AudioTextFusionMeta {
  textBookUrl: string;
  textBookName: string;
  textChapterUrl: string;
  textChapterTitle: string;
  fusedAt: number;
  insertions: AudioTextOverlayInsertion[];
}

export interface BookGroup {
  groupId: number;
  groupName: string;
  /** 可选父分组 ID（支持多级目录；null / undefined 表示根目录） */
  parentId?: number | null;
  cover?: string;
  order: number;
  enableRefresh: boolean;
  show: boolean;
  bookSort: number;
  onlyUpdateRead?: boolean;
  defaultShow?: boolean;
}

/**
 * 读取书籍所属全部有效自定义分组 ID（支持多分组 groupIds + 兼容旧单分组 group 与 Android 位掩码）
 */
export function getBookGroupIds(
  book: Pick<Book, 'group' | 'groupIds'>,
  validCustomGroupIds?: ReadonlySet<number>,
): number[] {
  const filterValid = (ids: number[]) => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (const id of ids) {
      if (!Number.isInteger(id) || id <= 0) continue;
      if (validCustomGroupIds && !validCustomGroupIds.has(id)) continue;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  };

  if (Array.isArray(book.groupIds)) {
    return filterValid(book.groupIds);
  }
  const legacy = book.group || 0;
  if (legacy <= 0) return [];
  if (!validCustomGroupIds) return [legacy];
  if (validCustomGroupIds.has(legacy)) return [legacy];

  // 兼容 Android 端 2^n 位掩码多分组导入
  const bitMatched: number[] = [];
  let reconstructed = 0;
  for (const id of validCustomGroupIds) {
    if (id > 0 && (id & (id - 1)) === 0 && (legacy & id) === id) {
      bitMatched.push(id);
      reconstructed |= id;
    }
  }
  if (bitMatched.length > 0 && reconstructed === legacy) {
    return bitMatched;
  }
  return [];
}

/**
 * 构造更新后的多分组字段（同步维护 groupIds 与兼容字段 group）
 */
export function withBookGroupIds<T extends Pick<Book, 'group' | 'groupIds'>>(
  book: T,
  nextIds: number[],
): T {
  const clean: number[] = [];
  const seen = new Set<number>();
  for (const id of nextIds) {
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
  }
  return {
    ...book,
    groupIds: clean,
    group: clean[0] ?? 0,
  };
}

export const BuiltinGroupIds = {
  IdRoot: -100,
  IdPrimaryAll: -101,
  IdNovel: -102,
  IdAll: -1,
  IdLocal: -2,
  IdAudio: -3,
  IdUngrouped: -4,
  IdVideo: -6,
  IdImage: -7,
  IdError: -11,
} as const;

export interface BookCollection {
  id: string;
  name: string;
  parentId: string | null; // null = root shelf
  cover?: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  /** 内部书籍 URL 列表（按顺序） */
  bookUrls: string[];
}

export interface BookShortcut {
  id: number;
  bookUrl: string;
  groupId: number;
  collectionId: string | null;
  order: number;
  createdAt: number;
}

// ==================== 书源与规则 ====================

export interface SearchRule {
  checkKeyWord?: string;
  bookList?: string;
  name?: string;
  author?: string;
  intro?: string;
  kind?: string;
  lastChapter?: string;
  updateTime?: string;
  bookUrl?: string;
  coverUrl?: string;
  wordCount?: string;
}

export interface ExploreRule {
  bookList?: string;
  name?: string;
  author?: string;
  intro?: string;
  kind?: string;
  lastChapter?: string;
  updateTime?: string;
  bookUrl?: string;
  coverUrl?: string;
  wordCount?: string;
}

export interface BookInfoRule {
  init?: string;
  name?: string;
  author?: string;
  intro?: string;
  kind?: string;
  lastChapter?: string;
  updateTime?: string;
  coverUrl?: string;
  tocUrl?: string;
  wordCount?: string;
  canReName?: string;
  downloadUrls?: string;
}

export interface TocRule {
  preUpdateJs?: string;
  chapterList?: string;
  chapterName?: string;
  chapterUrl?: string;
  formatJs?: string;
  isVolume?: string;
  isVip?: string;
  isPay?: string;
  updateTime?: string;
  nextTocUrl?: string;
}

export interface ContentRule {
  content?: string;
  title?: string;
  nextContentUrl?: string;
  webJs?: string;
  sourceRegex?: string;
  replaceRegex?: string;
  imageStyle?: string;
  imageDecode?: string;
  payAction?: string;
}

export interface ReviewRule {
  reviewUrl?: string;
  avatarRule?: string;
  contentRule?: string;
  postTimeRule?: string;
  reviewQuoteUrl?: string;
  voteUpUrl?: string;
  voteDownUrl?: string;
  postReviewUrl?: string;
  postQuoteUrl?: string;
  deleteUrl?: string;
  snapshotProtocol?: string; // '' | 'idea_comment' | 'webview'
}

export interface RowUi {
  name: string;
  type: 'text' | 'password' | 'button' | 'toggle' | 'select';
  action?: string;
  style?: {
    layout_flexGrow?: number;
    layout_flexBasisPercent?: number;
  };
  chars?: string[];
}

export interface BookSource {
  bookSourceUrl: string;
  bookSourceName: string;
  bookSourceGroup?: string;
  bookSourceType: number; // 0=文本 1=音频 2=图片 3=文件 4=视频
  bookUrlPattern?: string;
  customOrder: number;
  enabled: boolean;
  enabledExplore: boolean;
  enabledCookieJar?: boolean;
  jsLib?: string;
  concurrentRate?: string;
  header?: string;
  loginUrl?: string;
  loginUi?: string; // JSON array of RowUi
  loginCheckJs?: string;
  coverDecodeJs?: string;
  bookSourceComment?: string;
  variableComment?: string;
  lastUpdateTime: number;
  respondTime: number;
  weight: number;
  exploreUrl?: string;
  exploreScreen?: string;
  ruleExplore?: ExploreRule;
  searchUrl?: string;
  ruleSearch?: SearchRule;
  ruleBookInfo?: BookInfoRule;
  ruleToc?: TocRule;
  ruleContent?: ContentRule;
  ruleReview?: ReviewRule;
  homepageModules?: string;
}

export interface SearchResultBook {
  bookUrl: string;
  tocUrl?: string;
  origin: string;
  originName: string;
  name: string;
  author: string;
  kind?: string;
  coverUrl?: string;
  intro?: string;
  latestChapterTitle?: string;
  wordCount?: string;
  type: number;
  mediaType: MediaType;
  variable?: string;
  /** 聚合搜书时的多源候选 */
  origins?: SearchResultBook[];
}

// ==================== 替换净化、书签、高亮、插图 ====================

export interface ReplaceRule {
  id: number;
  name: string;
  group?: string;
  pattern: string;
  replacement: string;
  scope?: string; // bookName or sourceUrl, comma-separated
  scopeTitle: boolean;
  scopeContent: boolean;
  excludeScope?: string;
  isEnabled: boolean;
  isRegex: boolean;
  timeoutMillisecond: number;
  order: number;
}

export interface Bookmark {
  time: number;
  bookName: string;
  bookAuthor: string;
  bookUrl: string;
  chapterIndex: number;
  chapterPos: number;
  chapterName: string;
  bookText: string;
  content: string;
  style: number; // bitmask 1=背景 2=下划线 4=波浪 8=删除线 16=加粗
  color: string;
  isPageBookmark: boolean;
}

export interface HighlightRule {
  id: string;
  name: string;
  pattern: string;
  isRegex: boolean;
  textColor?: string;
  backgroundColor?: string;
  bold?: boolean;
  underline?: boolean;
  underlineStyle?: 'none' | 'solid' | 'double' | 'wavy';
  strikethrough?: boolean;
  enabled: boolean;
  scope?: string;
  excludeScope?: string;
}

export interface BookIllustration {
  id: string;
  bookUrl: string;
  chapterIndex: number;
  paragraphIndex: number; // -1 for chapter_end
  anchorType: 'between_paragraphs' | 'chapter_end';
  layoutType: 'single' | 'double' | 'triple' | 'quad' | 'quad_grid';
  images: string[]; // local file path or data URL or http URL
  note?: string;
  createdAt: number;
}

// ==================== 评论系统 ====================

export interface RichContentImage {
  src: string;
  clickJs?: string;
  clickUrl?: string;
  style?: string;
  kind: 'normal' | 'god' | 'chapter_review' | 'action';
  headers?: Record<string, string>;
  alt?: string;
}

export interface ReviewBubble {
  id: string;
  paragraphIndex: number;
  count: number;
  clickUrl?: string;
  clickJs?: string;
  svgSrc?: string;
  label?: string;
  rawHtml?: string;
  sourceBookUrl?: string;
  sourceChapterUrl?: string;
  protocol?: 'idea_comment' | 'webview' | 'local';
}

export interface ReviewCommentItem {
  id: string;
  author: string;
  avatar?: string;
  content: string;
  time: string;
  likes: number;
  isGodComment?: boolean;
  replies?: ReviewCommentItem[];
}

export interface ReviewSnapshot {
  key: string; // chapterUrl|bubbleId or __chapter_tab__ or __book_tab__
  bookUrl: string;
  chapterIndex: number;
  paragraphIndex: number;
  protocol: 'idea_comment' | 'webview' | 'local';
  items: ReviewCommentItem[];
  rawHtml?: string;
  partial?: boolean;
  fetchedAt: number;
}

export interface PendingReviewComment {
  id: string;
  bookUrl: string;
  chapterIndex: number;
  paragraphIndex: number;
  kind: 0 | 1; // 0=段评 1=章评
  content: string;
  status: 0 | 1 | 2 | 3; // 0待发 1发送中 2已发送 3失败
  error?: string;
  createdAt: number;
}

// ==================== 听书 TTS 与多角色演播 ====================

export type TtsEngineKind = 'edge' | 'script' | 'http' | 'openai' | 'system' | 'source_audio';

export interface TtsVoiceStyle {
  id: string;
  name: string;
  value?: string;
  tag?: string;
}

export interface TtsScriptOption {
  key: string;
  label?: string;
  type?: string; // text | password | select | number | boolean | random_number
  defaultValue?: string;
  values?: Array<string | { label: string; value: string }>;
  hint?: string;
}

export interface TtsScriptVoice {
  id: string;
  name: string;
  language?: string;
  gender?: string;
  style?: string;
  tags?: string[];
  sampleText?: string;
  extra?: Record<string, unknown>;
  styles?: TtsVoiceStyle[];
}

export interface TtsScriptEngine {
  id: string;
  name: string;
  version?: string;
  author?: string;
  url?: string;
  description?: string;
  sampleText?: string;
  enabled: boolean;
  builtIn: boolean;
  script: string;
  optionValues: Record<string, string>;
  contentType?: string;
  activeVoiceId?: string;
  activeStyleId?: string;
  defaultSpeed: number; // 0..100 (50 = 1.0x)
  defaultVolume: number; // 0..100
  defaultPitch: number; // 0..100
  voices: TtsScriptVoice[];
  capabilities?: string[];
  lastVoiceUpdateTime?: number;
}

export interface HttpTTS {
  id: number;
  name: string;
  url: string;
  contentType?: string;
  concurrentRate?: string;
  loginUrl?: string;
  loginUi?: string;
  loginCheckJs?: string;
  header?: string;
  jsLib?: string;
  enabledCookieJar?: boolean;
  lastUpdateTime: number;
}

export interface TtsVoiceInfo {
  id: string;
  name: string;
  engine: TtsEngineKind;
  gender: 'female' | 'male' | 'neutral';
  locale: string;
  style?: string;
}

export interface StoryboardSegment {
  paragraphIndex: number;
  kind: 'NARRATION' | 'DIALOGUE' | 'THOUGHT';
  text: string;
  speakerName: string;
  speakerGender: 'female' | 'male' | 'neutral';
  emotion?: string;
  voiceId?: string;
}

export interface BookTtsVoiceBinding {
  id: string;
  bookUrl: string;
  targetType: 'character' | 'narrator' | 'dialogue_male' | 'dialogue_female';
  targetKey: string;
  engine: TtsEngineKind;
  voiceId: string;
  scriptEngineId?: string;
  httpTtsId?: number;
  styleId?: string;
  rate?: number;
  pitch?: number;
}

// ==================== AI 套件（净化 / 陪读 / 分角色 / 创作生图） ====================

export interface AiProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  defaultModel: string;
  headers?: Record<string, string>;
  supportVision?: boolean;
  enabled: boolean;
}

export interface AiCreationProviderConfig {
  id: string;
  name: string;
  kind: 'openai_image' | 'siliconflow' | 'zhipu' | 'local_dream' | 'custom';
  baseUrl: string;
  apiKey: string;
  model: string;
  size: string;
  localDreamControlUrl?: string; // default http://127.0.0.1:8808
  localDreamGenerateUrl?: string; // default http://127.0.0.1:8081
}

export interface AiChapterPurifyConfig {
  enabled: boolean;
  removeAds: boolean;
  cleanNoise: boolean;
  fixTypos: boolean;
  autoApplyRules: boolean;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning?: string;
  contextQuote?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    durationMs?: number;
  };
  createdAt: number;
}

export interface AiChatSession {
  id: string;
  title: string;
  bookUrl?: string;
  bookName?: string;
  chapterTitle?: string;
  providerId?: string;
  model?: string;
  messages: AiChatMessage[];
  updatedAt: number;
}

export type CreationCardZone = 'selectedText' | 'background' | 'scene' | 'character' | 'notes';

export interface CreationCard {
  id: string;
  zone: CreationCardZone;
  title: string;
  content: string;
  imageUrl?: string;
  bookUrl?: string;
  enabled: boolean;
  createdAt: number;
}

export interface CreationResult {
  id: string;
  prompt: string;
  providerId: string;
  model: string;
  imageUrl: string; // data URL or local file path (or video URL for video)
  mediaKind?: 'image' | 'video';
  bookUrl?: string;
  chapterIndex?: number;
  paragraphIndex?: number;
  createdAt: number;
}

// ==================== 主页自定义模块 ====================

export type HomepageModuleType =
  | 'banner'
  | 'ranking'
  | 'gridRanking'
  | 'grid'
  | 'card'
  | 'infiniteGrid'
  | 'buttonGroup'
  | 'waterfall';

export interface HomepageModule {
  id: string;
  title: string;
  type: HomepageModuleType;
  sourceUrl: string;
  exploreUrl: string;
  order: number;
  enabled: boolean;
  limit?: number;
}

export interface HomepageCustomSet {
  id: string;
  name: string;
  modules: HomepageModule[];
  order: number;
}

// ==================== RSS 订阅与阅读统计 ====================

export interface RssSource {
  sourceUrl: string;
  sourceName: string;
  sourceIcon?: string;
  sourceGroup?: string;
  sourceComment?: string;
  enabled: boolean;
  type: 0 | 1 | 2; // 0网页 1图片 2视频
  singleUrl?: boolean;
  articleStyle?: number;
  ruleArticles?: string;
  ruleTitle?: string;
  rulePubDate?: string;
  ruleDescription?: string;
  ruleImage?: string;
  ruleLink?: string;
  ruleContent?: string;
  header?: string;
  customOrder: number;
  lastUpdateTime: number;
}

export interface RssArticle {
  origin: string;
  originName: string;
  link: string;
  title: string;
  pubDate?: string;
  description?: string;
  content?: string;
  image?: string;
  read: boolean;
  starred?: boolean;
  order: number;
}

export interface ReadRecord {
  deviceId: string;
  bookName: string;
  bookAuthor?: string;
  readTime: number; // ms
  lastRead: number; // timestamp
  wordsRead?: number;
}

export interface ReadRecordDaily {
  date: string; // YYYY-MM-DD
  readTime: number; // ms
  chaptersRead: number;
  wordsRead: number;
}

// ==================== 全局设置（对齐阅读C ThemeStore / AppConfig） ====================

export type ThemeMode = 'auto' | 'light' | 'dark' | 'eink';
export type GlassEffectMode = 'glass' | 'frosted' | 'solid';
export type NavLayoutMode = 'floating' | 'sidebar';

export interface AppSettings {
  // 主题与液态玻璃
  themeMode: ThemeMode;
  accentColor: string;
  dayWallpaper: string; // 'builtin:day' | 'builtin:dream' | '' | filePath
  nightWallpaper: string; // 'builtin:night' | '' | filePath
  bottomBarEffectMode: GlassEffectMode;
  liquidGlassLevel: number; // 0-100, default 68
  frostedGlassLevel: number; // 0-100, default 70
  uiLayoutAlpha: number; // 0=不透明 100=全透明, default 32 (desktop balanced)
  dialogAlpha: number; // default 36
  dialogBlur: number; // default 100
  uiCornerScale: number; // 0-2, default 1
  navLayoutMode: NavLayoutMode;
  showHomepageTab: boolean;
  showDiscoveryTab: boolean;
  showRssTab: boolean;
  showReadRecordTab: boolean;
  bookshelfLayout: 'grid' | 'list';
  bookshelfColumns: number; // 0 = auto responsive

  // 阅读排版与界面设置（1:1 对齐 legadoC ReadBookConfig / ReadStyleDialog / MoreConfigDialog）
  readerThemeId: string;
  fontFamily: string;
  fontWeight: 'light' | 'normal' | 'bold';
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  paragraphSpacing: number;
  paragraphIndent: boolean;
  paragraphIndentCount: number; // 0-4 全角空格
  textUnderline: 'none' | 'solid' | 'dashed';
  textShadow: number; // 0-100
  readerCustomTextColor: string;
  readerCustomBgColor: string;
  readerCustomAccentColor: string;
  readerBgImage: string;
  readerBgAlpha: number; // 0-100
  readerPanelAlpha: number; // 35-100
  readerPaddingTop: number;
  readerPaddingBottom: number;
  readerPaddingLeft: number;
  readerPaddingRight: number;
  pageWidth: number; // px max-width in reader
  pageMode: 'scroll' | 'paged' | 'double'; // 上下无缝连读 / 单页翻页 / 宽屏双栏翻页
  pageAnim: 'cover' | 'micro' | 'slide' | 'simulation' | 'scroll' | 'none';
  doublePageHorizontal: boolean;
  progressBarBehavior: 'page' | 'chapter';
  chineseConverter: 'none' | 't2s' | 's2t';
  readerBrightness: number; // 0-255
  readerBrightnessAuto: boolean;
  showBrightnessView: boolean;
  showReadTitleAddition: boolean;
  readBarStyleFollowPage: boolean;
  mouseWheelPage: boolean;
  pageAnimSpeed: number; // 0-2000ms
  autoChangeSource: boolean;
  pageBookmarkStyle: 'pointed' | 'notched';
  pageBookmarkColor: string;
  showReviewBubbles: boolean;
  reviewBubbleInvert: boolean; // 暗色背景评论气泡反色（对齐阅读C）
  autoDownloadReviews: boolean;
  showHeaderFooter: boolean;
  showHeaderFooterDivider?: boolean;
  textFullJustify?: boolean;
  titleMode?: 'left' | 'center' | 'hidden';
  hideTitleBarOnMaximize?: boolean;
  keepScreenOn: boolean;
  customFonts: Array<{ name: string; filePath: string }>;

  // 发现页模式与布局（1:1 对齐 legadoC ExploreFragment）
  discoverMode: 'modern' | 'classic';
  discoverLayout: 'list' | 'grid2' | 'grid3';

  // 自动阅读（1:1 对齐 legadoC AutoReadDialog / AutoPager）
  autoReadMode: 'scroll' | 'timed';
  autoReadSpeed: number; // 1-120 秒/页
  autoReadPauseOnWheel: boolean;
  autoReadResumeDelayMs: number;

  // 听书 TTS（1:1 对齐 legadoC ReadAloudDialog / TtsEngineStore）
  ttsEngine: TtsEngineKind;
  ttsVoiceId: string;
  ttsOpenAiModel?: string;
  ttsHttpId?: number;
  ttsScriptEngineId?: string;
  ttsStyleId?: string;
  ttsSystemVoiceName?: string;
  ttsFallbackToSystem: boolean;
  ttsRate: number; // 0.5 - 5.0
  ttsFollowSystemRate: boolean;
  ttsVolume: number; // 0 - 1
  ttsMultiRoleEnabled: boolean;
  ttsDiskCacheEnabled: boolean;
  ttsAutoNextChapter: boolean;
  ttsTimerMinutes: number;

  // AI 套件
  aiActiveProviderId: string;
  aiActiveModel: string;
  aiPurify: AiChapterPurifyConfig;
  aiSystemPrompt: string;
  aiCreationActiveProviderId: string;

  // Windows 桌面特性
  bossKey: string;
  minimizeToTray: boolean;
  alwaysOnTop: boolean;
  windowOpacity: number; // 0.35 - 1.0

  // 同步与备份
  webdavUrl: string;
  webdavUsername: string;
  webdavPassword: string;
  webdavSubDir: string;
  backupPassword: string;
  autoSyncProgress: boolean;
  phoneSyncUrl: string; // e.g. http://192.168.1.10:1122
  webServerPort: number;
  webServerAutoStart: boolean;

  // 软件内自动更新
  updateAutoCheck: boolean;
  updateMirrorUrl: string;
}

export interface ReaderThemePreset {
  id: string;
  name: string;
  bg: string;
  text: string;
  subText: string;
  accent: string;
  isDark: boolean;
  paperPattern?: string;
}
