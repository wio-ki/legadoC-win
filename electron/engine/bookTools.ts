import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { Book, BookChapter, BookIllustration, Bookmark, HighlightRule } from '../../shared/types';
import { BookType } from '../../shared/types';
import type { LegadoStore } from '../store';
import type { BookSourceEngine } from './bookSourceEngine';

export interface BookSearchMatch {
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  snippet: string;
  matchText: string;
}

export interface BookExportResult {
  filePath: string;
  size: number;
  planned: number;
  exported: number;
  missing: number;
  report: string;
}

export class BookToolsService {
  constructor(
    private store: LegadoStore,
    private bookEngine: BookSourceEngine,
  ) {}

  /**
   * 书内全文搜索（检索整本书所有已缓存章节，支持普通关键词与正则）
   */
  searchInBook(
    bookUrl: string,
    query: string,
    opts: { isRegex?: boolean; limit?: number } = {},
  ): BookSearchMatch[] {
    const q = query.trim();
    if (!q) return [];
    const chapters = this.store.getChapters(bookUrl);
    const limit = opts.limit ?? 200;
    const matches: BookSearchMatch[] = [];

    let re: RegExp;
    try {
      re = opts.isRegex
        ? new RegExp(q, 'i')
        : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    } catch {
      return [];
    }

    for (const ch of chapters) {
      if (matches.length >= limit) break;
      const content = this.store.getChapterContent(bookUrl, ch.index);
      if (!content) continue;
      const lines = content.split(/\r?\n/);
      for (let pIdx = 0; pIdx < lines.length; pIdx++) {
        const line = lines[pIdx].trim();
        if (!line) continue;
        const m = line.match(re);
        if (m && m.index !== undefined) {
          const start = Math.max(0, m.index - 24);
          const end = Math.min(line.length, m.index + m[0].length + 42);
          const snippet =
            (start > 0 ? '…' : '') + line.slice(start, end) + (end < line.length ? '…' : '');
          matches.push({
            chapterIndex: ch.index,
            chapterTitle: ch.title,
            paragraphIndex: pIdx,
            snippet,
            matchText: m[0],
          });
          if (matches.length >= limit) break;
        }
      }
    }
    return matches;
  }

  /**
   * 导出整本书为 TXT 或 阅读C 完整归档 TXT-ZIP（对齐阅读C 2026-09-09 尽力导出 + 导出报告.log）
   */
  async exportBook(
    bookUrl: string,
    destPath: string,
    format: 'txt' | 'zip',
  ): Promise<BookExportResult> {
    const book = this.store.getBook(bookUrl);
    if (!book) throw new Error('找不到要导出的书籍');
    const chapters = this.store.getChapters(bookUrl);
    const planned = chapters.length;
    let exported = 0;
    const missingLogs: string[] = [];

    if (format === 'txt') {
      const chunks: string[] = [
        `${book.name}\n作者：${book.author || '未知'}\n来源：${book.originName}\n\n`,
      ];
      for (const ch of chapters) {
        const raw = this.store.getChapterContent(bookUrl, ch.index);
        if (raw === null) {
          missingLogs.push(`第 ${ch.index + 1} 章「${ch.title}」未缓存`);
          continue;
        }
        const clean = this.bookEngine.postProcessChapter(book, ch, raw).cleanText;
        chunks.push(`${ch.title}\n\n${clean}\n\n`);
        exported++;
      }
      const report = [
        '========== 阅读C 导出报告 ==========',
        `书名：${book.name}`,
        `计划章节：${planned}，成功导出：${exported}，未导出：${missingLogs.length}`,
        ...missingLogs.slice(0, 100),
      ].join('\n');
      chunks.push(`\n${report}\n`);
      const text = chunks.join('');
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, text, 'utf8');
      return {
        filePath: destPath,
        size: Buffer.byteLength(text, 'utf8'),
        planned,
        exported,
        missing: missingLogs.length,
        report,
      };
    }

    // TXT-ZIP full archive (meta + chapters + bookmarks + illustrations + highlight rules + export report)
    const zip = new JSZip();
    zip.file('book.json', JSON.stringify(book, null, 2));
    zip.file('chapters.json', JSON.stringify(chapters, null, 2));

