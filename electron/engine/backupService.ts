import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { Book, BookSource } from '../../shared/types';
import { BookType, mediaTypeFromBookType } from '../../shared/types';
import type { DatabaseSnapshot, LegadoStore } from '../store';

export class BackupSyncService {
  constructor(private store: LegadoStore) {}

  /**
   * 打包兼容手机端阅读C 的完整备份 ZIP（严格对齐 Backup.kt 文件清单）
   */
  async createBackupZipBuffer(): Promise<Buffer> {
    const snap = this.store.getSnapshot();
    const zip = new JSZip();

    const writeIfNonEmpty = (name: string, data: unknown) => {
      if (Array.isArray(data) && data.length === 0) return;
      zip.file(name, JSON.stringify(data, null, 2));
    };

    writeIfNonEmpty('bookshelf.json', snap.books);
    writeIfNonEmpty('bookSource.json', snap.bookSources);
    writeIfNonEmpty('bookGroup.json', snap.bookGroups);
    writeIfNonEmpty('collections.json', snap.collections);
    writeIfNonEmpty('shortcuts.json', snap.shortcuts);
    writeIfNonEmpty('replaceRule.json', snap.replaceRules);
    writeIfNonEmpty('bookmark.json', snap.bookmarks);
    writeIfNonEmpty('highlightRule.json', snap.highlightRules);
    writeIfNonEmpty('bookIllustration.json', snap.illustrations);
    writeIfNonEmpty('httpTTS.json', snap.httpTts);
    writeIfNonEmpty('rssSources.json', snap.rssSources);
    writeIfNonEmpty('rssStar.json', snap.rssStars);
    writeIfNonEmpty('readRecord.json', snap.readRecords);
    writeIfNonEmpty('readRecordDaily.json', snap.readRecordDaily);
    writeIfNonEmpty('homepageSets.json', snap.homepageSets);
    writeIfNonEmpty('searchHistory.json', snap.searchHistory);
    zip.file('legadocWinSettings.json', JSON.stringify(snap.settings, null, 2));

    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  }

