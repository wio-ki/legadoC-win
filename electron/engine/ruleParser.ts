import vm from 'node:vm';
import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import { JSONPath } from 'jsonpath-plus';
import xpath from 'xpath';
import { DOMParser } from '@xmldom/xmldom';
import iconv from 'iconv-lite';
import type { Book, BookChapter, BookSource } from '../../shared/types';
import { getCookiesForUrl, setCookieForUrl, fetchWithWebView } from './webViewFetcher';
import type { LegadoStore } from '../store';

export interface RuleContext {
  baseUrl: string;
  source?: BookSource;
  book?: Partial<Book>;
  chapter?: Partial<BookChapter>;
  variables: Record<string, string>;
  store?: LegadoStore;
}

export interface ParsedUrlSpec {
  url: string;
  method: 'GET' | 'POST';
  body?: string;
  headers: Record<string, string>;
  charset?: string;
  webView?: boolean;
  webJs?: string;
  retry?: number;
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export function resolveUrl(baseUrl: string, relativeUrl: string): string {
  const rel = (relativeUrl || '').trim();
  if (!rel) return '';
  if (/^(https?:|data:|file:|blob:|javascript:)/i.test(rel)) return rel;
  if (rel.startsWith('//')) {
    const proto = baseUrl.startsWith('http://') ? 'http:' : 'https:';
    return `${proto}${rel}`;
  }
  try {
    return new URL(rel, baseUrl || 'https://example.com').href;
  } catch {
    return rel;
  }
}

export function parseHeaderJson(headerStr?: string): Record<string, string> {
  if (!headerStr || !headerStr.trim()) return {};
  try {
    const parsed = JSON.parse(headerStr);
    if (parsed && typeof parsed === 'object') {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        out[k] = String(v);
      }
      return out;
    }
  } catch {
    // ignore invalid header JSON
  }
  return {};
}

/**
 * 解析阅读 3.0 / 阅读C 的 AnalyzeUrl 语法：
 * 支持 `https://host/search?q={{key}}&page={{page}},{"method":"POST","body":"...","headers":{...},"charset":"gbk","webView":true}`
 */
