import * as cheerio from 'cheerio';
import type {
  Book,
  BookChapter,
  PendingReviewComment,
  ReviewBubble,
  ReviewCommentItem,
  ReviewSnapshot,
} from '../../shared/types';
import { fetchWithWebView } from './webViewFetcher';
import type { LegadoStore } from '../store';
import log from '../logger';

export class ReviewEngine {
  constructor(private store: LegadoStore) {}

  /**
   * 获取段评 / 章评 / 书评（优先查离线快照；支持 idea_comment 直调 API 与无头 WebView 快照双协议）
   */
  async fetchReviews(
    book: Book,
    chapter: BookChapter,
    bubble: ReviewBubble,
    forceRefresh = false,
  ): Promise<ReviewSnapshot> {
    const key = `${chapter.url}|${bubble.clickUrl || bubble.id}`;
    if (!forceRefresh) {
      const cached = this.store.getReviewSnapshot(book.bookUrl, key);
      if (cached) return cached;
    }

    let clickUrl = bubble.clickUrl;
    if (clickUrl && !/^https?:\/\//i.test(clickUrl)) {
      // Support legadoC JS bubble click handlers like: showCmt('https://...', '番茄', '段评')
      const urlInJs = clickUrl.match(/https?:\/\/[^'"\s)]+/i);
      if (urlInJs) clickUrl = urlInJs[0];
    }
    if (!clickUrl) {
      // 返回本地离线待发/本地评论记录
      const localPending = this.store
        .getPendingReviews(book.bookUrl)
        .filter((p) => p.chapterIndex === chapter.index && p.paragraphIndex === bubble.paragraphIndex);
      return {
        key,
        bookUrl: book.bookUrl,
        chapterIndex: chapter.index,
        paragraphIndex: bubble.paragraphIndex,
        protocol: 'local',
        items: localPending.map((p) => ({
          id: p.id,
          author: '我（本地评论）',
          content: p.content,
          time: new Date(p.createdAt).toLocaleString(),
          likes: 0,
        })),
        fetchedAt: Date.now(),
      };
    }

    // Protocol 1: idea_comment JSON API
    if (bubble.protocol === 'idea_comment' || clickUrl.includes('idea_comment')) {
      try {
        const snapshot = await this.captureIdeaComment(book, chapter, bubble, clickUrl, key);
        this.store.saveReviewSnapshot(snapshot);
        return snapshot;
      } catch (e) {
        log.warn('[review] idea_comment capture failed, fallback to webview:', (e as Error).message);
      }
    }

    // Protocol 2: Headless WebView snapshot capture
    const snapshot = await this.captureWebViewReview(book, chapter, bubble, clickUrl, key);
    this.store.saveReviewSnapshot(snapshot);
    return snapshot;
  }

  private async captureIdeaComment(
    book: Book,
    chapter: BookChapter,
    bubble: ReviewBubble,
    clickUrl: string,
    key: string,
  ): Promise<ReviewSnapshot> {
    const u = new URL(clickUrl);
    u.searchParams.set('api', '1');
    const res = await fetch(u.toString(), {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      data_list?: Array<{
        id?: string;
        comment_id?: string;
        user_name?: string;
        author?: string;
        avatar?: string;
        content?: string;
        text?: string;
        create_time?: string;
        digg_count?: number;
        is_god?: boolean;
        reply_list?: Array<{
          id?: string;
          user_name?: string;
          content?: string;
          create_time?: string;
          digg_count?: number;
        }>;
      }>;
    };

    const items: ReviewCommentItem[] = (data.data_list || []).map((c, idx) => ({
      id: String(c.id || c.comment_id || `ic-${idx}`),
      author: c.user_name || c.author || '书友',
      avatar: c.avatar,
      content: c.content || c.text || '',
      time: c.create_time || '',
      likes: Number(c.digg_count) || 0,
      isGodComment: Boolean(c.is_god),
      replies: (c.reply_list || []).map((r, rIdx) => ({
        id: String(r.id || `ic-r-${idx}-${rIdx}`),
        author: r.user_name || '书友',
        content: r.content || '',
        time: r.create_time || '',
        likes: Number(r.digg_count) || 0,
      })),
    }));

    return {
      key,
      bookUrl: book.bookUrl,
      chapterIndex: chapter.index,
      paragraphIndex: bubble.paragraphIndex,
      protocol: 'idea_comment',
      items,
      fetchedAt: Date.now(),
    };
  }

  private async captureWebViewReview(
    book: Book,
    chapter: BookChapter,
    bubble: ReviewBubble,
    clickUrl: string,
    key: string,
  ): Promise<ReviewSnapshot> {
    const wv = await fetchWithWebView({
      url: clickUrl,
      waitMs: 1200,
      timeoutMs: 18000,
    });
    const $ = cheerio.load(wv.html);
    const items: ReviewCommentItem[] = [];

    // Heuristic extraction of comment items from generic comment pages
    const candidates = $(
      '.comment-item, .review-item, [class*="comment_item"], [class*="commentItem"], li',
    );
    candidates.each((idx, el) => {
      const $el = $(el);
      const text = $el.find('.content, .comment-content, p').first().text().trim() || $el.text().trim();
      if (!text || text.length < 2 || text.length > 800) return;
      const author =
        $el.find('.author, .user-name, .nickname, [class*="name"]').first().text().trim() ||
        `书友 #${idx + 1}`;
      const time = $el.find('.time, .date, [class*="time"]').first().text().trim();
      const likesText = $el.find('.like, .digg, [class*="like"]').first().text().trim();
      items.push({
        id: `wv-${idx}`,
        author,
        content: text,
        time,
        likes: parseInt(likesText, 10) || 0,
      });
    });

    return {
      key,
      bookUrl: book.bookUrl,
      chapterIndex: chapter.index,
      paragraphIndex: bubble.paragraphIndex,
      protocol: 'webview',
      items: items.slice(0, 100),
      rawHtml: wv.html,
      fetchedAt: Date.now(),
    };
  }

  /** 提交段评/章评（支持无评论段落主动发评 + 离线待发账本持久化） */
  submitPendingComment(input: {
    bookUrl: string;
    chapterIndex: number;
    paragraphIndex: number;
    kind: 0 | 1;
    content: string;
  }): PendingReviewComment {
    const text = input.content.trim().slice(0, 500);
    if (!text) throw new Error('评论内容不能为空');
    const item: PendingReviewComment = {
      id: `pr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      bookUrl: input.bookUrl,
      chapterIndex: input.chapterIndex,
      paragraphIndex: input.paragraphIndex,
      kind: input.kind,
      content: text,
      status: 2, // 已记录至本地评论库（如有书源 postReviewUrl 可在此扩展远程投递）
      createdAt: Date.now(),
    };
    this.store.savePendingReview(item);
    return item;
  }
}
