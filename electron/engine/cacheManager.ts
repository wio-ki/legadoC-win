import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Book } from '../../shared/types';
import { isSpeakableText } from '../../shared/ttsText';
import type { LegadoStore } from '../store';
import type { BookSourceEngine } from './bookSourceEngine';
import type { ReviewEngine } from './reviewEngine';
import type { TtsEngineService } from './ttsEngine';

export interface BookCacheStats {
  bookUrl: string;
  bookName: string;
  totalChapters: number;
  cachedChapters: number;
  ttsAudioFiles: number;
  ttsSizeBytes: number;
  reviewSnapshots: number;
}

/**
 * 统一离线缓存管理器（对齐阅读C CacheCoordinator / TTS 音频磁盘缓存 / 评论批量快照）
 */
export class CacheManagerService {
  public readonly ttsCacheDir: string;

  constructor(
    private store: LegadoStore,
    private bookEngine: BookSourceEngine,
    private reviewEngine: ReviewEngine,
    private ttsEngine: TtsEngineService,
  ) {
    this.ttsCacheDir = path.join(store.baseDir, 'tts_cache');
    fs.mkdirSync(this.ttsCacheDir, { recursive: true });
  }

  private ttsKeyBase(bookUrl: string, voiceKey: string, rate: number, text: string): string {
    const bookHash = crypto.createHash('md5').update(bookUrl || 'global').digest('hex').slice(0, 12);
    const keyHash = crypto
      .createHash('sha1')
      .update(`${voiceKey}|${rate.toFixed(2)}|${text}`)
      .digest('hex')
      .slice(0, 20);
    const dir = path.join(this.ttsCacheDir, bookHash);
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, keyHash);
  }

  getCachedTtsAudio(
    bookUrl: string,
    voiceKey: string,
    rate: number,
    text: string,
  ): { base64: string; mimeType: string } | null {
    const base = this.ttsKeyBase(bookUrl, voiceKey, rate, text);
    const candidates: Array<{ ext: string; mime: string }> = [
      { ext: '.mp3', mime: 'audio/mpeg' },
      { ext: '.wav', mime: 'audio/wav' },
      { ext: '.ogg', mime: 'audio/ogg' },
    ];
    for (const c of candidates) {
      const p = `${base}${c.ext}`;
      if (fs.existsSync(p)) {
        try {
          return { base64: fs.readFileSync(p).toString('base64'), mimeType: c.mime };
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  saveCachedTtsAudio(
    bookUrl: string,
    voiceKey: string,
    rate: number,
    text: string,
    base64: string,
    mimeType = 'audio/mpeg',
  ) {
    const base = this.ttsKeyBase(bookUrl, voiceKey, rate, text);
    const ext = mimeType.includes('wav') ? '.wav' : mimeType.includes('ogg') ? '.ogg' : '.mp3';
    try {
      fs.writeFileSync(`${base}${ext}`, Buffer.from(base64, 'base64'));
    } catch {
      // ignore disk error
    }
  }

  /** 批量预缓存章节的 TTS 音频，离线零延迟播放 */
  async cacheChapterTtsAudio(
    bookUrl: string,
    startIndex: number,
    endIndex: number,
  ): Promise<{ chaptersDone: number; segmentsCached: number; failed: number }> {
    const book = this.store.getBook(bookUrl);
    if (!book) throw new Error('找不到书籍');
    const chapters = this.store.getChapters(bookUrl);
    const settings = this.store.getSettings();
    let chaptersDone = 0;
    let segmentsCached = 0;
    let failed = 0;

    const activeEngine = settings.ttsEngine === 'system' ? 'edge' : settings.ttsEngine;
    const voiceKey = `${activeEngine}|${settings.ttsScriptEngineId || settings.ttsHttpId || ''}|${settings.ttsVoiceId}|${settings.ttsStyleId || ''}`;
    const hi = Math.min(chapters.length - 1, endIndex);
    for (let i = Math.max(0, startIndex); i <= hi; i++) {
      try {
        const res = await this.bookEngine.fetchChapterContent(book, chapters[i], false);
        for (const p of res.paragraphs) {
          const text = p.text.trim();
          if (!isSpeakableText(text)) continue;
          const hit = this.getCachedTtsAudio(bookUrl, voiceKey, settings.ttsRate, text);
          if (hit) {
            segmentsCached++;
            continue;
          }
          const synth = await this.ttsEngine.synthesize({
            text,
            engine: activeEngine,
            voiceId: settings.ttsVoiceId,
            rate: settings.ttsRate,
            httpTtsId: settings.ttsHttpId,
            scriptEngineId: settings.ttsScriptEngineId,
            styleId: settings.ttsStyleId,
          });
          this.saveCachedTtsAudio(bookUrl, voiceKey, settings.ttsRate, text, synth.audioBase64, synth.mimeType);
          segmentsCached++;
        }
        chaptersDone++;
      } catch {
        failed++;
      }
    }
    return { chaptersDone, segmentsCached, failed };
  }

  /** 批量缓存章节段评快照 */
  async cacheChapterReviews(
    bookUrl: string,
    startIndex: number,
    endIndex: number,
  ): Promise<{ chaptersDone: number; bubblesCached: number; failed: number }> {
    const book = this.store.getBook(bookUrl);
    if (!book) throw new Error('找不到书籍');
    const chapters = this.store.getChapters(bookUrl);
    let chaptersDone = 0;
    let bubblesCached = 0;
    let failed = 0;

    const hi = Math.min(chapters.length - 1, endIndex);
    for (let i = Math.max(0, startIndex); i <= hi; i++) {
      try {
        const res = await this.bookEngine.fetchChapterContent(book, chapters[i], false);
        for (const p of res.paragraphs) {
          for (const b of p.bubbles) {
            if (!b.clickUrl) continue;
            try {
              await this.reviewEngine.fetchReviews(book, chapters[i], b, false);
              bubblesCached++;
            } catch {
              failed++;
            }
          }
        }
        chaptersDone++;
      } catch {
        failed++;
      }
    }
    return { chaptersDone, bubblesCached, failed };
  }

  getBookCacheStats(book: Book): BookCacheStats {
    const chapters = this.store.getChapters(book.bookUrl);
    const cachedChapters = this.store.getCachedChapterIndices(book.bookUrl).length;
    const bookHash = crypto.createHash('md5').update(book.bookUrl).digest('hex');

    let ttsAudioFiles = 0;
    let ttsSizeBytes = 0;
    const ttsDir = path.join(this.ttsCacheDir, bookHash.slice(0, 12));
    if (fs.existsSync(ttsDir)) {
      for (const f of fs.readdirSync(ttsDir)) {
        const st = fs.statSync(path.join(ttsDir, f));
        if (st.isFile()) {
          ttsAudioFiles++;
          ttsSizeBytes += st.size;
        }
      }
    }

    let reviewSnapshots = 0;
    const revDir = path.join(this.store.reviewsDir, bookHash);
    if (fs.existsSync(revDir)) {
      reviewSnapshots = fs.readdirSync(revDir).filter((f) => f.endsWith('.json')).length;
    }

    return {
      bookUrl: book.bookUrl,
      bookName: book.name,
      totalChapters: chapters.length || book.totalChapterNum || 0,
      cachedChapters,
      ttsAudioFiles,
      ttsSizeBytes,
      reviewSnapshots,
    };
  }

  getAllCacheStats(): BookCacheStats[] {
    return this.store.getBooks().map((b) => this.getBookCacheStats(b));
  }

  clearBookCache(bookUrl: string, scope: 'text' | 'tts' | 'reviews' | 'all') {
    const bookHash = crypto.createHash('md5').update(bookUrl).digest('hex');
    if (scope === 'text' || scope === 'all') {
      const contentDir = path.join(this.store.chaptersDir, bookHash, 'content');
      if (fs.existsSync(contentDir)) fs.rmSync(contentDir, { recursive: true, force: true });
    }
    if (scope === 'tts' || scope === 'all') {
      const ttsDir = path.join(this.ttsCacheDir, bookHash.slice(0, 12));
      if (fs.existsSync(ttsDir)) fs.rmSync(ttsDir, { recursive: true, force: true });
    }
    if (scope === 'reviews' || scope === 'all') {
      const revDir = path.join(this.store.reviewsDir, bookHash);
      if (fs.existsSync(revDir)) fs.rmSync(revDir, { recursive: true, force: true });
    }
  }
}
