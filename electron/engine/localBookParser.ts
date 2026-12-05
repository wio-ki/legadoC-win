import fs from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import JSZip from 'jszip';
import * as cheerio from 'cheerio';
import type { Book, BookChapter } from '../../shared/types';
import { BookType } from '../../shared/types';
import { htmlToCleanText } from './ruleParser';
import type { LegadoStore } from '../store';

const CHAPTER_PATTERNS = [
  /^\s*(第[零一二三四五六七八九十百千万亿0-9两]+[章回节卷集部篇话][^\n]{0,45})$/,
  /^\s*((?:Chapter|CHAPTER|Ch\.?)\s*\d+[^\n]{0,45})$/,
  /^\s*(番外[^\n]{0,40}|序章[^\n]{0,40}|楔子[^\n]{0,40}|尾声[^\n]{0,40}|终章[^\n]{0,40})$/,
  /^\s*(\d{1,5}[、.．\s]\s*[^\n]{1,40})$/,
];

function detectTextEncoding(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return 'utf-8';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return 'utf-16le';
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return 'utf-16be';

  // Validate UTF-8 strictly on a sample
  const sample = buf.subarray(0, Math.min(buf.length, 32768));
  let i = 0;
  let validUtf8 = true;
  let highBytes = 0;
  while (i < sample.length) {
    const b = sample[i];
    if (b < 0x80) {
      i++;
    } else if ((b & 0xe0) === 0xc0 && i + 1 < sample.length && (sample[i + 1] & 0xc0) === 0x80) {
      highBytes++;
      i += 2;
    } else if (
      (b & 0xf0) === 0xe0 &&
      i + 2 < sample.length &&
      (sample[i + 1] & 0xc0) === 0x80 &&
      (sample[i + 2] & 0xc0) === 0x80
    ) {
      highBytes++;
      i += 3;
    } else if (
      (b & 0xf8) === 0xf0 &&
      i + 3 < sample.length &&
      (sample[i + 1] & 0xc0) === 0x80 &&
      (sample[i + 2] & 0xc0) === 0x80 &&
      (sample[i + 3] & 0xc0) === 0x80
    ) {
      highBytes++;
      i += 4;
    } else {
      validUtf8 = false;
      break;
    }
  }
  if (validUtf8 && highBytes > 0) return 'utf-8';
  if (!validUtf8) return 'gb18030';
  return 'utf-8';
}

export function splitTxtChapters(
  rawText: string,
  bookUrl: string,
): { chapters: BookChapter[]; contents: string[] } {
  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const markers: { lineIndex: number; title: string }[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.length > 56) continue;
    for (const pat of CHAPTER_PATTERNS) {
      if (pat.test(line)) {
        markers.push({ lineIndex: i, title: line });
        break;
      }
    }
  }

  const chapters: BookChapter[] = [];
  const contents: string[] = [];

  if (markers.length === 0) {
    // Fallback: slice every ~4000 chars
    const full = lines.map((l) => l.trim()).filter(Boolean);
    const chunkSize = 80;
    for (let i = 0; i < full.length; i += chunkSize) {
      const idx = chapters.length;
      const slice = full.slice(i, i + chunkSize).join('\n');
      chapters.push({
        url: `${bookUrl}#chunk-${idx}`,
        title: `第 ${idx + 1} 节`,
        bookUrl,
        index: idx,
        wordCount: String(slice.length),
      });
      contents.push(slice);
    }
    return { chapters, contents };
  }

  // Preface before first chapter
  if (markers[0].lineIndex > 0) {
    const preface = lines
      .slice(0, markers[0].lineIndex)
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
    if (preface.length > 20) {
      chapters.push({
        url: `${bookUrl}#ch-0`,
        title: '前言 / 序章',
        bookUrl,
        index: 0,
        wordCount: String(preface.length),
      });
      contents.push(preface);
    }
  }

  for (let m = 0; m < markers.length; m++) {
    const startLine = markers[m].lineIndex + 1;
    const endLine = m + 1 < markers.length ? markers[m + 1].lineIndex : lines.length;
    const body = lines
      .slice(startLine, endLine)
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
    const idx = chapters.length;
    chapters.push({
      url: `${bookUrl}#ch-${idx}`,
      title: markers[m].title,
      bookUrl,
      index: idx,
      wordCount: String(body.length),
    });
    contents.push(body || '（本章暂无正文）');
  }

  return { chapters, contents };
}