export function buildUrlSpec(
  rawRule: string,
  ctx: RuleContext,
  params: { key?: string; page?: number } = {},
): ParsedUrlSpec {
  let text = (rawRule || '').trim();
  const baseHeaders = {
    'User-Agent': DEFAULT_UA,
    ...parseHeaderJson(ctx.source?.header),
  };

  // Pre-evaluate @js: or <js>...</js> on URL rule itself
  if (text.startsWith('@js:') || text.includes('<js>')) {
    const jsOut = evalEmbeddedJs(text, '', ctx, {
      key: params.key ?? '',
      page: params.page ?? 1,
    });
    text = String(jsOut ?? '').trim();
  }

  // Split URL and trailing JSON options `url,{...}`
  let urlPart = text;
  let optObj: Record<string, unknown> = {};
  const optMatch = text.match(/,\s*(\{[\s\S]*\})\s*$/);
  if (optMatch && optMatch.index !== undefined) {
    urlPart = text.slice(0, optMatch.index).trim();
    try {
      const optJson = interpolateTemplate(optMatch[1], ctx, params);
      optObj = JSON.parse(optJson) as Record<string, unknown>;
    } catch {
      // keep raw
    }
  }

  const charset = typeof optObj.charset === 'string' ? optObj.charset : undefined;
  const encodeKey = (k: string) => {
    if (!charset || /^utf-?8$/i.test(charset)) return encodeURIComponent(k);
    try {
      const buf = iconv.encode(k, charset);
      return Array.from(buf)
        .map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`)
        .join('');
    } catch {
      return encodeURIComponent(k);
    }
  };

  const replaceVars = (s: string, encodeForUrl: boolean) => {
    let out = interpolateTemplate(s, ctx, params, encodeForUrl ? encodeKey : undefined);
    if (params.key !== undefined) {
      out = out.replace(/\{\{\s*key\s*\}\}/g, encodeForUrl ? encodeKey(params.key) : params.key);
      out = out.replace(/searchKey/g, encodeForUrl ? encodeKey(params.key) : params.key);
    }
    if (params.page !== undefined) {
      out = out.replace(/\{\{\s*page\s*\}\}/g, String(params.page));
      out = out.replace(/searchPage/g, String(params.page));
    }
    return out;
  };

  // Keep data: URL intact without mangling base64 payload or trailing JSON options
  const isDataUrl = /^data:/i.test(urlPart);
  const resolvedUrl = isDataUrl
    ? urlPart
    : resolveUrl(ctx.baseUrl || ctx.source?.bookSourceUrl || '', replaceVars(urlPart, true));
  const method = String(optObj.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
  let body: string | undefined;
  if (optObj.body !== undefined && optObj.body !== null) {
    body =
      typeof optObj.body === 'string'
        ? replaceVars(optObj.body, false)
        : JSON.stringify(optObj.body);
  }
  const extraHeaders: Record<string, string> = {};
  if (optObj.headers && typeof optObj.headers === 'object') {
    for (const [k, v] of Object.entries(optObj.headers as Record<string, unknown>)) {
      extraHeaders[k] = String(v);
    }
  }
  return {
    url: resolvedUrl,
    method,
    body,
    headers: { ...baseHeaders, ...extraHeaders },
    charset,
    webView: Boolean(optObj.webView),
    webJs: typeof optObj.webJs === 'string' ? optObj.webJs : undefined,
    retry: typeof optObj.retry === 'number' ? optObj.retry : 1,
  };
}

export async function executeNetworkRequest(
  spec: ParsedUrlSpec,
  ctx?: RuleContext,
): Promise<{ body: string; finalUrl: string; status: number }> {
  // 阅读 3.0 / 阅读C 标准 data: URL 协议：不发网络请求，将解码后的字节转为十六进制 HEX 字符串返回（供 java.hexDecodeToString 解析）
  if (/^data:/i.test(spec.url)) {
    const commaIdx = spec.url.indexOf(',');
    if (commaIdx >= 0) {
      const meta = spec.url.slice(5, commaIdx);
      const dataPart = spec.url.slice(commaIdx + 1);
      const buf = /;base64/i.test(meta)
        ? Buffer.from(dataPart, 'base64')
        : Buffer.from(decodeURIComponent(dataPart), 'utf8');
      return { body: buf.toString('hex'), finalUrl: spec.url, status: 200 };
    }
    return { body: '', finalUrl: spec.url, status: 200 };
  }

  if (spec.webView) {
    const res = await fetchWithWebView({
      url: spec.url,
      headers: spec.headers,
      webJs: spec.webJs,
    });
    return { body: res.jsResult || res.html, finalUrl: res.finalUrl, status: 200 };
  }

  const headers: Record<string, string> = { ...spec.headers };
  if (ctx?.source?.enabledCookieJar !== false && !headers.Cookie && !headers.cookie) {
    const cookie = await getCookiesForUrl(spec.url);
    if (cookie) headers.Cookie = cookie;
  }
  if (spec.method === 'POST' && !headers['Content-Type'] && !headers['content-type']) {
    headers['Content-Type'] = spec.body?.trim().startsWith('{')
      ? 'application/json; charset=utf-8'
      : 'application/x-www-form-urlencoded; charset=utf-8';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const res = await fetch(spec.url, {
      method: spec.method,
      headers,
      body: spec.method === 'POST' ? spec.body : undefined,
      redirect: 'follow',
      signal: controller.signal,
    });

    // Save Set-Cookie into source cookie jar
    const setCookie = res.headers.get('set-cookie');
    if (setCookie && ctx?.source?.enabledCookieJar !== false) {
      await setCookieForUrl(res.url || spec.url, setCookie);
    }

    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    const detectedCharset =
      spec.charset ||
      extractCharset(res.headers.get('content-type') || '', buf.slice(0, 2048).toString('latin1'));
    const body = decodeBuffer(buf, detectedCharset);
    return { body, finalUrl: res.url || spec.url, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

function extractCharset(contentType: string, headAscii: string): string {
  const ctMatch = contentType.match(/charset=([^\s;]+)/i);
  if (ctMatch) return ctMatch[1].replace(/['"]/g, '');
  const metaMatch = headAscii.match(/charset=["']?([a-zA-Z0-9_-]+)/i);
  if (metaMatch) return metaMatch[1];
  return 'utf-8';
}

export function decodeBuffer(buf: Buffer, charset = 'utf-8'): string {
  const cs = charset.toLowerCase();
  if (cs === 'utf-8' || cs === 'utf8') {
    return buf.toString('utf8');
  }
  if (iconv.encodingExists(cs)) {
    return iconv.decode(buf, cs);
  }
  return buf.toString('utf8');
}

// ==================== JS / Rhino 兼容桥（java.* / cookie / cache） ====================

function buildJavaBridge(ctx: RuleContext, currentContent: string) {
  return {
    getString(rule: string, isUrl = false): string {
      const v = evaluateStringRule(currentContent, rule, ctx);
      return isUrl ? resolveUrl(ctx.baseUrl, v) : v;
    },
    getStringList(rule: string, isUrl = false): string[] {
      const list = evaluateListRule(currentContent, rule, ctx);
      return isUrl ? list.map((u) => resolveUrl(ctx.baseUrl, u)) : list;
    },
    getElements(rule: string): string[] {
      return evaluateElementsRule(currentContent, rule, ctx);
    },
    put(key: string, val: unknown): string {
      const s = val === undefined || val === null ? '' : String(val);
      ctx.variables[key] = s;
      return s;
    },
    get(key: string): string {
      return ctx.variables[key] ?? '';
    },
    base64Encode(str: string): string {
      return Buffer.from(String(str ?? ''), 'utf8').toString('base64');
    },
    base64Decode(str: string): string {
      return Buffer.from(String(str ?? ''), 'base64').toString('utf8');
    },
    hexEncodeToString(str: string): string {
      return Buffer.from(String(str ?? ''), 'utf8').toString('hex');
    },
    hexDecodeToString(hex: string): string {
      return Buffer.from(String(hex ?? ''), 'hex').toString('utf8');
    },
    md5Encode(str: string): string {
      return crypto.createHash('md5').update(String(str ?? '')).digest('hex');
    },
    md5Encode16(str: string): string {
      return crypto.createHash('md5').update(String(str ?? '')).digest('hex').slice(8, 24);
    },
    encodeURI(str: string): string {
      return encodeURIComponent(String(str ?? ''));
    },
    htmlFormat(str: string): string {
      return htmlToCleanText(String(str ?? ''));
    },
    aesBase64DecodeToString(data: string, key: string, transformation = 'AES/CBC/PKCS5Padding', iv = ''): string {
      const algo = transformation.toUpperCase().includes('ECB') ? 'aes-128-ecb' : 'aes-128-cbc';
      const keyBuf = Buffer.from(key, 'utf8').subarray(0, 16);
      const ivBuf = algo.endsWith('ecb') ? null : Buffer.from(iv || key, 'utf8').subarray(0, 16);
      const decipher = crypto.createDecipheriv(algo, keyBuf, ivBuf);
      let out = decipher.update(Buffer.from(data, 'base64'));
      out = Buffer.concat([out, decipher.final()]);
      return out.toString('utf8');
    },
    createSymmetricCrypto(transformation: string, key: string, iv = '') {
      const upper = transformation.toUpperCase();
      const keyBuf = Buffer.from(key, 'utf8');
      const bits = keyBuf.length >= 32 ? 256 : keyBuf.length >= 24 ? 192 : 128;
      const mode = upper.includes('ECB') ? 'ecb' : 'cbc';
      const algo = `aes-${bits}-${mode}`;
      const normKey = keyBuf.subarray(0, bits / 8);
      const normIv = mode === 'ecb' ? null : Buffer.from(iv || key, 'utf8').subarray(0, 16);
      return {
        encryptBase64(plain: string) {
          const cipher = crypto.createCipheriv(algo, normKey, normIv);
          return Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
        },
        decryptStr(base64: string) {
          const decipher = crypto.createDecipheriv(algo, normKey, normIv);
          return Buffer.concat([decipher.update(Buffer.from(base64, 'base64')), decipher.final()]).toString('utf8');
        },
      };
    },
    log(msg: unknown) {
      return String(msg ?? '');
    },
    timeFormat(ts: number): string {
      return new Date(ts).toISOString().replace('T', ' ').slice(0, 19);
    },
  };
}

export function evalEmbeddedJs(
  code: string,
  result: unknown,
  ctx: RuleContext,
  extra: Record<string, unknown> = {},
): unknown {
  let jsCode = code.trim();
  if (jsCode.startsWith('@js:')) jsCode = jsCode.slice(4);
  const tagMatch = jsCode.match(/^<js>([\s\S]*?)<\/js>$/i);
  if (tagMatch) jsCode = tagMatch[1];

  const sandbox: Record<string, unknown> = {
    result,
    src: result,
    baseUrl: ctx.baseUrl,
    source: ctx.source ?? {},
    book: ctx.book ?? {},
    chapter: ctx.chapter ?? {},
    java: buildJavaBridge(ctx, typeof result === 'string' ? result : JSON.stringify(result ?? '')),
    cache: {
      get: (k: string) => ctx.store?.getEngineCache(k) ?? ctx.variables[`__cache_${k}`] ?? null,
      put: (k: string, v: string, t = 0) => {
        ctx.variables[`__cache_${k}`] = String(v);
        ctx.store?.putEngineCache(k, String(v), t);
      },
    },
    cookie: {
      getCookie: () => '',
      setCookie: () => undefined,
    },
    JSON,
    Math,
    Date,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
    encodeURI,
    decodeURI,
    parseInt,
    parseFloat,
    String,
    Number,
    Array,
    Object,
    ...extra,
  };

  const wrapped = ctx.source?.jsLib ? `${ctx.source.jsLib}\n${jsCode}` : jsCode;
  try {
    return vm.runInNewContext(wrapped, sandbox, { timeout: 3000 });
  } catch {
    return result;
  }
}

function interpolateTemplate(
  input: string,
  ctx: RuleContext,
  params: { key?: string; page?: number } = {},
  keyEncoder?: (s: string) => string,
): string {
  return input.replace(/\{\{([\s\S]*?)\}\}/g, (_m, expr: string) => {
    const trimmed = expr.trim();
    if (trimmed === 'key') {
      const raw = params.key ?? '';
      return keyEncoder ? keyEncoder(raw) : raw;
    }
    if (trimmed === 'page') return String(params.page ?? 1);
    if (trimmed.startsWith('@get:')) {
      return ctx.variables[trimmed.slice(5).trim()] ?? '';
    }
    if (ctx.variables[trimmed] !== undefined) return ctx.variables[trimmed];
    const evaled = evalEmbeddedJs(trimmed, '', ctx, {
      key: params.key ?? '',
      page: params.page ?? 1,
    });
    return evaled === undefined || evaled === null ? '' : String(evaled);
  });
}

// ==================== 6 模式核心规则引擎 ====================

function processPutAndGet(rule: string, content: string, ctx: RuleContext): string {
  let out = rule;
  // @put:{key:rule, key2:rule2}
  out = out.replace(/@put:\{([\s\S]*?)\}/gi, (_m, inner: string) => {
    try {
      const obj = JSON.parse(`{${inner}}`) as Record<string, string>;
      for (const [k, r] of Object.entries(obj)) {
        ctx.variables[k] = evaluateStringRule(content, r, ctx);
      }
    } catch {
      // simple key:val fallback
      for (const pair of inner.split(',')) {
        const idx = pair.indexOf(':');
        if (idx > 0) {
          const k = pair.slice(0, idx).replace(/["'\s]/g, '');
          const r = pair.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
          ctx.variables[k] = evaluateStringRule(content, r, ctx);
        }
      }
    }
    return '';
  });
  out = out.replace(/@get:\{([^}]+)\}/gi, (_m, k: string) => ctx.variables[k.trim()] ?? '');
  return out.trim();
}

/** 分离末尾的 ##regex##replacement##firstOnly 与 @js: / <js> */
function splitRulePipeline(rule: string): {
  core: string;
  regexPart?: { pattern: string; replacement: string; firstOnly: boolean };
  jsParts: string[];
} {
  let rest = rule.trim();
  const jsParts: string[] = [];

  // Extract <js>...</js>
  rest = rest.replace(/<js>([\s\S]*?)<\/js>/gi, (_m, code: string) => {
    jsParts.push(code);
    return '';
  });

  // Extract @js:...
  const atJsIdx = rest.indexOf('@js:');
  if (atJsIdx >= 0) {
    jsParts.push(rest.slice(atJsIdx + 4));
    rest = rest.slice(0, atJsIdx);
  }

  let regexPart: { pattern: string; replacement: string; firstOnly: boolean } | undefined;
  const hashIdx = rest.indexOf('##');
  if (hashIdx >= 0) {
    const segs = rest.slice(hashIdx + 2).split('##');
    rest = rest.slice(0, hashIdx);
    regexPart = {
      pattern: segs[0] ?? '',
      replacement: segs[1] ?? '',
      firstOnly: segs.length >= 3 && segs[2] !== undefined,
    };
  }

  return { core: rest.trim(), regexPart, jsParts };
}

function applyRegexReplace(
  value: string,
  spec?: { pattern: string; replacement: string; firstOnly: boolean },
): string {
  if (!spec || !spec.pattern) return value;
  try {
    const flags = spec.firstOnly ? 'm' : 'gm';
    const re = new RegExp(spec.pattern, flags);
    if (spec.firstOnly && !spec.replacement) {
      const m = value.match(re);
      return m ? m[0] : '';
    }
    return value.replace(re, spec.replacement);
  } catch {
    return value;
  }
}

function tryParseJson(content: string): unknown | null {
  const s = content.trim();
  if (!s || (s[0] !== '{' && s[0] !== '[')) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function evalJsonRule(content: string, rule: string, asElements = false): string[] {
  const obj = tryParseJson(content);
  if (obj === null) return [];
  let pathExpr = rule.trim();
  if (pathExpr.startsWith('@Json:') || pathExpr.startsWith('@json:')) {
    pathExpr = pathExpr.slice(6).trim();
  }
  if (!pathExpr.startsWith('$')) {
    pathExpr = pathExpr.startsWith('.') || pathExpr.startsWith('[') ? `$${pathExpr}` : `$.${pathExpr}`;
  }
  try {
    let res = JSONPath({ path: pathExpr, json: obj as object, wrap: true }) as unknown[];
    // 阅读 3.0 / 阅读C AnalyzeByJSonPath.getList 规范：$.data 指向数组时自动展开为元素列表
    if (asElements && res.length === 1 && Array.isArray(res[0])) {
      res = res[0];
    }
    return res
      .filter((v) => v !== undefined && v !== null)
      .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)));
  } catch {
    return [];
  }
}

function evalXPathRule(content: string, rule: string): string[] {
  let expr = rule.trim();
  if (expr.toLowerCase().startsWith('@xpath:')) expr = expr.slice(7).trim();
  try {
    const doc = new DOMParser({
      errorHandler: { warning() {}, error() {}, fatalError() {} },
    }).parseFromString(content, 'text/html');
    const nodes = xpath.select(expr, doc);
    if (!Array.isArray(nodes)) {
      return nodes !== undefined && nodes !== null ? [String(nodes)] : [];
    }
    return nodes.map((n: unknown) => {
      if (typeof n === 'string' || typeof n === 'number' || typeof n === 'boolean') return String(n);
      const node = n as { value?: string; textContent?: string; toString(): string };
      if (typeof node.value === 'string') return node.value;
      return node.textContent ?? node.toString();
    });
  } catch {
    return [];
  }
}

/** 将阅读 3.0 Default 语法（class.a.0、id.x、tag.div.-1、text.更多）转为 cheerio 选择器并执行 */
function evalDefaultOrCss(content: string, rule: string, asElements: boolean): string[] {
  let cleanRule = rule.trim();
  if (cleanRule.toLowerCase().startsWith('@css:')) {
    cleanRule = cleanRule.slice(5).trim();
  }

  // Handle JSON content transparently if simple key rule
  const maybeJson = tryParseJson(content);
  if (maybeJson !== null && !cleanRule.includes('@') && /^[a-zA-Z0-9_.$[\]-]+$/.test(cleanRule)) {
    return evalJsonRule(content, cleanRule);
  }

  const $ = cheerio.load(content);
  const parts = cleanRule.split('@').filter((s) => s.length > 0);
  if (parts.length === 0) return asElements ? [content] : [$.text().trim()];

  // Check if last part is an extractor (text/html/ownText/textNodes/all/href/src/...)
  const last = parts[parts.length - 1];
  const isExtractor =
    !asElements &&
    (/^(text|html|all|ownText|textNodes|href|src|alt|title|value|content|data-[a-z0-9_-]+)$/i.test(last) ||
      (parts.length > 1 && !/[.#[\s>:]/.test(last) && !/^(class|tag|id|text|children)\./i.test(last)));

  const selectorParts = isExtractor ? parts.slice(0, -1) : parts;
  const extractor = isExtractor ? last : asElements ? 'outerHtml' : 'text';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let current: cheerio.Cheerio<any>[] = [$.root()];
  for (const step of selectorParts) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const next: cheerio.Cheerio<any>[] = [];
    for (const parent of current) {
      const matched = matchLegadoStep($, parent, step);
      for (const m of matched) next.push(m);
    }
    current = next;
    if (current.length === 0) break;
  }

  const results: string[] = [];
  for (const el of current) {
    if (extractor === 'outerHtml') {
      const h = $.html(el);
      if (h) results.push(h);
    } else if (extractor === 'html' || extractor === 'all') {
      const h = el.html();
      if (h !== null) results.push(h);
    } else if (extractor === 'text') {
      const t = el.text().trim();
      if (t) results.push(t);
    } else if (extractor === 'ownText') {
      const own = el
        .contents()
        .filter((_, n) => n.type === 'text')
        .text()
        .trim();
      if (own) results.push(own);
    } else if (extractor === 'textNodes') {
      const lines: string[] = [];
      el.contents().each((_, n) => {
        if (n.type === 'text') {
          const t = $(n).text().trim();
          if (t) lines.push(t);
        }
      });
      if (lines.length) results.push(lines.join('\n'));
    } else {
      const attr = el.attr(extractor);
      if (attr !== undefined && attr !== '') results.push(attr);
    }
  }
  return results;
}

function matchLegadoStep(
  $: cheerio.CheerioAPI,
  parent: ReturnType<cheerio.CheerioAPI>,
  rawStep: string,
): ReturnType<cheerio.CheerioAPI>[] {
  let step = rawStep.trim();
  let excludeIndices = new Set<number>();

  // Handle !0:1 exclusions
  const exclMatch = step.match(/!([0-9:,-]+)$/);
  if (exclMatch) {
    step = step.slice(0, exclMatch.index).trim();
    for (const tok of exclMatch[1].split(':')) {
      const n = parseInt(tok, 10);
      if (!Number.isNaN(n)) excludeIndices.add(n);
    }
  }

  let cssSelector = step;
  let pickIndex: number | null = null;
  let textFilter: string | null = null;

  if (/^class\./i.test(step)) {
    const segs = step.slice(6).split('.');
    if (segs.length > 1 && /^-?\d+$/.test(segs[segs.length - 1])) {
      pickIndex = parseInt(segs.pop()!, 10);
    }
    cssSelector = segs
      .join(' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((c) => `.${c}`)
      .join('');
  } else if (/^id\./i.test(step)) {
    const segs = step.slice(3).split('.');
    if (segs.length > 1 && /^-?\d+$/.test(segs[segs.length - 1])) {
      pickIndex = parseInt(segs.pop()!, 10);
    }
    cssSelector = `#${segs.join('.')}`;
  } else if (/^tag\./i.test(step)) {
    const segs = step.slice(4).split('.');
    if (segs.length > 1 && /^-?\d+$/.test(segs[segs.length - 1])) {
      pickIndex = parseInt(segs.pop()!, 10);
    }
    cssSelector = segs.join('.');
  } else if (/^text\./i.test(step)) {
    textFilter = step.slice(5);
    cssSelector = '*';
  } else if (/^children/i.test(step)) {
    const segs = step.split('.');
    if (segs.length > 1 && /^-?\d+$/.test(segs[1])) pickIndex = parseInt(segs[1], 10);
    const list = parent.children().toArray().map((n) => $(n));
    return filterByIndex(list, pickIndex, excludeIndices);
  } else {
    // Plain CSS possibly ending with .0 or .-1 (not class name)
    const idxMatch = step.match(/\.(-?\d+)$/);
    if (idxMatch) {
      pickIndex = parseInt(idxMatch[1], 10);
      cssSelector = step.slice(0, idxMatch.index);
    }
  }

  let nodes: ReturnType<cheerio.CheerioAPI>[] = [];
  try {
    const found = cssSelector ? parent.find(cssSelector) : parent;
    nodes = found.toArray().map((n) => $(n));
    if (textFilter) {
      nodes = nodes.filter((el) => el.text().includes(textFilter!));
    }
  } catch {
    nodes = [];
  }
  return filterByIndex(nodes, pickIndex, excludeIndices);
}

function filterByIndex<T>(items: T[], pickIndex: number | null, exclude: Set<number>): T[] {
  if (items.length === 0) return [];
  if (pickIndex !== null) {
    const real = pickIndex < 0 ? items.length + pickIndex : pickIndex;
    return real >= 0 && real < items.length ? [items[real]] : [];
  }
  if (exclude.size > 0) {
    return items.filter((_, i) => !exclude.has(i) && !exclude.has(i - items.length));
  }
  return items;
}

function evalSingleRuleCore(content: string, core: string, asElements: boolean): string[] {
  if (!core) return [content];
  // Handle AllInOne Regex (:pattern)
  if (core.startsWith(':')) {
    try {
      const re = new RegExp(core.slice(1), 'gm');
      const matches: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(content)) !== null) {
        matches.push(m[1] ?? m[0]);
        if (m.index === re.lastIndex) re.lastIndex++;
      }
      return matches;
    } catch {
      return [];
    }
  }
  // Handle XPath
  if (core.startsWith('//') || core.toLowerCase().startsWith('@xpath:')) {
    return evalXPathRule(content, core);
  }
  // Handle JSONPath
  if (core.startsWith('$.') || core.startsWith('$[') || core.toLowerCase().startsWith('@json:')) {
    return evalJsonRule(content, core, asElements);
  }
  // Default / CSS
  return evalDefaultOrCss(content, core, asElements);
}

