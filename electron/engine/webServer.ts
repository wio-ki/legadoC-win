import http from 'node:http';
import os from 'node:os';
import type { LegadoStore } from '../store';
import type { BookSourceEngine } from './bookSourceEngine';
import log from '../logger';

export interface WebServiceStatus {
  running: boolean;
  port: number;
  urls: string[];
}

/**
 * Windows 端内置阅读C 局域网 Web 服务（兼容手机端阅读 3.0 / 阅读C 协议）：
 * - GET  /getBookshelf      导出书架 JSON
 * - GET  /getBookSources    导出书源 JSON
 * - POST /saveBookSources   从手机端推送书源到 Windows
 * - GET  /getChapterList?url=...
 * - GET  /getBookContent?url=...&index=0
 */
export class LegadoWebServer {
  private server: http.Server | null = null;
  private port = 1122;

  constructor(
    private store: LegadoStore,
    private bookEngine: BookSourceEngine,
  ) {}

  getStatus(): WebServiceStatus {
    return {
      running: Boolean(this.server?.listening),
      port: this.port,
      urls: this.server?.listening ? this.getLocalUrls(this.port) : [],
    };
  }

  private getLocalUrls(port: number): string[] {
    const urls: string[] = [`http://127.0.0.1:${port}`];
    const ifaces = os.networkInterfaces();
    for (const entries of Object.values(ifaces)) {
      for (const info of entries || []) {
        if (info.family === 'IPv4' && !info.internal) {
          urls.push(`http://${info.address}:${port}`);
        }
      }
    }
    return urls;
  }

  async start(port = 1122): Promise<WebServiceStatus> {
    if (this.server?.listening) {
      if (this.port === port) return this.getStatus();
      await this.stop();
    }
    this.port = port;

    return new Promise((resolve, reject) => {
      const srv = http.createServer(async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }

        const sendJson = (data: unknown, isSuccess = true, errorMsg = '') => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ isSuccess, errorMsg, data }));
        };

        try {
          const u = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
          if (u.pathname === '/' || u.pathname === '/health') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              `<html><body style="font-family:sans-serif;padding:24px"><h2>阅读C · Windows Web 服务运行中</h2><p>兼容阅读 3.0 / 阅读C 接口：<code>/getBookshelf</code>、<code>/getBookSources</code>、<code>/getChapterList</code>、<code>/getBookContent</code></p></body></html>`,
            );
            return;
          }
          if (u.pathname === '/getBookshelf') {
            sendJson(this.store.getBooks());
            return;
          }
          if (u.pathname === '/getBookSources') {
            sendJson(this.store.getBookSources());
            return;
          }
          if (u.pathname === '/saveBookSources' && req.method === 'POST') {
            const chunks: Buffer[] = [];
            for await (const c of req) chunks.push(Buffer.from(c));
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const list = Array.isArray(parsed) ? parsed : [parsed];
            const r = this.store.saveBookSources(list);
            sendJson(r);
            return;
          }
          if (u.pathname === '/getChapterList') {
            const bookUrl = u.searchParams.get('url') || '';
            const list = this.store.getChapters(bookUrl);
            sendJson(list);
            return;
          }
          if (u.pathname === '/getBookContent') {
            const bookUrl = u.searchParams.get('url') || '';
            const idx = parseInt(u.searchParams.get('index') || '0', 10) || 0;
            const book = this.store.getBook(bookUrl);
            const ch = this.store.getChapters(bookUrl)[idx];
            if (!book || !ch) {
              sendJson(null, false, '找不到书籍或章节');
              return;
            }
            const data = await this.bookEngine.fetchChapterContent(book, ch, false);
            sendJson(data.cleanText);
            return;
          }
          res.writeHead(404);
          res.end('Not Found');
        } catch (e) {
          sendJson(null, false, e instanceof Error ? e.message : String(e));
        }
      });

      srv.on('error', (err) => reject(err));
      srv.listen(port, '0.0.0.0', () => {
        this.server = srv;
        log.info(`[web-server] Started on port ${port}`);
        resolve(this.getStatus());
      });
    });
  }

  async stop(): Promise<WebServiceStatus> {
    if (!this.server) return this.getStatus();
    return new Promise((resolve) => {
      this.server?.close(() => {
        this.server = null;
        log.info('[web-server] Stopped');
        resolve(this.getStatus());
      });
    });
  }
}
