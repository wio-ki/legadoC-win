import vm from 'node:vm';
import type {
  AudioTextFusionMeta,
  AudioTextOverlayInsertion,
  Book,
  BookChapter,
  BookSource,
  ReplaceRule,
  ReviewBubble,
  RichContentImage,
  SearchResultBook,
} from '../../shared/types';
import { BookType, mediaTypeFromBookType } from '../../shared/types';
import {
  buildUrlSpec,
  evalEmbeddedJs,
  evaluateElementsRule,
  evaluateStringRule,
  executeNetworkRequest,
  htmlToCleanText,
  replaceImgTags,
  resolveUrl,
  type RuleContext,
} from './ruleParser';
import { fetchWithWebView, registerAudioMediaUrl, registerMediaHeaders } from './webViewFetcher';
import { LegadoJsRuntime, type JsExecutionOutcome } from './legadoJsRuntime';
import type { BrowserWindow } from 'electron';
import type { LegadoStore } from '../store';
import log from '../logger';

const MEDIA_URL_CACHE_TTL_MS = 20 * 60 * 1000; // 20 min TTL for signed video/audio CDN URLs

interface ParsedLegadoUrlOptions {
  url: string;
  options: {
    click?: string;
    js?: string;
    style?: string;
    type?: string;
    count?: number;
    headers?: Record<string, string>;
  };
}

/**
 * 1:1 兼容阅读C / Gson lenient 模式解析 `url,{...}` 尾缀参数：
 * 同时支持标准双引号 JSON、单引号属性（如 `{'type':'qtbzs',"click":"showCmt(...)",'style':'FULL'}`）与非引号 key。
 */
export function parseLegadoUrlAndOptions(raw: string): ParsedLegadoUrlOptions {
  const input = (raw || '').trim();
  if (!input) return { url: '', options: {} };
  if (!input.endsWith('}')) return { url: input, options: {} };

  // Find matching opening `{` for the trailing `}` while respecting string quotes
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let braceStart = -1;
  for (let i = input.length - 1; i >= 0; i--) {
    const ch = input[i];
    const prev = i > 0 ? input[i - 1] : '';
    if (prev === '\\') continue;
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === '}') depth++;
    else if (ch === '{') {
      depth--;
      if (depth === 0) {
        braceStart = i;
        break;
      }
    }
  }

  if (braceStart <= 0) return { url: input, options: {} };
  // Expect a comma right before `{` (optional whitespace)
  const before = input.slice(0, braceStart).trimEnd();
  if (!before.endsWith(',')) return { url: input, options: {} };

  const cleanUrl = before.slice(0, -1).trim();
  const objText = input.slice(braceStart);
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(objText) as Record<string, unknown>;
  } catch {
    try {
      const val = vm.runInNewContext(`(${objText})`, Object.create(null), { timeout: 50 });
      if (val && typeof val === 'object') parsed = val as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!parsed) return { url: input, options: {} };

  const headers: Record<string, string> = {};
  if (parsed.headers && typeof parsed.headers === 'object') {
    for (const [k, v] of Object.entries(parsed.headers as Record<string, unknown>)) {
      if (v !== undefined && v !== null) headers[k] = String(v);
    }
  }

  return {
    url: cleanUrl,
    options: {
      click: typeof parsed.click === 'string' ? parsed.click : undefined,
      js: typeof parsed.js === 'string' ? parsed.js : undefined,
      style: typeof parsed.style === 'string' ? parsed.style : undefined,
      type: typeof parsed.type === 'string' ? parsed.type : undefined,
      count: typeof parsed.count === 'number' ? parsed.count : undefined,
      headers: Object.keys(headers).length ? headers : undefined,
    },
  };
}