export function evaluateElementsRule(content: string, rawRule: string | undefined, ctx: RuleContext): string[] {
  if (!rawRule || !rawRule.trim()) return [];
  const rule = processPutAndGet(rawRule, content, ctx);
  const { core, jsParts } = splitRulePipeline(rule);

  let items: string[] = [];
  if (core.includes('||')) {
    for (const branch of core.split('||')) {
      items = evalSingleRuleCore(content, branch.trim(), true);
      if (items.length > 0) break;
    }
  } else if (core.includes('&&')) {
    for (const branch of core.split('&&')) {
      items.push(...evalSingleRuleCore(content, branch.trim(), true));
    }
  } else if (core) {
    items = evalSingleRuleCore(content, core, true);
  } else {
    items = [content];
  }

  if (jsParts.length > 0) {
    let val: unknown = items;
    for (const js of jsParts) {
      val = evalEmbeddedJs(js, val, ctx);
    }
    if (Array.isArray(val)) {
      return val.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
    }
    return val ? [String(val)] : [];
  }
  return items;
}

export function evaluateListRule(content: string, rawRule: string | undefined, ctx: RuleContext): string[] {
  if (!rawRule || !rawRule.trim()) return [];
  const rule = processPutAndGet(rawRule, content, ctx);
  const { core, regexPart, jsParts } = splitRulePipeline(rule);

  let items: string[] = [];
  if (core.includes('||')) {
    for (const branch of core.split('||')) {
      items = evalSingleRuleCore(content, branch.trim(), false);
      if (items.length > 0) break;
    }
  } else if (core.includes('&&')) {
    for (const branch of core.split('&&')) {
      items.push(...evalSingleRuleCore(content, branch.trim(), false));
    }
  } else if (core) {
    items = evalSingleRuleCore(content, core, false);
  } else {
    items = [content];
  }

  if (regexPart) {
    items = items.map((s) => applyRegexReplace(s, regexPart)).filter((s) => s.length > 0);
  }

  if (jsParts.length > 0) {
    let val: unknown = items.length === 1 ? items[0] : items;
    for (const js of jsParts) {
      val = evalEmbeddedJs(js, val, ctx);
    }
    if (Array.isArray(val)) return val.map((v) => String(v ?? ''));
    return val !== undefined && val !== null && val !== '' ? [String(val)] : [];
  }
  return items;
}