export async function importLocalBook(filePath: string, store: LegadoStore): Promise<Book> {
  const ext = path.extname(filePath).toLowerCase();
  const baseName = path.basename(filePath, ext);
  const bookUrl = `local://${filePath.replace(/\\/g, '/')}`;

  if (ext === '.txt') {
    const buf = fs.readFileSync(filePath);
    const encoding = detectTextEncoding(buf);
    const text = iconv.decode(buf, encoding).replace(/^\uFEFF/, '');
    const { chapters, contents } = splitTxtChapters(text, bookUrl);

    const book: Book = {
      bookUrl,
      tocUrl: bookUrl,
      origin: 'loc_book',
      originName: '本地TXT',
      name: baseName,
      author: '本地导入',
      charset: encoding,
      type: BookType.text | BookType.local,
      mediaType: 0,
      group: 0,
      latestChapterTitle: chapters[chapters.length - 1]?.title || '',
      latestChapterTime: Date.now(),
      lastCheckTime: Date.now(),
      lastCheckCount: 0,
      totalChapterNum: chapters.length,
      durChapterTitle: chapters[0]?.title || '',
      durChapterIndex: 0,
      durChapterPos: 0,
      durChapterTime: Date.now(),
      wordCount: `${Math.round(text.length / 10000 * 10) / 10}万字`,
      canUpdate: false,
      order: 0,
      originOrder: 0,
      localPath: filePath,
    };

    store.saveBook(book);
    store.saveChapters(bookUrl, chapters);
    contents.forEach((c, idx) => store.saveChapterContent(bookUrl, idx, c));
    return book;
  }

  if (ext === '.epub') {
    return importEpubBook(filePath, bookUrl, baseName, store);
  }

  if (ext === '.cbz' || ext === '.zip') {
    return importCbzManga(filePath, bookUrl, baseName, store);
  }

  throw new Error(`暂不支持该本地格式: ${ext}（支持 .txt / .epub / .cbz / .zip）`);
}

