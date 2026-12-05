import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

// Bundle pure engine modules into a temp directory so Node test runner executes the exact TypeScript source
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'legadoc-win-test-'));

const electronMockPlugin = {
  name: 'mock-electron',
  setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'mock-electron' }));
    build.onLoad({ filter: /.*/, namespace: 'mock-electron' }, () => ({
      contents: `
        module.exports = {
          app: { isReady: () => false, getPath: () => '', getVersion: () => '1.0.0' },
          session: { fromPartition: () => ({ cookies: { get: async () => [], set: async () => {} }, webRequest: { onBeforeRequest: () => {} } }) },
          BrowserWindow: class {}
        };
      `,
      loader: 'js',
    }));
  },
};

await esbuild.build({
  entryPoints: [
    'electron/engine/ruleParser.ts',
    'electron/engine/localBookParser.ts',
    'electron/engine/bookSourceEngine.ts',
    'electron/store.ts',
  ],
  outdir: tmpDir,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  plugins: [electronMockPlugin],
});

const {
  evaluateStringRule,
  evaluateElementsRule,
  buildUrlSpec,
  htmlToCleanText,
} = await import(`file:///${path.join(tmpDir, 'engine/ruleParser.js').replace(/\\/g, '/')}`);

const { splitTxtChapters } = await import(
  `file:///${path.join(tmpDir, 'engine/localBookParser.js').replace(/\\/g, '/')}`
);

const { LegadoStore } = await import(
  `file:///${path.join(tmpDir, 'store.js').replace(/\\/g, '/')}`
);

const { BookSourceEngine } = await import(
  `file:///${path.join(tmpDir, 'engine/bookSourceEngine.js').replace(/\\/g, '/')}`
);

test('RuleParser supports CSS/Default, JSONPath, Regex, @js and java.* bridge', () => {
  const html = `
    <div class="list">
      <div class="item"><a href="/book/1">诡秘之主</a><span class="author">作者：爱潜水的乌贼</span></div>
      <div class="item"><a href="/book/2">凡人修仙传</a><span class="author">作者：忘语</span></div>
    </div>
  `;
  const ctx = { baseUrl: 'https://demo.read', variables: {} };
  const items = evaluateElementsRule(html, 'class.item', ctx);
  assert.equal(items.length, 2);

  const name = evaluateStringRule(items[0], 'tag.a.0@text', ctx);
  assert.equal(name, '诡秘之主');

  const author = evaluateStringRule(items[0], 'class.author@text##作者：##', ctx);
  assert.equal(author, '爱潜水的乌贼');

  const jsDerived = evaluateStringRule(
    items[1],
    'tag.a.0@text@js:java.md5Encode16(result) + ":" + result',
    ctx,
  );
  assert.ok(jsDerived.endsWith(':凡人修仙传'));
  assert.equal(jsDerived.split(':')[0].length, 16);

  const json = JSON.stringify({ data: { books: [{ title: '道诡异仙', id: 42 }] } });
  assert.equal(evaluateStringRule(json, '$.data.books[0].title', ctx), '道诡异仙');
});

test('buildUrlSpec parses legado POST JSON options and key/page templates', () => {
  const ctx = { baseUrl: 'https://api.example.com', variables: {} };
  const spec = buildUrlSpec(
    '/search?q={{key}}&p={{page}},{"method":"POST","body":"kw={{key}}","webView":true}',
    ctx,
    { key: '斗破', page: 2 },
  );
  assert.equal(spec.url, 'https://api.example.com/search?q=%E6%96%97%E7%A0%B4&p=2');
  assert.equal(spec.method, 'POST');
  assert.equal(spec.body, 'kw=斗破');
  assert.equal(spec.webView, true);
});