    const bookmarks = this.store.getBookmarks(bookUrl);
    if (bookmarks.length) zip.file('bookmarks.json', JSON.stringify(bookmarks, null, 2));

    const illustrations = this.store.getIllustrations(bookUrl);
    if (illustrations.length) zip.file('illustrations.json', JSON.stringify(illustrations, null, 2));

    const highlights = this.store
      .getHighlightRules()
      .filter((r) => r.enabled && (!r.scope || r.scope.includes(book.name)));
    if (highlights.length) zip.file('highlightRules.json', JSON.stringify(highlights, null, 2));

    const chFolder = zip.folder('chapters')!;
    const fullTxtParts: string[] = [`${book.name}\n作者：${book.author || '未知'}\n\n`];
    for (const ch of chapters) {
      const raw = this.store.getChapterContent(bookUrl, ch.index);
      if (raw === null) {
        missingLogs.push(`第 ${ch.index + 1} 章「${ch.title}」未缓存`);
        continue;
      }
      chFolder.file(`${ch.index}.txt`, raw);
      const clean = this.bookEngine.postProcessChapter(book, ch, raw).cleanText;
      fullTxtParts.push(`${ch.title}\n\n${clean}\n\n`);
      exported++;
    }
    zip.file(`${book.name.replace(/[\\/:*?"<>|]/g, '_')}.txt`, fullTxtParts.join(''));