  async exportBackupToFile(destPath: string): Promise<{ filePath: string; size: number }> {
    const buf = await this.createBackupZipBuffer();
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buf);
    return { filePath: destPath, size: buf.length };
  }

  /**
   * 从阅读C / 阅读 3.0 备份 ZIP 恢复（支持 Android 端阅读C 导出的备份包）
   */
  async restoreFromZipBuffer(buf: Buffer): Promise<{ summary: string }> {
    const zip = await JSZip.loadAsync(buf);
    const readJson = async <T>(name: string): Promise<T | undefined> => {
      const f = zip.file(name);
      if (!f) return undefined;
      const text = await f.async('string');
      if (!text.trim()) return undefined;
      return JSON.parse(text) as T;
    };

    const partial: Partial<DatabaseSnapshot> = {};
    const rawBooks = await readJson<Book[]>('bookshelf.json');
    if (rawBooks) {
      partial.books = rawBooks.map((b) => ({
        ...b,
        type: b.type ?? BookType.text,
        mediaType: b.mediaType ?? mediaTypeFromBookType(b.type ?? BookType.text),
      }));
    }
    partial.bookSources = await readJson('bookSource.json');
    partial.bookGroups = await readJson('bookGroup.json');
    partial.collections = await readJson('collections.json');
    partial.replaceRules = await readJson('replaceRule.json');
    partial.bookmarks = await readJson('bookmark.json');
    partial.highlightRules = await readJson('highlightRule.json');
    partial.illustrations = await readJson('bookIllustration.json');
    partial.httpTts = await readJson('httpTTS.json');
    partial.rssSources = await readJson('rssSources.json');
    partial.readRecords = await readJson('readRecord.json');
    partial.readRecordDaily = await readJson('readRecordDaily.json');
    partial.homepageSets = await readJson('homepageSets.json');

    this.store.replaceTablesFromBackup(partial);

    const winSettings = await readJson<DatabaseSnapshot['settings']>('legadocWinSettings.json');
    if (winSettings) {
      this.store.updateSettings(winSettings);
    }

    const counts = [
      partial.books ? `${partial.books.length} 本书` : '',
      partial.bookSources ? `${partial.bookSources.length} 个书源` : '',
      partial.replaceRules ? `${partial.replaceRules.length} 条净化规则` : '',
      partial.rssSources ? `${partial.rssSources.length} 个订阅源` : '',
    ].filter(Boolean);

    return { summary: counts.length ? `已恢复：${counts.join('、')}` : '备份包已导入' };
  }

  // ==================== WebDAV 云同步（对齐阅读C AppWebDav.kt） ====================

  private webdavHeaders(): Record<string, string> {
    const { webdavUsername, webdavPassword } = this.store.getSettings();
    const token = Buffer.from(`${webdavUsername}:${webdavPassword}`, 'utf8').toString('base64');
    return {
      Authorization: `Basic ${token}`,
      'User-Agent': 'LegadoC-Win/1.0',
    };
  }

  private webdavBase(): string {
    const { webdavUrl, webdavSubDir } = this.store.getSettings();
    if (!webdavUrl) throw new Error('请先配置 WebDAV 服务器地址');
    const root = webdavUrl.replace(/\/+$/, '');
    const sub = (webdavSubDir || 'legado').replace(/^\/+|\/+$/g, '');
    return `${root}/${sub}`;
  }

  private async ensureWebDavDir(dirUrl: string) {
    await fetch(dirUrl, {
      method: 'MKCOL',
      headers: this.webdavHeaders(),
    }).catch(() => undefined);
  }

  async webdavUploadBackup(): Promise<{ fileName: string; url: string }> {
    const base = this.webdavBase();
    await this.ensureWebDavDir(base);
    const today = new Date().toISOString().slice(0, 10);
    const fileName = `backup${today}-Windows.zip`;
    const url = `${base}/${fileName}`;
    const buf = await this.createBackupZipBuffer();
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        ...this.webdavHeaders(),
        'Content-Type': 'application/zip',
      },
      body: new Uint8Array(buf),
    });
    if (!res.ok && res.status !== 201 && res.status !== 204) {
      throw new Error(`WebDAV 上传失败: HTTP ${res.status}`);
    }
    return { fileName, url };
  }

  async webdavListBackups(): Promise<string[]> {
    const base = this.webdavBase();
    const parseZipHrefs = (xml: string) =>
      Array.from(xml.matchAll(/<(?:[a-zA-Z0-9_-]+:)?href[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?href>/gi))
        .map((m) => decodeURIComponent(m[1].trim()))
        .filter((href) => /\.zip$/i.test(href))
        .map((href) => href.replace(/\/+$/, '').split('/').pop() || href)
        .sort()
        .reverse();

    const res = await fetch(`${base}/`, {
      method: 'PROPFIND',
      headers: {
        ...this.webdavHeaders(),
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8',
      },
      body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:getlastmodified/><d:getcontentlength/></d:prop></d:propfind>',
    });
    if (res.status === 404) {
      return [];
    }
    if (!res.ok && res.status !== 207) {
      throw new Error(`WebDAV 列目录失败: HTTP ${res.status}（请检查服务器地址、账号、密码和子目录）`);
    }
    const xml = await res.text();
    return Array.from(new Set(parseZipHrefs(xml)));
  }

  async webdavRestoreBackup(fileName: string): Promise<{ summary: string }> {
    const url = `${this.webdavBase()}/${encodeURIComponent(fileName)}`;
    const res = await fetch(url, { method: 'GET', headers: this.webdavHeaders() });
    if (!res.ok) throw new Error(`WebDAV 下载失败: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return this.restoreFromZipBuffer(buf);
  }

  /** 对齐阅读C 进度文件命名：bookProgress/<name>_<author>[_media_<type>].json */
  private progressFileName(book: Book): string {
    const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').trim();
    const base = `${safe(book.name)}_${safe(book.author || '')}`;
    return book.mediaType !== 0 ? `${base}_media_${book.mediaType}.json` : `${base}.json`;
  }

  async syncBookProgressToWebDav(book: Book): Promise<{ uploaded: boolean }> {
    const base = this.webdavBase();
    const progressDir = `${base}/bookProgress`;
    await this.ensureWebDavDir(base);
    await this.ensureWebDavDir(progressDir);
    const url = `${progressDir}/${encodeURIComponent(this.progressFileName(book))}`;
    const payload = {
      name: book.name,
      author: book.author,
      durChapterIndex: book.durChapterIndex,
      durChapterPos: book.durChapterPos,
      durChapterTime: book.durChapterTime,
      durChapterTitle: book.durChapterTitle || '',
    };
    const res = await fetch(url, {
      method: 'PUT',
      headers: { ...this.webdavHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok && res.status !== 201 && res.status !== 204) {
      throw new Error(`同步云端进度失败: HTTP ${res.status}`);
    }
    return { uploaded: true };
  }

  async pullBookProgressFromWebDav(
    book: Book,
  ): Promise<{ found: boolean; durChapterIndex?: number; durChapterPos?: number; durChapterTime?: number }> {
    const url = `${this.webdavBase()}/bookProgress/${encodeURIComponent(this.progressFileName(book))}`;
    const res = await fetch(url, { method: 'GET', headers: this.webdavHeaders() });
    if (res.status === 404) return { found: false };
    if (!res.ok) throw new Error(`拉取云端进度失败: HTTP ${res.status}`);
    const data = (await res.json()) as {
      durChapterIndex?: unknown;
      durChapterPos?: unknown;
      durChapterTime?: unknown;
    };
    // 严格数字校验（对齐阅读C 2026-10-08 规则，不静默归零）
    if (typeof data.durChapterIndex !== 'number' || typeof data.durChapterTime !== 'number') {
      throw new Error('云端进度文件已损坏：缺少合法数字字段');
    }
    return {
      found: true,
      durChapterIndex: data.durChapterIndex,
      durChapterPos: typeof data.durChapterPos === 'number' ? data.durChapterPos : 0,
      durChapterTime: data.durChapterTime,
    };
  }

  /** 一键从手机端阅读C 局域网 Web 服务同步书架与书源 */
  async syncFromPhoneWebService(
    phoneBaseUrl: string,
  ): Promise<{ booksImported: number; sourcesImported: number }> {
    const base = phoneBaseUrl.trim().replace(/\/+$/, '');
    if (!base) throw new Error('请输入手机端阅读C Web 服务地址，例如 http://192.168.1.10:1122');

    let booksImported = 0;
    let sourcesImported = 0;

    try {
      const sRes = await fetch(`${base}/getBookSources`);
      if (sRes.ok) {
        const json = (await sRes.json()) as { data?: BookSource[] } | BookSource[];
        const list = Array.isArray(json) ? json : json.data || [];
        if (list.length) {
          const r = this.store.saveBookSources(list);
          sourcesImported = r.added + r.updated;
        }
      }
    } catch {
      // continue to bookshelf
    }

    const bRes = await fetch(`${base}/getBookshelf`);
    if (!bRes.ok) throw new Error(`连接手机端阅读C 失败: HTTP ${bRes.status}`);
    const bJson = (await bRes.json()) as { data?: Book[] } | Book[];
    const books = Array.isArray(bJson) ? bJson : bJson.data || [];
    if (books.length) {
      this.store.replaceTablesFromBackup({
        books: books.map((b) => ({
          ...b,
          type: b.type ?? BookType.text,
          mediaType: b.mediaType ?? mediaTypeFromBookType(b.type ?? BookType.text),
        })),
      });
      booksImported = books.length;
    }

    return { booksImported, sourcesImported };
  }
}