function decodeHtmlUrlEntities(url: string): string {
  if (!url || !url.includes('&')) return url;
  return url
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

/**
 * 从 `<img ...>` 属性串中安全提取 src 值：
 * 1) 正常属性 `<img src="https://...?a=1&amp;b=2" width="760" height="1140">` 在首个合法闭合引号处停止（不再误吞后续 width/height）
 * 2) 兼容阅读C 书源在 `src="url,{"click":"...","style":"text"}"` 中内嵌未转义引号的尾缀 JSON（追踪 `{...}` 大括号深度）
 */
function extractImgAttrSrc(attrs: string): string {
  const m = attrs.match(/\bsrc\s*=\s*(['"])/i);
  if (!m || m.index === undefined) return '';
  const quote = m[1];
  const start = m.index + m[0].length;
  const rest = attrs.slice(start);

  const isAttrCloseTail = (tailRaw: string): boolean => {
    const tail = tailRaw.trim();
    return (
      tail === '' ||
      tail === '/' ||
      /^[a-zA-Z_:][a-zA-Z0-9_.:-]*(\s*=|\s|\/|$)/.test(tail)
    );
  };

  let braceDepth = 0;
  let fallbackEnd = -1;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (ch === '\\' && braceDepth > 0) {
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth--;
      continue;
    }
    if (ch === quote) {
      const tailRaw = rest.slice(i + 1);
      const validBoundary =
        tailRaw === '' ||
        /^\s*\/?\s*$/.test(tailRaw) ||
        (/^\s+/.test(tailRaw) && isAttrCloseTail(tailRaw));
      if (braceDepth === 0 && validBoundary) {
        return rest.slice(0, i);
      }
      if (fallbackEnd < 0 && validBoundary) {
        fallbackEnd = i;
      }
    }
  }
  if (fallbackEnd >= 0) return rest.slice(0, fallbackEnd);
  const simpleEnd = rest.indexOf(quote);
  return simpleEnd >= 0 ? rest.slice(0, simpleEnd) : rest;
}

function extractImgAttr(attrs: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  return (m?.[1] || m?.[2] || '').trim();
}

function extractSvgBubbleCount(svgSrc: string): { count: number; label?: string } {
  try {
    let decoded = '';
    if (/^data:image\/svg\+xml;base64,/i.test(svgSrc)) {
      const b64 = svgSrc.slice(svgSrc.indexOf(',') + 1);
      decoded = Buffer.from(b64, 'base64').toString('utf8');
    } else if (/^data:image\/svg\+xml/i.test(svgSrc)) {
      decoded = decodeURIComponent(svgSrc.slice(svgSrc.indexOf(',') + 1));
    }
    if (!decoded) return { count: 0 };
    const m = decoded.match(/>(\d+\+?)<\/text>/i);
    if (!m) return { count: 0 };
    const label = m[1];
    const num = parseInt(label.replace('+', ''), 10);
    return { count: Number.isFinite(num) ? num : 0, label };
  } catch {
    return { count: 0 };
  }
}

function looksLikeSingleHttpUrl(text: string): boolean {
  const t = text.trim();
  if (!t || /\s/.test(t)) return false;
  return /^https?:\/\/.+/i.test(t);
}

function looksLikeAudioUrl(url: string, isAudioBook: boolean): boolean {
  const clean = parseLegadoUrlAndOptions(url).url;
  if (!looksLikeSingleHttpUrl(clean)) return false;
  if (/(mime_type=audio|\.(mp3|m4a|aac|ogg|wav|flac|opus)(\?|$|#)|\/audio\/)/i.test(clean)) {
    return true;
  }
  if (isAudioBook) {
    return !/(mime_type=video|\.(mp4|m3u8|webm|flv|mkv|mov)(\?|$|#))/i.test(clean);
  }
  return false;
}

function looksLikeVideoUrl(url: string): boolean {
  const clean = parseLegadoUrlAndOptions(url).url;
  if (!looksLikeSingleHttpUrl(clean)) return false;
  // Never misclassify audio streams hosted on VOD CDNs (e.g. fqnovelvod.com/.../video/...?mime_type=audio_mpeg)
  if (/(mime_type=audio|\.(mp3|m4a|aac|ogg|wav|flac|opus)(\?|$|#))/i.test(clean)) {
    return false;
  }
  return /(\.(mp4|m3u8|webm|flv|mkv|mov)(\?|$|#)|\/video\/|mime_type=video|video_mp4|fqnovelvod\.com|\/cached\/\d+\/\d+p)/i.test(
    clean,
  );
}

function extractSearchMatchKey(rawKeyword: string): string {
  let k = (rawKeyword || '').trim();
  if (k.length >= 2 && /[a-zA-Z]/.test(k[0]) && (k[1] === ':' || k[1] === '：')) {
    k = k.slice(2);
  }
  const atIdx = k.lastIndexOf('@');
  if (atIdx > 0) {
    k = k.slice(0, atIdx);
  }
  return k.trim().toLowerCase();
}

function cleanAndRegisterMediaUrl(baseUrl: string, rawUrl?: string): { url: string; headers?: Record<string, string> } {
  if (!rawUrl || !rawUrl.trim()) return { url: '' };
  const parsed = parseLegadoUrlAndOptions(rawUrl);
  const decodedUrl = decodeHtmlUrlEntities(parsed.url);
  const resolved = decodedUrl ? resolveUrl(baseUrl, decodedUrl) : '';
  if (resolved && parsed.options.headers) {
    registerMediaHeaders(resolved, parsed.options.headers);
  }
  return { url: resolved, headers: parsed.options.headers };
}

export interface ExploreCategory {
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

export interface ParsedChapterParagraph {
  index: number;
  text: string;
  images: string[];
  richImages: RichContentImage[];
  bubbles: ReviewBubble[];
  rawUseHtml?: string;
}

export class BookSourceEngine {
  public readonly jsRuntime: LegadoJsRuntime;
  private mainWindow: BrowserWindow | null = null;

  constructor(private store: LegadoStore) {
    this.jsRuntime = new LegadoJsRuntime(store);
  }

  setMainWindow(win: BrowserWindow | null) {
    this.mainWindow = win;
  }

  private bookTypeFromSource(source: BookSource): number {
    switch (source.bookSourceType) {
      case 1:
        return BookType.audio;
      case 2:
        return BookType.image;
      case 3:
        return BookType.webFile;
      case 4:
        return BookType.video;
      default:
        return BookType.text;
    }
  }

  /** 并发搜书 + 按书名+作者聚合多源候选 */
  async searchBooks(
    keyword: string,
    opts: { sourceUrls?: string[]; page?: number; concurrency?: number } = {},
  ): Promise<SearchResultBook[]> {
    const page = opts.page ?? 1;
    const concurrency = opts.concurrency ?? 8;
    const allSources = this.store
      .getBookSources()
      .filter((s) => s.enabled && s.searchUrl && s.ruleSearch?.bookList);

    const targets = opts.sourceUrls?.length
      ? allSources.filter((s) => opts.sourceUrls!.includes(s.bookSourceUrl))
      : allSources.sort((a, b) => (b.weight || 0) - (a.weight || 0));

    const results: SearchResultBook[] = [];
    let cursor = 0;

    const worker = async () => {
      while (cursor < targets.length) {
        const idx = cursor++;
        const source = targets[idx];
        try {
          const found = await this.searchSingleSource(source, keyword, page);
          results.push(...found);
        } catch (e) {
          log.warn(`[search] ${source.bookSourceName} failed:`, (e as Error).message);
        }
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, targets.length) }, () => worker());
    await Promise.all(workers);

    // Aggregate same name + author while keeping all origins
    const grouped = new Map<string, SearchResultBook>();
    for (const item of results) {
      const key = `${item.name.trim().toLowerCase()}__${item.author.trim().toLowerCase()}__${item.mediaType}`;
      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, { ...item, origins: [item] });
      } else {
        if (!existing.origins) existing.origins = [existing];
        if (!existing.origins.some((o) => o.origin === item.origin && o.bookUrl === item.bookUrl)) {
          existing.origins.push(item);
        }
        if (!existing.coverUrl && item.coverUrl) existing.coverUrl = item.coverUrl;
        if (!existing.intro && item.intro) existing.intro = item.intro;
      }
    }

    const matchKey = extractSearchMatchKey(keyword);
    return Array.from(grouped.values()).sort((a, b) => {
      const aName = a.name.toLowerCase();
      const bName = b.name.toLowerCase();
      const aExact = matchKey && (aName === matchKey || (a.author || '').toLowerCase() === matchKey) ? 1 : 0;
      const bExact = matchKey && (bName === matchKey || (b.author || '').toLowerCase() === matchKey) ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      const aContains = matchKey && (aName.includes(matchKey) || (a.author || '').toLowerCase().includes(matchKey)) ? 1 : 0;
      const bContains = matchKey && (bName.includes(matchKey) || (b.author || '').toLowerCase().includes(matchKey)) ? 1 : 0;
      if (aContains !== bContains) return bContains - aContains;
      return (b.origins?.length || 1) - (a.origins?.length || 1);
    });
  }

  private splitOrderedRuleSteps(rawRule: string): Array<{ kind: 'js' | 'rule'; expr: string }> {
    const steps: Array<{ kind: 'js' | 'rule'; expr: string }> = [];
    const rule = (rawRule || '').trim();
    if (!rule) return steps;

    // Extract @js:... tail first if outside <js>...</js>
    let mainPart = rule;
    let atJsTail = '';
    const jsTagPattern = /<js>([\s\S]*?)<\/js>/gi;
    let lastEnd = 0;
    let match: RegExpExecArray | null;

    while ((match = jsTagPattern.exec(mainPart)) !== null) {
      const before = mainPart.slice(lastEnd, match.index).trim();
      if (before) steps.push({ kind: 'rule', expr: before });
      if (match[1].trim()) steps.push({ kind: 'js', expr: match[1] });
      lastEnd = match.index + match[0].length;
    }

    const tail = mainPart.slice(lastEnd).trim();
    if (tail) {
      const atIdx = tail.indexOf('@js:');
      if (atIdx >= 0) {
        const beforeAt = tail.slice(0, atIdx).trim();
        atJsTail = tail.slice(atIdx + 4).trim();
        if (beforeAt) steps.push({ kind: 'rule', expr: beforeAt });
        if (atJsTail) steps.push({ kind: 'js', expr: atJsTail });
      } else {
        steps.push({ kind: 'rule', expr: tail });
      }
    }
    return steps;
  }

  private hasJsStep(rawRule?: string): boolean {
    if (!rawRule) return false;
    return /<js>[\s\S]*?<\/js>|@js:/i.test(rawRule);
  }

  private maybeParseJsonValue(val: unknown): unknown {
    if (typeof val !== 'string') return val;
    const s = val.trim();
    if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
      try {
        return JSON.parse(s);
      } catch {
        return val;
      }
    }
    return val;
  }

  /** 有序执行混合 <js>/规则 管道（返回元素列表，用于 bookList / chapterList） */
  private async evalElementsPipelineAsync(
    content: string,
    rawRule: string | undefined,
    ctx: RuleContext,
    opts: { source: BookSource; extraGlobals?: Record<string, unknown> },
  ): Promise<{ elements: string[]; updatedBookType?: number }> {
    if (!rawRule || !rawRule.trim()) return { elements: [] };
    if (!this.hasJsStep(rawRule)) {
      return { elements: evaluateElementsRule(content, rawRule, ctx) };
    }

    const steps = this.splitOrderedRuleSteps(rawRule);
    let current: unknown = content;
    let updatedBookType: number | undefined;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const isLast = i === steps.length - 1;
      if (step.kind === 'js') {
        const res = await this.jsRuntime.execute({
          source: opts.source,
          code: step.expr,
          includeLoginJs: true,
          result: current,
          baseUrl: ctx.baseUrl,
          book: ctx.book,
          chapter: ctx.chapter,
          variables: ctx.variables,
          extraGlobals: opts.extraGlobals,
          mainWindow: this.mainWindow,
        });
        if (!res.ok) throw new Error(res.error || 'JS 规则执行失败');
        if (res.variables) Object.assign(ctx.variables, res.variables);
        if (res.updatedBookType !== undefined) updatedBookType = res.updatedBookType;
        current = res.value;
      } else {
        const strInput =
          typeof current === 'string' ? current : JSON.stringify(current ?? '');
        if (isLast) {
          return {
            elements: evaluateElementsRule(strInput, step.expr, ctx),
            updatedBookType,
          };
        }
        current = evaluateStringRule(strInput, step.expr, ctx);
      }
    }

    if (Array.isArray(current)) {
      return {
        elements: current.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))),
        updatedBookType,
      };
    }
    if (typeof current === 'string') {
      const parsed = this.maybeParseJsonValue(current);
      if (Array.isArray(parsed)) {
        return {
          elements: parsed.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))),
          updatedBookType,
        };
      }
      return { elements: current ? [current] : [], updatedBookType };
    }
    return { elements: current ? [JSON.stringify(current)] : [], updatedBookType };
  }

  /** 有序执行混合 <js>/规则 管道（返回单个字符串，用于 init / intro / tocUrl / content / title） */
  private async evalStringPipelineAsync(
    content: string,
    rawRule: string | undefined,
    ctx: RuleContext,
    opts: {
      source: BookSource;
      parseJsonInputForJs?: boolean;
      extraGlobals?: Record<string, unknown>;
      silent?: boolean;
      mangaContent?: boolean;
    },
  ): Promise<string> {
    if (!rawRule || !rawRule.trim()) return '';
    if (!this.hasJsStep(rawRule)) {
      return evaluateStringRule(content, rawRule, ctx);
    }

    const steps = this.splitOrderedRuleSteps(rawRule);
    let current: unknown = content;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step.kind === 'js') {
        const jsInput =
          i === 0 && opts.parseJsonInputForJs ? this.maybeParseJsonValue(current) : current;
        const res = await this.jsRuntime.execute({
          source: opts.source,
          code: step.expr,
          includeLoginJs: true,
          result: jsInput,
          baseUrl: ctx.baseUrl,
          book: ctx.book,
          chapter: ctx.chapter,
          variables: ctx.variables,
          extraGlobals: opts.extraGlobals,
          mainWindow: this.mainWindow,
          silent: opts.silent,
          mangaContent: opts.mangaContent,
        });
        if (!res.ok) throw new Error(res.error || 'JS 字段规则执行失败');
        if (res.variables) Object.assign(ctx.variables, res.variables);
        current = res.value;
      } else {
        const strInput =
          typeof current === 'string' ? current : JSON.stringify(current ?? '');
        current = evaluateStringRule(strInput, step.expr, ctx);
      }
    }

    if (current === undefined || current === null) return '';
    return typeof current === 'string' ? current.trim() : JSON.stringify(current);
  }

  /** 对列表项批量求值单个字段规则（纯 JS 规则在单 Worker 内毫秒级批处理，例如千章 chapterUrl / bookUrl） */
  private async evalFieldForItemsAsync(
    items: string[],
    rawRule: string | undefined,
    ctx: RuleContext,
    source: BookSource,
  ): Promise<string[]> {
    if (!items.length || !rawRule || !rawRule.trim()) return items.map(() => '');
    if (!this.hasJsStep(rawRule)) {
      return items.map((el) => evaluateStringRule(el, rawRule, ctx));
    }

    const steps = this.splitOrderedRuleSteps(rawRule);
    if (steps.length === 1 && steps[0].kind === 'js') {
      const parsedItems = items.map((el) => this.maybeParseJsonValue(el));
      const res = await this.jsRuntime.executeBatch({
        source,
        itemCode: steps[0].expr,
        items: parsedItems,
        includeLoginJs: true,
        baseUrl: ctx.baseUrl,
        book: ctx.book,
        variables: ctx.variables,
        mainWindow: this.mainWindow,
      });
      if (!res.ok) throw new Error(res.error || '批量 JS 字段解析失败');
      if (res.variables) Object.assign(ctx.variables, res.variables);
      return Array.isArray(res.value) ? (res.value as string[]) : items.map(() => '');
    }

    const out: string[] = [];
    for (const el of items) {
      out.push(
        await this.evalStringPipelineAsync(el, rawRule, ctx, {
          source,
          parseJsonInputForJs: true,
        }),
      );
    }
    return out;
  }

  async searchSingleSource(
    source: BookSource,
    keyword: string,
    page = 1,
  ): Promise<SearchResultBook[]> {
    if (!source.searchUrl || !source.ruleSearch?.bookList) return [];
    const ctx: RuleContext = {
      baseUrl: source.bookSourceUrl,
      source,
      variables: {},
      store: this.store,
    };

    let rawSearchUrl = source.searchUrl.trim();
    if (this.hasJsStep(rawSearchUrl)) {
      const jsRes = await this.jsRuntime.execute({
        source,
        code: rawSearchUrl,
        includeLoginJs: true,
        result: '',
        variables: ctx.variables,
        extraGlobals: { key: keyword, page },
        mainWindow: this.mainWindow,
      });
      if (!jsRes.ok) throw new Error(jsRes.error || 'searchUrl JS 执行失败');
      if (jsRes.variables) Object.assign(ctx.variables, jsRes.variables);
      rawSearchUrl = String(jsRes.value ?? '').trim();
    }

    const spec = buildUrlSpec(rawSearchUrl, ctx, { key: keyword, page });
    const { body, finalUrl } = await executeNetworkRequest(spec, ctx);
    ctx.baseUrl = finalUrl;

    const { elements } = await this.evalElementsPipelineAsync(
      body,
      source.ruleSearch.bookList,
      ctx,
      { source, extraGlobals: { key: keyword, page } },
    );

    const rule = source.ruleSearch;
    const bType = this.bookTypeFromSource(source);
    const bookUrls = await this.evalFieldForItemsAsync(elements, rule.bookUrl, ctx, source);
    const out: SearchResultBook[] = [];

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      const name = evaluateStringRule(el, rule.name, ctx).trim();
      if (!name) continue;
      const author = evaluateStringRule(el, rule.author, ctx).replace(/^作者[:：]\s*/, '').trim();
      const rawUrl = (bookUrls[i] || '').trim();
      const bookUrl = rawUrl
        ? /^data:/i.test(rawUrl)
          ? rawUrl
          : resolveUrl(finalUrl, rawUrl)
        : finalUrl;
      const rawCover = evaluateStringRule(el, rule.coverUrl, ctx);
      const coverUrl = cleanAndRegisterMediaUrl(finalUrl, rawCover).url || undefined;
      out.push({
        bookUrl,
        origin: source.bookSourceUrl,
        originName: source.bookSourceName,
        name,
        author,
        kind: evaluateStringRule(el, rule.kind, ctx),
        coverUrl,
        intro: evaluateStringRule(el, rule.intro, ctx),
        latestChapterTitle: evaluateStringRule(el, rule.lastChapter, ctx),
        wordCount: evaluateStringRule(el, rule.wordCount, ctx),
        type: bType,
        mediaType: mediaTypeFromBookType(bType),
      });
    }
    return out;
  }

  /** 解析书源发现分类 exploreUrl（支持 <js>/@js: 真同步执行 + 返回 select/text/button 交互控件） */
  async parseExploreCategoriesAsync(source: BookSource): Promise<ExploreCategory[]> {
    let raw = (source.exploreUrl || '').trim();
    if (!raw) return [];
    if (raw.startsWith('@js:') || raw.includes('<js>')) {
      const jsRes = await this.jsRuntime.execute({
        source,
        code: raw,
        includeLoginJs: true,
        result: '',
        mainWindow: this.mainWindow,
      });
      if (!jsRes.ok) {
        throw new Error(jsRes.error || '发现页 JS 执行失败');
      }
      raw =
        typeof jsRes.value === 'string'
          ? jsRes.value
          : jsRes.value !== null && jsRes.value !== undefined
            ? JSON.stringify(jsRes.value)
            : '';
    }
    return this.parseExploreCategoriesRaw(raw);
  }

  parseExploreCategories(source: BookSource): ExploreCategory[] {
    let raw = (source.exploreUrl || '').trim();
    if (!raw) return [];
    const ctx: RuleContext = {
      baseUrl: source.bookSourceUrl,
      source,
      variables: {},
      store: this.store,
    };
    if (raw.startsWith('@js:') || raw.includes('<js>')) {
      raw = String(evalEmbeddedJs(raw, '', ctx) ?? '');
    }
    return this.parseExploreCategoriesRaw(raw);
  }

  private parseExploreCategoriesRaw(raw: string): ExploreCategory[] {
    if (raw.trim().startsWith('[')) {
      try {
        const arr = JSON.parse(raw) as Array<{
          title?: string;
          url?: string;
          type?: 'select' | 'text' | 'button';
          action?: string;
          chars?: string[];
          default?: string;
          viewName?: string;
          style?: { layout_flexGrow?: number; layout_flexBasisPercent?: number };
        }>;
        return arr
          .filter((x) => x && (x.title || x.type))
          .map((x) => ({
            title: String(x.title || ''),
            url: String(x.url || ''),
            type: x.type || 'link',
            action: x.action,
            chars: x.chars,
            default: x.default,
            viewName: x.viewName,
            style: x.style,
          }));
      } catch {
        // fallback
      }
    }

    const cats: ExploreCategory[] = [];
    for (const line of raw.split(/\r?\n|&&/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const sep = trimmed.indexOf('::');
      if (sep > 0) {
        const title = trimmed.slice(0, sep).trim();
        const url = trimmed.slice(sep + 2).trim();
        if (title) cats.push({ title, url, type: 'link' });
      }
    }
    return cats;
  }

  /** 解析动态或静态的书源 loginUi（1:1 对齐 SourceLoginDialog.kt） */
  async resolveSourceLoginUi(source: BookSource): Promise<{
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
  }> {
    const rawLoginUrl = (source.loginUrl || '').trim();
    const isUrlLogin = /^https?:\/\//i.test(rawLoginUrl) && !source.loginUi;
    let loginInfo: Record<string, string> = {};
    try {
      const saved = this.store.getSourceLoginInfo(source.bookSourceUrl);
      if (saved) loginInfo = JSON.parse(saved);
    } catch {
      loginInfo = {};
    }

    let rows: Array<{
      name: string;
      type: 'text' | 'password' | 'button' | 'toggle' | 'select';
      action?: string;
      default?: string;
      viewName?: string;
      chars?: string[];
      style?: { layout_flexGrow?: number; layout_flexBasisPercent?: number };
    }> = [];

    if (source.loginUi && source.loginUi.trim()) {
      let uiStr = source.loginUi.trim();
      if (uiStr.startsWith('@js:') || uiStr.startsWith('<js>')) {
        const res = await this.jsRuntime.execute({
          source,
          code: uiStr,
          includeLoginJs: true,
          result: loginInfo,
          mainWindow: this.mainWindow,
        });
        if (res.ok && res.value) {
          uiStr = typeof res.value === 'string' ? res.value : JSON.stringify(res.value);
        }
      }
      try {
        const parsed = JSON.parse(uiStr);
        if (Array.isArray(parsed)) rows = parsed;
      } catch (e) {
        log.warn('[loginUi] JSON parse error:', e);
      }
    }

    return {
      isUrlLogin,
      loginUrl: rawLoginUrl,
      rows,
      loginInfo,
      loginHeader: this.store.getSourceLoginHeader(source.bookSourceUrl),
      variable: this.store.getSourceVariable(source.bookSourceUrl),
    };
  }

  /** 执行书源 loginUi 按钮或发现页交互控件 action JS（完整拼接 jsLib + loginUrl + action） */
  async runSourceLoginAction(
    source: BookSource,
    actionJs: string,
    formValues: Record<string, string>,
    saveLoginInfo = true,
  ): Promise<JsExecutionOutcome> {
    if (saveLoginInfo && Object.keys(formValues).length > 0) {
      this.store.putSourceLoginInfo(source.bookSourceUrl, JSON.stringify(formValues));
    }
    // If action is an absolute URL, open interactive browser directly
    if (/^https?:\/\//i.test(actionJs.trim())) {
      return this.jsRuntime.execute({
        source,
        code: `java.startBrowser(${JSON.stringify(actionJs.trim())}, ${JSON.stringify(source.bookSourceName)});`,
        includeLoginJs: false,
        result: formValues,
        mainWindow: this.mainWindow,
      });
    }
    return this.jsRuntime.execute({
      source,
      code: actionJs,
      includeLoginJs: true,
      result: { ...formValues },
      extraGlobals: { infoMap: { ...formValues } },
      mainWindow: this.mainWindow,
    });
  }

  /** 顶部「确定(登录)」动作：保存 loginInfo 并调用 login()（对齐 SourceLoginDialog.kt#login） */
  async submitSourceLogin(
    source: BookSource,
    formValues: Record<string, string>,
  ): Promise<JsExecutionOutcome> {
    this.store.putSourceLoginInfo(source.bookSourceUrl, JSON.stringify(formValues));
    return this.jsRuntime.execute({
      source,
      code: `if (typeof login === 'function') { login.apply(this); } else { java.toast('已保存登录信息'); }`,
      includeLoginJs: true,
      result: { ...formValues },
      mainWindow: this.mainWindow,
    });
  }

  async fetchExploreBooks(
    source: BookSource,
    exploreUrl: string,
    page = 1,
  ): Promise<SearchResultBook[]> {
    const rule = source.ruleExplore?.bookList ? source.ruleExplore : source.ruleSearch;
    if (!rule?.bookList) return [];
    const ctx: RuleContext = {
      baseUrl: source.bookSourceUrl,
      source,
      variables: {},
      store: this.store,
    };
    const spec = buildUrlSpec(exploreUrl, ctx, { page });
    const { body, finalUrl } = await executeNetworkRequest(spec, ctx);
    ctx.baseUrl = finalUrl;

    const { elements } = await this.evalElementsPipelineAsync(body, rule.bookList, ctx, {
      source,
      extraGlobals: { page },
    });
    const bookUrls = await this.evalFieldForItemsAsync(elements, rule.bookUrl, ctx, source);
    const out: SearchResultBook[] = [];
    const bType = this.bookTypeFromSource(source);

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      const name = evaluateStringRule(el, rule.name, ctx).trim();
      if (!name) continue;
      const rawUrl = (bookUrls[i] || '').trim();
      const bookUrl = rawUrl
        ? /^data:/i.test(rawUrl)
          ? rawUrl
          : resolveUrl(finalUrl, rawUrl)
        : finalUrl;
      const rawCover = evaluateStringRule(el, rule.coverUrl, ctx);
      const coverUrl = cleanAndRegisterMediaUrl(finalUrl, rawCover).url || undefined;
      out.push({
        bookUrl,
        origin: source.bookSourceUrl,
        originName: source.bookSourceName,
        name,
        author: evaluateStringRule(el, rule.author, ctx).replace(/^作者[:：]\s*/, '').trim(),
        kind: evaluateStringRule(el, rule.kind, ctx),
        coverUrl,
        intro: evaluateStringRule(el, rule.intro, ctx),
        latestChapterTitle: evaluateStringRule(el, rule.lastChapter, ctx),
        wordCount: evaluateStringRule(el, rule.wordCount, ctx),
        type: bType,
        mediaType: mediaTypeFromBookType(bType),
      });
    }
    return out;
  }

  async fetchBookInfo(book: Book): Promise<Book> {
    if (book.origin === 'loc_book') return book;
    const source = this.store.getBookSource(book.origin);
    if (!source) throw new Error(`找不到书源: ${book.origin}`);

    const ctx: RuleContext = {
      baseUrl: book.bookUrl,
      source,
      book,
      variables: {},
      store: this.store,
    };
    const spec = buildUrlSpec(book.bookUrl, ctx);
    const { body, finalUrl } = await executeNetworkRequest(spec, ctx);
    ctx.baseUrl = finalUrl;

    let workBody = body;
    const rule = source.ruleBookInfo;
    if (rule?.init) {
      const initRes = await this.evalStringPipelineAsync(body, rule.init, ctx, { source });
      if (initRes) workBody = initRes;
    }

    const updated: Book = { ...book };
    if (rule) {
      const name = await this.evalStringPipelineAsync(workBody, rule.name, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (name) updated.name = name;
      const author = await this.evalStringPipelineAsync(workBody, rule.author, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (author) updated.author = author.replace(/^作者[:：]\s*/, '');
      const intro = await this.evalStringPipelineAsync(workBody, rule.intro, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (intro) updated.intro = htmlToCleanText(intro);
      const kind = await this.evalStringPipelineAsync(workBody, rule.kind, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (kind) updated.kind = kind;
      const lastChapter = await this.evalStringPipelineAsync(workBody, rule.lastChapter, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (lastChapter) updated.latestChapterTitle = lastChapter;
      const wordCount = await this.evalStringPipelineAsync(workBody, rule.wordCount, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (wordCount) updated.wordCount = wordCount;
      const rawCover = await this.evalStringPipelineAsync(workBody, rule.coverUrl, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (rawCover) updated.coverUrl = cleanAndRegisterMediaUrl(finalUrl, rawCover).url || updated.coverUrl;
      const rawToc = await this.evalStringPipelineAsync(workBody, rule.tocUrl, ctx, {
        source,
        parseJsonInputForJs: true,
      });
      if (rawToc) {
        updated.tocUrl = /^data:/i.test(rawToc) ? rawToc : resolveUrl(finalUrl, rawToc);
      }
    }
    if (!updated.tocUrl) updated.tocUrl = finalUrl;
    updated.lastCheckTime = Date.now();
    this.store.saveBook(updated);
    return updated;
  }

  private markBookUpdateError(bookUrl: string) {
    const existing = this.store.getBook(bookUrl);
    if (!existing) return;
    const nextType = (existing.type || BookType.text) | BookType.updateError;
    if (nextType !== existing.type) {
      existing.type = nextType;
      existing.lastCheckTime = Date.now();
      this.store.saveBook(existing);
    }
  }

  async fetchChapters(book: Book): Promise<BookChapter[]> {
    if (book.origin === 'loc_book') return this.store.getChapters(book.bookUrl);
    const source = this.store.getBookSource(book.origin);
    if (!source || !source.ruleToc?.chapterList) {
      this.markBookUpdateError(book.bookUrl);
      throw new Error(`书源 ${book.originName} 缺少目录规则`);
    }

    try {
      let currentBook = book;
      if (!currentBook.tocUrl) {
        currentBook = await this.fetchBookInfo(book);
      }

      const chapters: BookChapter[] = [];
      const seenUrls = new Set<string>();
      let nextUrl: string | null = currentBook.tocUrl || currentBook.bookUrl;
      let pageGuard = 0;

      while (nextUrl && pageGuard < 30 && !seenUrls.has(nextUrl)) {
        seenUrls.add(nextUrl);
        pageGuard++;
        const ctx: RuleContext = {
          baseUrl: nextUrl,
          source,
          book: currentBook,
          variables: {},
          store: this.store,
        };
        const spec = buildUrlSpec(nextUrl, ctx);
        const { body, finalUrl } = await executeNetworkRequest(spec, ctx);
        ctx.baseUrl = finalUrl;

        let workBody = body;
        if (source.ruleToc.preUpdateJs) {
          const pre = await this.jsRuntime.execute({
            source,
            code: source.ruleToc.preUpdateJs,
            includeLoginJs: true,
            result: workBody,
            baseUrl: finalUrl,
            book: currentBook,
            variables: ctx.variables,
            mainWindow: this.mainWindow,
          });
          if (pre.ok && typeof pre.value === 'string' && pre.value.trim()) workBody = pre.value;
          if (pre.variables) Object.assign(ctx.variables, pre.variables);
        }

        const reverse = source.ruleToc.chapterList.startsWith('-');
        const listRule = reverse ? source.ruleToc.chapterList.slice(1) : source.ruleToc.chapterList;
        const { elements: rawItems, updatedBookType } = await this.evalElementsPipelineAsync(
          workBody,
          listRule,
          ctx,
          { source },
        );
        if (updatedBookType !== undefined) {
          currentBook.type = updatedBookType;
          currentBook.mediaType = mediaTypeFromBookType(updatedBookType);
        }
        const items = reverse ? rawItems.reverse() : rawItems;

        const chUrls = await this.evalFieldForItemsAsync(
          items,
          source.ruleToc.chapterUrl,
          ctx,
          source,
        );

        for (let i = 0; i < items.length; i++) {
          const el = items[i];
          const title = evaluateStringRule(el, source.ruleToc.chapterName, ctx).trim();
          const rawUrl = (chUrls[i] || '').trim();
          if (!title) continue;
          const chUrl = rawUrl
            ? /^data:/i.test(rawUrl)
              ? rawUrl
              : resolveUrl(finalUrl, rawUrl)
            : `${finalUrl}#ch-${chapters.length}`;
          const isVolume = source.ruleToc.isVolume
            ? Boolean(evaluateStringRule(el, source.ruleToc.isVolume, ctx))
            : false;
          chapters.push({
            url: chUrl,
            title,
            bookUrl: currentBook.bookUrl,
            baseUrl: finalUrl,
            index: chapters.length,
            isVolume,
          });
        }

        if (source.ruleToc.nextTocUrl) {
          const rawNext = await this.evalStringPipelineAsync(
            workBody,
            source.ruleToc.nextTocUrl,
            ctx,
            { source },
          );
          nextUrl = rawNext
            ? /^data:/i.test(rawNext)
              ? rawNext
              : resolveUrl(finalUrl, rawNext)
            : null;
        } else {
          nextUrl = null;
        }
      }

      if (chapters.length > 0) {
        this.store.saveChapters(currentBook.bookUrl, chapters);
        const prevCount = currentBook.totalChapterNum || 0;
        currentBook.type = (currentBook.type || BookType.text) & ~BookType.updateError;
        currentBook.totalChapterNum = chapters.length;
        currentBook.latestChapterTitle = chapters[chapters.length - 1].title;
        currentBook.latestChapterTime = Date.now();
        currentBook.lastCheckTime = Date.now();
        currentBook.lastCheckCount = Math.max(0, chapters.length - prevCount);
        this.store.saveBook(currentBook);
      } else {
        this.markBookUpdateError(currentBook.bookUrl);
      }
      return chapters;
    } catch (err) {
      this.markBookUpdateError(book.bookUrl);
      throw err;
    }
  }

  /** 执行正文/详情页内嵌交互脚本（段评气泡、神评论、本章说、书籍讨论 showCmt(...) 等） */
  async runSourceContentAction(
    source: BookSource,
    actionJs: string,
    book?: Partial<Book>,
    chapter?: Partial<BookChapter>,
  ): Promise<JsExecutionOutcome> {
    const code = (actionJs || '').trim();
    if (!code) {
      return {
        ok: false,
        value: null,
        error: '空交互脚本',
        toasts: [],
        logs: [],
        refreshExplore: false,
        reLoginView: false,
      };
    }
    if (/^https?:\/\//i.test(code)) {
      return this.jsRuntime.execute({
        source,
        code: `java.showBrowser(${JSON.stringify(code)}, '', '', '');`,
        includeLoginJs: false,
        book,
        chapter,
        mainWindow: this.mainWindow,
      });
    }
    return this.jsRuntime.execute({
      source,
      code,
      includeLoginJs: true,
      book,
      chapter,
      baseUrl: chapter?.url || book?.bookUrl || source.bookSourceUrl,
      mainWindow: this.mainWindow,
    });
  }

  async fetchChapterContent(
    book: Book,
    chapter: BookChapter,
    forceRefresh = false,
    retryAttempt = 0,
    silent = false,
  ): Promise<{
    rawContent: string;
    cleanText: string;
    audioUrl?: string;
    videoUrl?: string;
    mediaHeaders?: Record<string, string>;
    updatedBook?: Book;
    paragraphs: ParsedChapterParagraph[];
  }> {
    let cached = !forceRefresh ? this.store.getChapterContent(book.bookUrl, chapter.index) : null;
    if (cached !== null) {
      // 对齐 Android BookContent.kt：空缓存文件绝不视为有效命中，强制重新拉取
      const trimmed = cached.trim();
      if (!trimmed) {
        cached = null;
      } else {
        // Signed video/audio CDN URLs expire after ~20-30 min; auto-refresh stale media cache
        const isMediaCache =
          book.mediaType === 3 ||
          book.mediaType === 1 ||
          trimmed.startsWith('[VIDEO_URL]') ||
          trimmed.startsWith('[AUDIO_URL]') ||
          looksLikeVideoUrl(trimmed) ||
          looksLikeAudioUrl(trimmed, false);
        if (isMediaCache && book.origin !== 'loc_book') {
          const mtime = this.store.getChapterContentMtime(book.bookUrl, chapter.index);
          if (mtime > 0 && Date.now() - mtime > MEDIA_URL_CACHE_TTL_MS) {
            cached = null;
          }
        }
      }
    }
    if (cached !== null) {
      return this.postProcessChapter(book, chapter, cached);
    }

    if (book.origin === 'loc_book') {
      return this.postProcessChapter(book, chapter, '（本地章节内容缺失）');
    }

    const source = this.store.getBookSource(book.origin);
    if (!source || !source.ruleContent?.content) {
      throw new Error(`书源 ${book.originName} 缺少正文规则`);
    }

    const parts: string[] = [];
    let nextUrl: string | null = chapter.url;
    const seen = new Set<string>();
    let audioUrl: string | undefined;
    let videoUrl: string | undefined;
    let pageGuard = 0;

    while (nextUrl && pageGuard < 20 && !seen.has(nextUrl)) {
      seen.add(nextUrl);
      pageGuard++;
      const ctx: RuleContext = {
        baseUrl: nextUrl,
        source,
        book,
        chapter,
        variables: {},
        store: this.store,
      };
      const spec = buildUrlSpec(nextUrl, ctx);
      let body = '';
      let finalUrl = spec.url;

      if (source.ruleContent.webJs || source.ruleContent.sourceRegex || spec.webView) {
        const wv = await fetchWithWebView({
          url: spec.url,
          headers: spec.headers,
          webJs: source.ruleContent.webJs || spec.webJs,
          sourceRegex: source.ruleContent.sourceRegex,
        });
        body = wv.jsResult || wv.html;
        finalUrl = wv.finalUrl;
        if (wv.matchedResourceUrl) {
          if (book.mediaType === 3 || looksLikeVideoUrl(wv.matchedResourceUrl)) {
            videoUrl = wv.matchedResourceUrl;
          } else {
            audioUrl = wv.matchedResourceUrl;
          }
        }
      } else {
        const res = await executeNetworkRequest(spec, ctx);
        body = res.body;
        finalUrl = res.finalUrl;
      }

      ctx.baseUrl = finalUrl;
      let segment = await this.evalStringPipelineAsync(body, source.ruleContent.content, ctx, {
        source,
        extraGlobals: { title: chapter.title },
        silent,
        mangaContent: (book.mediaType ?? mediaTypeFromBookType(book.type)) === 2,
      });

      // Apply source-level replaceRegex
      if (source.ruleContent.replaceRegex && segment) {
        const segs = source.ruleContent.replaceRegex.split('##');
        if (segs[0]) {
          try {
            segment = segment.replace(new RegExp(segs[0], 'gm'), segs[1] ?? '');
          } catch {
            // ignore bad source regex
          }
        }
      }

      const trimmedSeg = segment.trim();
      if (!audioUrl && looksLikeAudioUrl(trimmedSeg, book.mediaType === 1)) {
        audioUrl = trimmedSeg;
      } else if (
        !videoUrl &&
        (book.mediaType === 3
          ? looksLikeSingleHttpUrl(parseLegadoUrlAndOptions(trimmedSeg).url)
          : looksLikeVideoUrl(trimmedSeg))
      ) {
        videoUrl = trimmedSeg;
      }

      if (segment) parts.push(segment);

      if (source.ruleContent.nextContentUrl) {
        const rawNext = evaluateStringRule(body, source.ruleContent.nextContentUrl, ctx).trim();
        nextUrl = rawNext ? resolveUrl(finalUrl, rawNext) : null;
      } else {
        nextUrl = null;
      }
    }

    const joined = parts.join('\n');
    let finalContent = joined;
    if (videoUrl && !joined.includes(videoUrl)) {
      finalContent = `[VIDEO_URL]${videoUrl}\n${joined}`;
    } else if (audioUrl && !joined.includes(audioUrl)) {
      finalContent = `[AUDIO_URL]${audioUrl}\n${joined}`;
    }
    // 对齐 Android BookContent.kt:204-208：绝不把空正文/空音频写入缓存，避免永久毒化章节
    if (!chapter.isVolume && !finalContent.trim() && !audioUrl && !videoUrl) {
      if (retryAttempt < 1) {
        await new Promise((r) => setTimeout(r, 450));
        return this.fetchChapterContent(book, chapter, true, retryAttempt + 1, silent);
      }
      throw new Error('书源返回内容为空，请点击刷新重试');
    }
    if (finalContent.trim()) {
      this.store.saveChapterContent(book.bookUrl, chapter.index, finalContent);
    }
    return this.postProcessChapter(book, chapter, finalContent);
  }

  /** 对正文执行全局替换净化规则、提取段评气泡/神评图/本章说/小说插图/视频音频直链，以及合并阅读C「书源融合」overlay */
  postProcessChapter(
    book: Book,
    chapter: BookChapter,
    rawContent: string,
  ): {
    rawContent: string;
    cleanText: string;
    audioUrl?: string;
    videoUrl?: string;
    mediaHeaders?: Record<string, string>;
    updatedBook?: Book;
    paragraphs: ParsedChapterParagraph[];
  } {
    let working = rawContent;
    let audioUrl: string | undefined;
    let videoUrl: string | undefined;
    let mediaHeaders: Record<string, string> | undefined;
    let updatedBook: Book | undefined;

    const videoMatch = working.match(/^\[VIDEO_URL\](.+)\r?\n?/);
    if (videoMatch) {
      const cleaned = cleanAndRegisterMediaUrl(chapter.baseUrl || chapter.url, videoMatch[1].trim());
      videoUrl = cleaned.url;
      mediaHeaders = cleaned.headers;
      working = working.slice(videoMatch[0].length);
    }

    const audioMatch = working.match(/^\[AUDIO_URL\](.+)\r?\n?/);
    if (audioMatch) {
      const cleaned = cleanAndRegisterMediaUrl(chapter.baseUrl || chapter.url, audioMatch[1].trim());
      audioUrl = cleaned.url;
      if (audioUrl) registerAudioMediaUrl(audioUrl);
      mediaHeaders = cleaned.headers;
      working = working.slice(audioMatch[0].length);
    }

    // Detect single-line direct audio / video URL in raw content (e.g. 听书 / 短剧)
    const trimmedWorking = working.trim();
    const parsedDirect = parseLegadoUrlAndOptions(trimmedWorking);
    if (!audioUrl && !videoUrl && looksLikeAudioUrl(trimmedWorking, book.mediaType === 1)) {
      const cleaned = cleanAndRegisterMediaUrl(chapter.baseUrl || chapter.url, trimmedWorking);
      audioUrl = cleaned.url;
      if (audioUrl) registerAudioMediaUrl(audioUrl);
      mediaHeaders = cleaned.headers;
      working = '';
      if (book.mediaType !== 1 || (book.type & BookType.audio) === 0) {
        updatedBook = {
          ...book,
          type: (book.type & ~BookType.text) | BookType.audio,
          mediaType: 1,
        };
        this.store.saveBook(updatedBook);
      }
    } else if (
      !videoUrl &&
      !audioUrl &&
      (book.mediaType === 3 ? looksLikeSingleHttpUrl(parsedDirect.url) : looksLikeVideoUrl(trimmedWorking))
    ) {
      const cleaned = cleanAndRegisterMediaUrl(chapter.baseUrl || chapter.url, trimmedWorking);
      videoUrl = cleaned.url;
      mediaHeaders = cleaned.headers;
      working = '';
      // Auto-upgrade legacy/stale book type if chapter resolved to a video stream!
      if (book.mediaType !== 3 || (book.type & BookType.video) === 0) {
        updatedBook = {
          ...book,
          type: (book.type & ~BookType.text) | BookType.video,
          mediaType: 3,
        };
        this.store.saveBook(updatedBook);
      }
    }

    // Apply user ReplaceRules (if enabled on book, and not video/audio-only)
    if (working && book.readConfig?.useReplaceRule !== false) {
      working = this.applyReplaceRules(working, book, false);
    }

    // Merge AudioTextFusion overlay bubbles if present in chapter.variable
    let fusionMeta: AudioTextFusionMeta | null = null;
    if (chapter.variable) {
      try {
        const v = JSON.parse(chapter.variable) as { audioTextFusion?: AudioTextFusionMeta };
        if (v.audioTextFusion) fusionMeta = v.audioTextFusion;
      } catch {
        // ignore
      }
    }

    const baseUrl = chapter.baseUrl || chapter.url || book.bookUrl;
    const clean = htmlToCleanText(working);
    const lines = clean.split('\n').filter((l) => l.trim().length > 0);
    const paragraphs: ParsedChapterParagraph[] = [];

    for (let rawIdx = 0; rawIdx < lines.length; rawIdx++) {
      const rawLine = lines[rawIdx];
      const idx = paragraphs.length;
      const bubbles: ReviewBubble[] = [];
      const images: string[] = [];
      const richImages: RichContentImage[] = [];
      let rawUseHtml: string | undefined;

      // Extract <usehtml>...</usehtml>
      let line = rawLine.replace(/<usehtml>([\s\S]*?)<\/usehtml>/gi, (_m, inner: string) => {
        rawUseHtml = inner;
        const onclickMatch = inner.match(/@onclick:([\s\S]*?)(?:<\/button>|<\/a>|"|$)/i);
        const clickMatch = inner.match(/href=["']([^"']+)["']|data-url=["']([^"']+)["']/i);
        const countMatch = inner.match(/>(\d+)</);
        const clickJs = onclickMatch?.[1]?.trim();
        const clickUrl = clickMatch?.[1] || clickMatch?.[2];
        if (clickJs || clickUrl || countMatch) {
          bubbles.push({
            id: `usehtml-${idx}-${bubbles.length}`,
            paragraphIndex: idx,
            count: countMatch ? parseInt(countMatch[1], 10) : 0,
            clickUrl,
            clickJs,
            rawHtml: inner,
            sourceBookUrl: book.bookUrl,
            sourceChapterUrl: chapter.url,
            protocol: 'webview',
          });
        }
        return '';
      });

      // Extract <img ...> — 1:1 Android TextChapterLayout semantics:
      // 1) Inline review bubble (style=text / data:image/svg+xml with click/js) -> bubbles[]
      // 2) Full-width clickable image card (神评论 / 本章说 qtbzs, style=FULL with click/js) -> richImages[]
      // 3) Normal illustration / novel image / manga panel (even with ,{headers:{...}}) -> richImages[] & images[]
      line = replaceImgTags(line, (_m, attrs: string) => {
        const rawSrc = extractImgAttrSrc(attrs);
        const alt = extractImgAttr(attrs, 'alt');
        if (!rawSrc) return '';

        const parsed = parseLegadoUrlAndOptions(rawSrc);
        const decodedUrl = decodeHtmlUrlEntities(parsed.url);
        const cleanSrc = decodedUrl
          ? /^data:/i.test(decodedUrl)
            ? decodedUrl
            : resolveUrl(baseUrl, decodedUrl)
          : '';
        if (!cleanSrc) return '';

        const { options } = parsed;
        if (options.headers) {
          registerMediaHeaders(cleanSrc, options.headers);
        }

        const clickJs = (options.click || options.js || '').trim() || undefined;
        const styleLower = (options.style || '').toLowerCase();
        const typeLower = (options.type || '').toLowerCase();
        const urlFromJs = clickJs?.match(/https?:\/\/[^'"\s)]+/i)?.[0];
        const isSvgData = /^data:image\/svg\+xml/i.test(cleanSrc);

        // Case 1: Inline paragraph review bubble (段评气泡)
        const isInlineBubble =
          styleLower === 'text' ||
          (isSvgData && (Boolean(clickJs) || cleanSrc.includes('idea_comment'))) ||
          cleanSrc.includes('idea_comment');

        if (isInlineBubble) {
          const svgInfo = isSvgData ? extractSvgBubbleCount(cleanSrc) : { count: 0 };
          const count = typeof options.count === 'number' ? options.count : svgInfo.count;
          bubbles.push({
            id: `bubble-${idx}-${bubbles.length}`,
            paragraphIndex: idx,
            count,
            label: svgInfo.label,
            clickUrl: urlFromJs,
            clickJs,
            svgSrc: isSvgData ? cleanSrc : undefined,
            sourceBookUrl: book.bookUrl,
            sourceChapterUrl: chapter.url,
            protocol: urlFromJs?.includes('idea_comment') ? 'idea_comment' : 'webview',
          });
          return '';
        }

        // Case 2: Full-width clickable image card (神评论 / 本章说 / 交互图片)
        if (clickJs) {
          let kind: RichContentImage['kind'] = 'action';
          if (typeLower === 'qtbzs' || clickJs.includes('本章说') || cleanSrc.includes('chapter_review')) {
            kind = 'chapter_review';
          } else if (clickJs.includes('段评') || cleanSrc.includes('god')) {
            kind = 'god';
          }
          richImages.push({
            src: cleanSrc,
            clickJs,
            clickUrl: urlFromJs,
            style: options.style || 'FULL',
            kind,
            headers: options.headers,
            alt: alt || (kind === 'chapter_review' ? '本章说' : kind === 'god' ? '神评论' : '查看详情'),
          });
          return '';
        }

        // Case 3: Normal novel image / manga page
        images.push(cleanSrc);
        richImages.push({
          src: cleanSrc,
          style: options.style,
          kind: 'normal',
          headers: options.headers,
          alt,
        });
        return '';
      });

      const trimmedText = line.trim();
      if (!trimmedText && images.length === 0 && richImages.length === 0 && bubbles.length === 0 && !rawUseHtml) {
        continue;
      }

      paragraphs.push({
        index: idx,
        text: trimmedText,
        images,
        richImages,
        bubbles,
        rawUseHtml,
      });
    }

    // Inject fused review bubbles onto matching lyric/text paragraphs without mutating stored content
    if (fusionMeta?.insertions?.length) {
      for (const ins of fusionMeta.insertions) {
        let seenOcc = 0;
        for (const p of paragraphs) {
          if (p.text.includes(ins.anchor)) {
            if (seenOcc === ins.occurrence) {
              p.bubbles.push({
                id: `fused-${p.index}-${p.bubbles.length}`,
                paragraphIndex: p.index,
                count: ins.count ?? 0,
                clickUrl: ins.clickUrl,
                rawHtml: ins.payload,
                sourceBookUrl: ins.textBookUrl,
                sourceChapterUrl: ins.textChapterUrl,
                protocol: ins.clickUrl?.includes('idea_comment') ? 'idea_comment' : 'webview',
              });
              break;
            }
            seenOcc++;
          }
        }
      }
    }

    return {
      rawContent: working,
      cleanText: paragraphs.map((p) => p.text).filter(Boolean).join('\n'),
      audioUrl,
      videoUrl,
      mediaHeaders,
      updatedBook,
      paragraphs,
    };
  }

  applyReplaceRules(text: string, book: Book, isTitle: boolean): string {
    const rules = this.store
      .getReplaceRules()
      .filter((r) => r.isEnabled && (isTitle ? r.scopeTitle : r.scopeContent))
      .sort((a, b) => a.order - b.order);

    let out = text;
    for (const rule of rules) {
      if (!this.matchesScope(rule, book)) continue;
      try {
        if (rule.isRegex) {
          out = out.replace(new RegExp(rule.pattern, 'gm'), rule.replacement);
        } else {
          out = out.split(rule.pattern).join(rule.replacement);
        }
      } catch {
        // ignore invalid regex
      }
    }
    return out;
  }

  private matchesScope(rule: ReplaceRule, book: Book): boolean {
    if (rule.excludeScope && rule.excludeScope.trim()) {
      const excl = rule.excludeScope.split(',').map((s) => s.trim()).filter(Boolean);
      if (excl.some((e) => e === book.name || e === book.origin)) return false;
    }
    if (!rule.scope || !rule.scope.trim()) return true;
    const scopes = rule.scope.split(',').map((s) => s.trim()).filter(Boolean);
    return scopes.some((s) => s === book.name || s === book.origin || book.name.includes(s));
  }

  /**
   * 阅读C 独有能力：书源融合（AudioTextFusion）
   * 将 1 本有声书与 1 本文本书的已缓存章节做两层匹配（章节标题归一化+区间章节号 -> 段落锚点+出现次序），
   * 提取文本书评论气泡以 overlay 写入有声章节 variable["audioTextFusion"]，不污染原正文/字幕。
   */
  fuseAudioAndTextBooks(
    audioBookUrl: string,
    textBookUrl: string,
  ): { matchedChapters: number; fusedBubbles: number } {
    const audioBook = this.store.getBook(audioBookUrl);
    const textBook = this.store.getBook(textBookUrl);
    if (!audioBook || !textBook) throw new Error('找不到要融合的书籍');

    const audioChapters = this.store.getChapters(audioBookUrl);
    const textChapters = this.store.getChapters(textBookUrl);
    if (!audioChapters.length || !textChapters.length) {
      throw new Error('请先确保两本书都已加载目录并缓存部分章节');
    }

    const normTitle = (t: string) =>
      t
        .replace(/第[零一二三四五六七八九十百千万0-9]+[章回节话]/g, '')
        .replace(/[\s\-_:：()（）【】[\]]+/g, '')
        .toLowerCase();

    let matchedChapters = 0;
    let fusedBubbles = 0;

    for (let i = 0; i < audioChapters.length; i++) {
      const aCh = audioChapters[i];
      const aContent = this.store.getChapterContent(audioBookUrl, aCh.index);
      if (!aContent) continue;

      // Match text chapter by normalized title or fallback to same index
      const targetNorm = normTitle(aCh.title);
      let tCh = textChapters.find((c) => targetNorm && normTitle(c.title) === targetNorm);
      if (!tCh && i < textChapters.length) tCh = textChapters[i];
      if (!tCh) continue;

      const tContent = this.store.getChapterContent(textBookUrl, tCh.index);
      if (!tContent) continue;

      const parsedText = this.postProcessChapter(textBook, tCh, tContent);
      const insertions: AudioTextOverlayInsertion[] = [];
      const seenAnchor = new Map<string, number>();

      for (const p of parsedText.paragraphs) {
        if (!p.bubbles.length || p.text.length < 4) continue;
        const anchor = p.text.slice(0, Math.min(14, p.text.length));
        const occ = seenAnchor.get(anchor) ?? 0;
        seenAnchor.set(anchor, occ + 1);

        for (const b of p.bubbles) {
          insertions.push({
            anchor,
            occurrence: occ,
            payload: b.rawHtml || '',
            textBookUrl,
            textChapterUrl: tCh.url,
            count: b.count,
            clickUrl: b.clickUrl,
          });
          fusedBubbles++;
        }
      }

      if (insertions.length > 0) {
        let varObj: Record<string, unknown> = {};
        try {
          if (aCh.variable) varObj = JSON.parse(aCh.variable);
        } catch {
          varObj = {};
        }
        varObj.audioTextFusion = {
          textBookUrl,
          textBookName: textBook.name,
          textChapterUrl: tCh.url,
          textChapterTitle: tCh.title,
          fusedAt: Date.now(),
          insertions,
        } satisfies AudioTextFusionMeta;
        aCh.variable = JSON.stringify(varObj);
        matchedChapters++;
      }
    }

    this.store.saveChapters(audioBookUrl, audioChapters);
    return { matchedChapters, fusedBubbles };
  }

  /** 取消有声书上的书源融合 overlay */
  clearAudioTextFusion(audioBookUrl: string): number {
    const chapters = this.store.getChapters(audioBookUrl);
    let cleared = 0;
    for (const ch of chapters) {
      if (!ch.variable) continue;
      try {
        const obj = JSON.parse(ch.variable) as Record<string, unknown>;
        if (obj.audioTextFusion) {
          delete obj.audioTextFusion;
          ch.variable = Object.keys(obj).length ? JSON.stringify(obj) : undefined;
          cleared++;
        }
      } catch {
        // ignore
      }
    }
    this.store.saveChapters(audioBookUrl, chapters);
    return cleared;
  }

  /** 从网址导入书源 JSON */
  async importSourcesFromUrl(url: string): Promise<{ added: number; updated: number; total: number }> {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) throw new Error(`下载书源失败: HTTP ${res.status}`);
    const text = await res.text();
    const parsed = JSON.parse(text);
    const list: BookSource[] = Array.isArray(parsed) ? parsed : [parsed];
    return this.store.saveBookSources(list);
  }
}