    const report = [
      `阅读C TXT-ZIP 归档导出报告`,
      `导出时间：${new Date().toLocaleString()}`,
      `书名：${book.name} / 作者：${book.author || '未知'}`,
      `计划导出：${planned} 章 | 成功：${exported} 章 | 跳过未缓存：${missingLogs.length} 章`,
      `附带书签：${bookmarks.length} 条 | 配图：${illustrations.length} 组 | 高亮规则：${highlights.length} 条`,
      ...missingLogs,
    ].join('\n');
    zip.file('导出报告.log', report);

    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buf);
    return {
      filePath: destPath,
      size: buf.length,
      planned,
      exported,
      missing: missingLogs.length,
      report,
    };
  }

  /**
   * 回导阅读C TXT-ZIP 完整归档（同步还原正文、书签、配图、高亮规则）
   */
  async importBookArchiveZip(zipPath: string): Promise<Book> {
    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    const bookFile = zip.file('book.json');
    const chaptersFile = zip.file('chapters.json');
    if (!bookFile || !chaptersFile) {
      throw new Error('不是有效的阅读C TXT-ZIP 书籍归档包（缺少 book.json / chapters.json）');
    }

    const book = JSON.parse(await bookFile.async('string')) as Book;
    const chapters = JSON.parse(await chaptersFile.async('string')) as BookChapter[];
    const importedBook: Book = {
      ...book,
      bookUrl: book.bookUrl || `local://archive-${Date.now()}`,
      origin: 'loc_book',
      originName: 'TXT-ZIP归档',
      type: (book.type || BookType.text) | BookType.local,
      totalChapterNum: chapters.length,
      durChapterTime: Date.now(),
    };
    this.store.saveBook(importedBook);
    this.store.saveChapters(importedBook.bookUrl, chapters);

    for (const ch of chapters) {
      const f = zip.file(`chapters/${ch.index}.txt`);
      if (f) {
        const content = await f.async('string');
        this.store.saveChapterContent(importedBook.bookUrl, ch.index, content);
      }
    }

    const bmFile = zip.file('bookmarks.json');
    if (bmFile) {
      const bms = JSON.parse(await bmFile.async('string')) as Bookmark[];
      for (const bm of bms) this.store.saveBookmark({ ...bm, bookUrl: importedBook.bookUrl });
    }

    const illFile = zip.file('illustrations.json');
    if (illFile) {
      const ills = JSON.parse(await illFile.async('string')) as BookIllustration[];
      for (const ill of ills) this.store.saveIllustration({ ...ill, bookUrl: importedBook.bookUrl });
    }

    const hlFile = zip.file('highlightRules.json');
    if (hlFile) {
      const hls = JSON.parse(await hlFile.async('string')) as HighlightRule[];
      for (const h of hls) this.store.saveHighlightRule(h);
    }

    return importedBook;
  }

  /**
   * 书源全链路调试器（依次测试搜书 -> 详情 -> 目录 -> 首章正文并输出耗时与日志）
   */
  async debugBookSource(
    sourceUrl: string,
    keyword: string,
  ): Promise<{ ok: boolean; steps: Array<{ stage: string; ok: boolean; ms: number; detail: string }> }> {
    const source = this.store.getBookSource(sourceUrl);
    if (!source) throw new Error('找不到该书源');
    const steps: Array<{ stage: string; ok: boolean; ms: number; detail: string }> = [];

    const t0 = Date.now();
    let firstBookUrl = '';
    let firstBook: Book | null = null;
    try {
      const found = await this.bookEngine.searchSingleSource(source, keyword || '剑来', 1);
      steps.push({
        stage: '1. 搜索解析',
        ok: found.length > 0,
        ms: Date.now() - t0,
        detail:
          found.length > 0
            ? `命中 ${found.length} 本，首本：《${found[0].name}》 / ${found[0].author || '未知'} (${found[0].bookUrl})`
            : '未解析到任何搜索结果（请检查 searchUrl 与 ruleSearch）',
      });
      if (found.length === 0) return { ok: false, steps };
      const f = found[0];
      firstBookUrl = f.bookUrl;
      firstBook = {
        bookUrl: f.bookUrl,
        tocUrl: f.tocUrl || '',
        origin: f.origin,
        originName: f.originName,
        name: f.name,
        author: f.author,
        type: f.type,
        mediaType: f.mediaType,
        group: 0,
        latestChapterTime: Date.now(),
        lastCheckTime: Date.now(),
        lastCheckCount: 0,
        totalChapterNum: 0,
        durChapterIndex: 0,
        durChapterPos: 0,
        durChapterTime: Date.now(),
        canUpdate: true,
        order: 0,
        originOrder: 0,
      };
    } catch (e) {
      steps.push({ stage: '1. 搜索解析', ok: false, ms: Date.now() - t0, detail: (e as Error).message });
      return { ok: false, steps };
    }

    // Step 2: Book info
    const t1 = Date.now();
    try {
      firstBook = await this.bookEngine.fetchBookInfo(firstBook!);
      steps.push({
        stage: '2. 详情页解析',
        ok: true,
        ms: Date.now() - t1,
        detail: `目录地址：${firstBook.tocUrl || firstBookUrl} | 简介长度：${(firstBook.intro || '').length}`,
      });
    } catch (e) {
      steps.push({ stage: '2. 详情页解析', ok: false, ms: Date.now() - t1, detail: (e as Error).message });
      return { ok: false, steps };
    }

    // Step 3: TOC
    const t2 = Date.now();
    let chapters: BookChapter[] = [];
    try {
      chapters = await this.bookEngine.fetchChapters(firstBook);
      steps.push({
        stage: '3. 目录解析',
        ok: chapters.length > 0,
        ms: Date.now() - t2,
        detail:
          chapters.length > 0
            ? `解析到 ${chapters.length} 章，首章：${chapters[0].title}`
            : '目录列表为空（请检查 ruleToc）',
      });
      if (!chapters.length) return { ok: false, steps };
    } catch (e) {
      steps.push({ stage: '3. 目录解析', ok: false, ms: Date.now() - t2, detail: (e as Error).message });
      return { ok: false, steps };
    }

    // Step 4: First chapter content
    const t3 = Date.now();
    try {
      const content = await this.bookEngine.fetchChapterContent(firstBook, chapters[0], true);
      const preview = content.cleanText.slice(0, 120).replace(/\n/g, ' ');
      steps.push({
        stage: '4. 正文解析',
        ok: content.cleanText.length > 10 || Boolean(content.audioUrl),
        ms: Date.now() - t3,
        detail: content.audioUrl
          ? `嗅探到音频流：${content.audioUrl}`
          : `正文 ${content.cleanText.length} 字 | 预览：${preview}...`,
      });
      return { ok: steps.every((s) => s.ok), steps };
    } catch (e) {
      steps.push({ stage: '4. 正文解析', ok: false, ms: Date.now() - t3, detail: (e as Error).message });
      return { ok: false, steps };
    }
  }
}
