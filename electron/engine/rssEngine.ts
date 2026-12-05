import * as cheerio from 'cheerio';
import type { RssArticle, RssSource } from '../../shared/types';
import {
  evaluateElementsRule,
  evaluateStringRule,
  htmlToCleanText,
  resolveUrl,
  type RuleContext,
} from './ruleParser';
import type { LegadoStore } from '../store';

export class RssEngineService {
  constructor(private store: LegadoStore) {}

  async fetchArticles(source: RssSource): Promise<RssArticle[]> {
    let headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
    };
    if (source.header) {
      try {
        headers = { ...headers, ...(JSON.parse(source.header) as Record<string, string>) };
      } catch {
        // ignore
      }
    }

    const res = await fetch(source.sourceUrl, { headers });
    if (!res.ok) throw new Error(`订阅源请求失败: HTTP ${res.status}`);
    const body = await res.text();
    const finalUrl = res.url || source.sourceUrl;

    // Custom rules mode
    if (source.ruleArticles) {
      const ctx: RuleContext = {
        baseUrl: finalUrl,
        variables: {},
        store: this.store,
      };
      const items = evaluateElementsRule(body, source.ruleArticles, ctx);
      return items
        .map((el, idx): RssArticle => {
          const title = evaluateStringRule(el, source.ruleTitle, ctx) || `条目 ${idx + 1}`;
          const rawLink = evaluateStringRule(el, source.ruleLink, ctx);
          const rawImg = evaluateStringRule(el, source.ruleImage, ctx);
          return {
            origin: source.sourceUrl,
            originName: source.sourceName,
            link: rawLink ? resolveUrl(finalUrl, rawLink) : `${finalUrl}#${idx}`,
            title,
            pubDate: evaluateStringRule(el, source.rulePubDate, ctx),
            description: htmlToCleanText(evaluateStringRule(el, source.ruleDescription, ctx)),
            image: rawImg ? resolveUrl(finalUrl, rawImg) : undefined,
            read: false,
            order: idx,
          };
        })
        .filter((a) => a.title);
    }

    // Standard RSS 2.0 / Atom XML parser
    const $ = cheerio.load(body, { xmlMode: true });
    const articles: RssArticle[] = [];

    const rssItems = $('item');
    if (rssItems.length > 0) {
      rssItems.each((idx, el) => {
        const $el = $(el);
        const title = $el.find('title').first().text().trim();
        const link = $el.find('link').first().text().trim();
        const pubDate = $el.find('pubDate, dc\\:date').first().text().trim();
        const desc = $el.find('description').first().text().trim();
        const content = $el.find('content\\:encoded').first().text().trim() || desc;
        const imgMatch = content.match(/<img[^>]+src=["']([^"']+)["']/i);
        articles.push({
          origin: source.sourceUrl,
          originName: source.sourceName,
          link: link || `${finalUrl}#rss-${idx}`,
          title: title || `未命名文章 ${idx + 1}`,
          pubDate,
          description: htmlToCleanText(desc).slice(0, 260),
          content,
          image: imgMatch?.[1],
          read: false,
          order: idx,
        });
      });
      return articles;
    }

    $('entry').each((idx, el) => {
      const $el = $(el);
      const title = $el.find('title').first().text().trim();
      const link = $el.find('link').first().attr('href') || $el.find('link').first().text().trim();
      const pubDate = $el.find('updated, published').first().text().trim();
      const summary = $el.find('summary').first().text().trim();
      const content = $el.find('content').first().text().trim() || summary;
      const imgMatch = content.match(/<img[^>]+src=["']([^"']+)["']/i);
      articles.push({
        origin: source.sourceUrl,
        originName: source.sourceName,
        link: link || `${finalUrl}#atom-${idx}`,
        title: title || `未命名文章 ${idx + 1}`,
        pubDate,
        description: htmlToCleanText(summary || content).slice(0, 260),
        content,
        image: imgMatch?.[1],
        read: false,
        order: idx,
      });
    });

    return articles;
  }
}