async function importEpubBook(
  filePath: string,
  bookUrl: string,
  fallbackName: string,
  store: LegadoStore,
): Promise<Book> {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const containerXml = await zip.file('META-INF/container.xml')?.async('string');
  let opfPath = '';
  if (containerXml) {
    const m = containerXml.match(/full-path=["']([^"']+)["']/i);
    if (m) opfPath = m[1];
  }
  if (!opfPath) {
    const opfFile = Object.keys(zip.files).find((k) => k.endsWith('.opf'));
    if (!opfFile) throw new Error('无效的 EPUB 文件：找不到 OPF 清单');
    opfPath = opfFile;
  }

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opfXml = await zip.file(opfPath)!.async('string');
  const $opf = cheerio.load(opfXml, { xmlMode: true });

  const title = $opf('dc\\:title, title').first().text().trim() || fallbackName;
  const author = $opf('dc\\:creator, creator').first().text().trim() || '未知作者';
  const intro = $opf('dc\\:description, description').first().text().trim();

  // Map manifest id -> href
  const manifest = new Map<string, { href: string; mediaType: string; properties?: string }>();
  $opf('manifest item').each((_, el) => {
    const id = $opf(el).attr('id');
    const href = $opf(el).attr('href');
    const mediaType = $opf(el).attr('media-type') || '';
    const properties = $opf(el).attr('properties') || '';
    if (id && href) manifest.set(id, { href: decodeURIComponent(href), mediaType, properties });
  });

  // Extract cover image
  let coverUrl: string | undefined;
  let coverItem = Array.from(manifest.values()).find((m) => m.properties?.includes('cover-image'));
  if (!coverItem) {
    const metaCoverId = $opf('meta[name="cover"]').attr('content');
    if (metaCoverId) coverItem = manifest.get(metaCoverId);
  }
  if (coverItem) {
    const entry = zip.file(opfDir + coverItem.href) || zip.file(coverItem.href);
    if (entry) {
      const buf = await entry.async('nodebuffer');
      const ext = path.extname(coverItem.href) || '.jpg';
      const saved = store.saveMediaFile(buf, ext);
      coverUrl = `file:///${saved.replace(/\\/g, '/')}`;
    }
  }

  // Spine order
  const spineIds: string[] = [];
  $opf('spine itemref').each((_, el) => {
    const idref = $opf(el).attr('idref');
    if (idref) spineIds.push(idref);
  });

  const chapters: BookChapter[] = [];
  const contents: string[] = [];

  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item) continue;
    const entry = zip.file(opfDir + item.href) || zip.file(item.href);
    if (!entry) continue;
    const html = await entry.async('string');
    const $doc = cheerio.load(html);
    const chTitle =
      $doc('h1, h2, h3, title').first().text().trim() || `第 ${chapters.length + 1} 章`;
    const bodyHtml = $doc('body').html() || html;
    const text = htmlToCleanText(bodyHtml);
    if (!text.trim()) continue;

    const idx = chapters.length;
    chapters.push({
      url: `${bookUrl}#epub-${idx}`,
      title: chTitle,
      bookUrl,
      index: idx,
      wordCount: String(text.length),
    });
    contents.push(text);
  }

  const book: Book = {
    bookUrl,
    tocUrl: bookUrl,
    origin: 'loc_book',
    originName: '本地EPUB',
    name: title,
    author,
    intro,
    coverUrl,
    type: BookType.text | BookType.local,
    mediaType: 0,
    group: 0,
    latestChapterTitle: chapters[chapters.length - 1]?.title || '',
    latestChapterTime: Date.now(),
    lastCheckTime: Date.now(),
    lastCheckCount: 0,
    totalChapterNum: chapters.length,
    durChapterTitle: chapters[0]?.title || '',
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: Date.now(),
    canUpdate: false,
    order: 0,
    originOrder: 0,
    localPath: filePath,
  };

  store.saveBook(book);
  store.saveChapters(bookUrl, chapters);
  contents.forEach((c, idx) => store.saveChapterContent(bookUrl, idx, c));
  return book;
}

async function importCbzManga(
  filePath: string,
  bookUrl: string,
  baseName: string,
  store: LegadoStore,
): Promise<Book> {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const imgKeys = Object.keys(zip.files)
    .filter((k) => !zip.files[k].dir && /\.(png|jpe?g|webp|gif)$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  if (imgKeys.length === 0) throw new Error('压缩包内未找到图片文件');

  const savedUrls: string[] = [];
  for (const key of imgKeys) {
    const buf = await zip.file(key)!.async('nodebuffer');
    const saved = store.saveMediaFile(buf, path.extname(key) || '.jpg');
    savedUrls.push(`file:///${saved.replace(/\\/g, '/')}`);
  }

  const chapter: BookChapter = {
    url: `${bookUrl}#manga-0`,
    title: baseName,
    bookUrl,
    index: 0,
  };
  const content = savedUrls.map((u) => `<img src="${u}">`).join('\n');

  const book: Book = {
    bookUrl,
    tocUrl: bookUrl,
    origin: 'loc_book',
    originName: '本地漫画',
    name: baseName,
    author: '本地导入',
    coverUrl: savedUrls[0],
    type: BookType.image | BookType.local,
    mediaType: 2,
    group: 0,
    latestChapterTitle: `共 ${savedUrls.length} 页`,
    latestChapterTime: Date.now(),
    lastCheckTime: Date.now(),
    lastCheckCount: 0,
    totalChapterNum: 1,
    durChapterTitle: baseName,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: Date.now(),
    canUpdate: false,
    order: 0,
    originOrder: 0,
    localPath: filePath,
  };

  store.saveBook(book);
  store.saveChapters(bookUrl, [chapter]);
  store.saveChapterContent(bookUrl, 0, content);
  return book;
}