test('splitTxtChapters detects Chinese chapter titles accurately', () => {
  const sample = `
序言内容略。
第一章 穿越醒来
第一段正文。
第二段正文。
第二章 初入江湖
江湖风波起。
  `;
  const { chapters, contents } = splitTxtChapters(sample, 'local://demo.txt');
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].title, '第一章 穿越醒来');
  assert.equal(chapters[1].title, '第二章 初入江湖');
  assert.ok(contents[0].includes('第一段正文'));
});

test('LegadoStore nested collections prevent cycles and AudioTextFusion injects overlay bubbles', () => {
  const dataRoot = path.join(tmpDir, 'db');
  const store = new LegadoStore(dataRoot);
  const engine = new BookSourceEngine(store);

  // Nested collections cycle check
  store.saveCollection({
    id: 'c1',
    name: '玄幻',
    parentId: null,
    order: 0,
    createdAt: 1,
    updatedAt: 1,
    bookUrls: [],
  });
  store.saveCollection({
    id: 'c2',
    name: '子合集',
    parentId: 'c1',
    order: 0,
    createdAt: 1,
    updatedAt: 1,
    bookUrls: [],
  });
  assert.throws(() => {
    store.saveCollection({
      id: 'c1',
      name: '玄幻',
      parentId: 'c2',
      order: 0,
      createdAt: 1,
      updatedAt: 1,
      bookUrls: [],
    });
  }, /无法将合集移动到自身或子合集内/);

  // AudioTextFusion test
  const textBook = {
    bookUrl: 'https://t/book1',
    tocUrl: '',
    origin: 'src1',
    originName: '文本源',
    name: '测试小说',
    author: '作者A',
    type: 8,
    mediaType: 0,
    group: 0,
    latestChapterTime: 1,
    lastCheckTime: 1,
    lastCheckCount: 0,
    totalChapterNum: 1,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: 1,
    canUpdate: true,
    order: 0,
    originOrder: 0,
  };
  const audioBook = {
    ...textBook,
    bookUrl: 'https://a/book1',
    origin: 'src2',
    originName: '有声源',
    type: 32,
    mediaType: 1,
  };
  store.saveBook(textBook);
  store.saveBook(audioBook);
  store.saveChapters(textBook.bookUrl, [
    { url: 'https://t/ch1', title: '第一章 启程', bookUrl: textBook.bookUrl, index: 0 },
  ]);
  store.saveChapters(audioBook.bookUrl, [
    { url: 'https://a/ch1', title: '第1章 启程', bookUrl: audioBook.bookUrl, index: 0 },
  ]);
  store.saveChapterContent(
    textBook.bookUrl,
    0,
    `少年推开木门，迎面吹来一阵清风。<img src='data:image/svg+xml,<svg><text>12</text></svg>,{"click":"https://c/idea_comment?p=1","count":12}'>`,
  );
  store.saveChapterContent(
    audioBook.bookUrl,
    0,
    '[AUDIO_URL]https://a/1.mp3\n少年推开木门，迎面吹来一阵清风。',
  );

  const fusionRes = engine.fuseAudioAndTextBooks(audioBook.bookUrl, textBook.bookUrl);
  assert.equal(fusionRes.matchedChapters, 1);
  assert.equal(fusionRes.fusedBubbles, 1);

  const updatedAudioCh = store.getChapters(audioBook.bookUrl)[0];
  const processed = engine.postProcessChapter(
    audioBook,
    updatedAudioCh,
    store.getChapterContent(audioBook.bookUrl, 0),
  );
  assert.equal(processed.audioUrl, 'https://a/1.mp3');
  assert.equal(processed.paragraphs[0].bubbles.length, 1);
  assert.equal(processed.paragraphs[0].bubbles[0].count, 12);
});

test('htmlToCleanText preserves review img/usehtml while stripping formatting tags', () => {
  const out = htmlToCleanText('<p>第一段<img src="bubble,{&quot;count&quot;:5}"></p><p>第二段</p>');
  assert.ok(out.includes('第一段<img'));
  assert.ok(out.includes('\n第二段'));
});