export function evaluateStringRule(content: string, rawRule: string | undefined, ctx: RuleContext): string {
  if (!rawRule || !rawRule.trim()) return '';
  // Template string with {{...}}
  if (rawRule.includes('{{') && !rawRule.trim().startsWith('@js:') && !rawRule.trim().startsWith('<js>')) {
    return rawRule.replace(/\{\{([\s\S]*?)\}\}/g, (_m, inner: string) => {
      const expr = inner.trim();
      if (expr.startsWith('@@') || expr.startsWith('@') || expr.startsWith('$') || expr.startsWith('//')) {
        return evaluateStringRule(content, expr.replace(/^@@/, ''), ctx);
      }
      return evaluateStringRule(content, expr, ctx);
    });
  }
  const list = evaluateListRule(content, rawRule, ctx);
  return list.join('\n').trim();
}

/**
 * 扫描并替换 HTML 中的 `<img ...>` 标签：
 * 同时兼容单引号内含未转义 `<svg>...</svg>`（含 `>`）与双引号内含嵌套 JSON 双引号（`src="url,{"click":"..."}"`）的阅读C 书源语法。
 */
export function replaceImgTags(
  input: string,
  replacer: (fullTag: string, attrs: string) => string,
): string {
  if (!input || !/<img\b/i.test(input)) return input;
  let out = '';
  let i = 0;
  const len = input.length;

  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt < 0) {
      out += input.slice(i);
      break;
    }
    if (
      lt + 4 <= len &&
      input.slice(lt, lt + 4).toLowerCase() === '<img' &&
      (lt + 4 === len || /[\s/>]/.test(input[lt + 4]))
    ) {
      out += input.slice(i, lt);
      let j = lt + 4;
      let attrQuote: '' | '"' | "'" = '';
      let braceDepth = 0;
      let endIdx = -1;

      while (j < len) {
        const ch = input[j];
        if (!attrQuote) {
          if (ch === '"' || ch === "'") {
            attrQuote = ch;
          } else if (ch === '>') {
            endIdx = j;
            break;
          }
        } else {
          if (ch === '{') {
            braceDepth++;
          } else if (ch === '}' && braceDepth > 0) {
            braceDepth--;
          } else if (ch === attrQuote && braceDepth === 0) {
            // Check if next non-space token looks like end of tag (`>`, `/>`) or another attr (`name=`)
            const after = input.slice(j + 1);
            if (/^\s*(\/?>|[a-zA-Z_:][a-zA-Z0-9_.:-]*\s*=)/.test(after)) {
              attrQuote = '';
            }
          } else if (ch === '>' && braceDepth === 0 && input[j - 1] === attrQuote) {
            endIdx = j;
            break;
          }
        }
        j++;
      }

      if (endIdx < 0) {
        // Fallback: find next `>`
        endIdx = input.indexOf('>', lt + 4);
      }
      if (endIdx < 0) {
        out += input.slice(lt);
        break;
      }

      const fullTag = input.slice(lt, endIdx + 1);
      const attrs = input.slice(lt + 4, endIdx).replace(/\/$/, '');
      out += replacer(fullTag, attrs);
      i = endIdx + 1;
    } else {
      out += input.slice(i, lt + 1);
      i = lt + 1;
    }
  }
  return out;
}

export function htmlToCleanText(html: string): string {
  if (!html) return '';
  // Preserve <usehtml>...</usehtml> and <img ...> markers FIRST so nested tags inside SVG data URLs aren't broken
  const preserved: string[] = [];
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');

  text = text.replace(/<usehtml>[\s\S]*?<\/usehtml>/gi, (m) => {
    const idx = preserved.push(m) - 1;
    return `__LEGADO_KEEP_${idx}__`;
  });
  text = replaceImgTags(text, (fullTag) => {
    const idx = preserved.push(fullTag) - 1;
    return `__LEGADO_KEEP_${idx}__`;
  });

  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<(p|div|li|h[1-6])[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '');

  text = text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(parseInt(d, 10)));

  text = text.replace(/__LEGADO_KEEP_(\d+)__/g, (_m, i) => preserved[Number(i)] || '');

  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\u3000\s]+/, '').trimEnd())
    .filter((line) => line.length > 0)
    .join('\n');
}
