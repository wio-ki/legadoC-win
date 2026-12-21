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
    'electron/engine/legadoJsRuntime.ts',
    'electron/engine/bookTools.ts',
    'electron/engine/ttsScriptEngine.ts',
    'electron/engine/ttsEngine.ts',
    'electron/engine/webServer.ts',
    'electron/store.ts',
  ],
  outdir: tmpDir,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['bufferutil', 'utf-8-validate'],
  plugins: [electronMockPlugin],
});

await esbuild.build({
  entryPoints: ['shared/ttsText.ts'],
  outfile: path.join(tmpDir, 'ttsText.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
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
const {
  TtsScriptEngineRuntime,
  extractJsonByPath,
  buildWavHeader,
} = await import(`file:///${path.join(tmpDir, 'engine/ttsScriptEngine.js').replace(/\\/g, '/')}`);
const { TtsEngineService } = await import(
  `file:///${path.join(tmpDir, 'engine/ttsEngine.js').replace(/\\/g, '/')}`
);
const {
  isSpeakableText,
  sanitizeTtsText,
  splitLongTtsText,
  cleanIpcErrorMessage,
} = await import(`file:///${path.join(tmpDir, 'ttsText.js').replace(/\\/g, '/')}`);

const { BookSourceEngine } = await import(
  `file:///${path.join(tmpDir, 'engine/bookSourceEngine.js').replace(/\\/g, '/')}`
);

const { LegadoJsRuntime } = await import(
  `file:///${path.join(tmpDir, 'engine/legadoJsRuntime.js').replace(/\\/g, '/')}`
);

const { BookToolsService } = await import(
  `file:///${path.join(tmpDir, 'engine/bookTools.js').replace(/\\/g, '/')}`
);

const { LegadoWebServer } = await import(
  `file:///${path.join(tmpDir, 'engine/webServer.js').replace(/\\/g, '/')}`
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

test('BookToolsService supports in-book search and TXT/TXT-ZIP roundtrip export/import', async () => {
  const dataRoot = path.join(tmpDir, 'tools-db');
  const store = new LegadoStore(dataRoot);
  const engine = new BookSourceEngine(store);
  const tools = new BookToolsService(store, engine);

  const book = {
    bookUrl: 'https://demo/b1',
    tocUrl: '',
    origin: 'src1',
    originName: '测试源',
    name: '修仙纪事',
    author: '清风',
    type: 8,
    mediaType: 0,
    group: 0,
    latestChapterTime: 1,
    lastCheckTime: 1,
    lastCheckCount: 0,
    totalChapterNum: 2,
    durChapterIndex: 0,
    durChapterPos: 0,
    durChapterTime: 1,
    canUpdate: true,
    order: 0,
    originOrder: 0,
  };
  store.saveBook(book);
  store.saveChapters(book.bookUrl, [
    { url: 'https://demo/c1', title: '第一章 灵气复苏', bookUrl: book.bookUrl, index: 0 },
    { url: 'https://demo/c2', title: '第二章 剑出青冥', bookUrl: book.bookUrl, index: 1 },
  ]);
  store.saveChapterContent(book.bookUrl, 0, '少年握紧青锋剑，静听山风。\n灵气自东方涌来。');
  store.saveChapterContent(book.bookUrl, 1, '一道剑光划破长空，青锋剑鸣不止。');

  const hits = tools.searchInBook(book.bookUrl, '青锋剑');
  assert.equal(hits.length, 2);
  assert.equal(hits[0].chapterIndex, 0);
  assert.equal(hits[1].chapterIndex, 1);

  const zipPath = path.join(tmpDir, 'export-test.zip');
  const exp = await tools.exportBook(book.bookUrl, zipPath, 'zip');
  assert.equal(exp.exported, 2);
  assert.equal(exp.missing, 0);
  assert.ok(fs.existsSync(zipPath));

  const store2 = new LegadoStore(path.join(tmpDir, 'tools-db-2'));
  const tools2 = new BookToolsService(store2, new BookSourceEngine(store2));
  const reimported = await tools2.importBookArchiveZip(zipPath);
  assert.equal(reimported.name, '修仙纪事');
  assert.equal(store2.getChapters(reimported.bookUrl).length, 2);
  assert.ok(store2.getChapterContent(reimported.bookUrl, 1)?.includes('青锋剑'));
});

test('LegadoWebServer exposes compatible /getBookshelf and /getBookSources endpoints', async () => {
  const dataRoot = path.join(tmpDir, 'web-db');
  const store = new LegadoStore(dataRoot);
  const engine = new BookSourceEngine(store);
  store.saveBookSources([
    {
      bookSourceUrl: 'https://src.example',
      bookSourceName: '示例书源',
      bookSourceType: 0,
      customOrder: 0,
      enabled: true,
      enabledExplore: false,
      lastUpdateTime: 1,
      respondTime: 1000,
      weight: 0,
    },
  ]);

  const srv = new LegadoWebServer(store, engine);
  const port = 18922 + Math.floor(Math.random() * 500);
  const status = await srv.start(port);
  assert.equal(status.running, true);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/getBookSources`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.isSuccess, true);
    assert.equal(json.data.length, 1);
    assert.equal(json.data[0].bookSourceName, '示例书源');
  } finally {
    await srv.stop();
  }
});

test('LegadoJsRuntime executes loginUrl + jsLib + loginUi actions synchronously with toast & cookie persistence', async () => {
  const dataRoot = path.join(tmpDir, 'login-runtime-db');
  const store = new LegadoStore(dataRoot);
  const engine = new BookSourceEngine(store);

  const syntheticSource = {
    bookSourceUrl: 'demo-login-source',
    bookSourceName: '测试登录书源',
    bookSourceType: 0,
    customOrder: 0,
    enabled: true,
    enabledExplore: true,
    lastUpdateTime: 1,
    respondTime: 1000,
    weight: 0,
    jsLib: `
      function getTok() { return cookie.getCookie('https://demo.local'); }
      function setTok(v) { cookie.setCookie('https://demo.local', 'token=' + v); }
    `,
    loginUrl: `
      function login(flag) {
        if (!result.邮箱 || !result.密码) {
          java.longToast('请先输入账号密码');
          return false;
        }
        setTok('ok_' + result.邮箱);
        source.setVariable(JSON.stringify({ user: result.邮箱 }));
        java.longToast('登录成功:' + result.邮箱);
        return true;
      }
      function checkToken() {
        java.toast('CK=' + getTok());
      }
    `,
    loginUi: JSON.stringify([
      { name: '邮箱', type: 'text' },
      { name: '密码', type: 'password' },
      { name: '登录账号', type: 'button', action: 'login(true)' },
      { name: '查看状态', type: 'button', action: 'checkToken()' },
    ]),
  };

  store.saveBookSources([syntheticSource]);

  const ui = await engine.resolveSourceLoginUi(syntheticSource);
  assert.equal(ui.isUrlLogin, false);
  assert.equal(ui.rows.length, 4);

  const emptyRes = await engine.runSourceLoginAction(syntheticSource, 'login(true)', { 邮箱: '', 密码: '' });
  assert.equal(emptyRes.ok, true);
  assert.ok(emptyRes.toasts.some((t) => t.includes('请先输入账号密码')));

  const okRes = await engine.runSourceLoginAction(syntheticSource, 'login(true)', {
    邮箱: 'a@b.com',
    密码: '123',
  });
  assert.equal(okRes.ok, true);
  assert.ok(okRes.toasts.some((t) => t.includes('登录成功:a@b.com')));
  assert.ok(store.getSourceVariable('demo-login-source').includes('a@b.com'));

  const ckRes = await engine.runSourceLoginAction(syntheticSource, 'checkToken()', {});
  assert.equal(ckRes.ok, true);
  assert.ok(ckRes.toasts.some((t) => t.includes('token=ok_a@b.com')));
});

test('data:;base64 URL decodes to HEX and ordered <js>$.data pipeline + batch let scoping works', async () => {
  const dataRoot = path.join(tmpDir, 'data-url-db');
  const store = new LegadoStore(dataRoot);
  const engine = new BookSourceEngine(store);

  const source = {
    bookSourceUrl: 'data-url-demo',
    bookSourceName: 'DataUrl聚合测试源',
    bookSourceType: 0,
    customOrder: 0,
    enabled: true,
    enabledExplore: false,
    lastUpdateTime: 1,
    respondTime: 1000,
    weight: 0,
    searchUrl: `<js>
      let payload = java.base64Encode(JSON.stringify({ key: key, page: page }));
      'data:;base64,' + payload + ',{"type":"s"}';
    </js>`,
    ruleSearch: {
      bookList: `<js>
        const q = JSON.parse(java.hexDecodeToString(result));
        JSON.stringify({
          data: [
            { book_id: '101', book_name: q.key + '传', author: '甲', source: '番茄' },
            { book_id: '102', book_name: q.key + '录', author: '乙', source: '七猫' }
          ]
        });
      </js>$.data`,
      name: '$.book_name',
      author: '$.author',
      bookUrl: `<js>
        let book_id = result.book_id;
        'data:;base64,' + java.base64Encode(JSON.stringify({ book_id })) + ',{"type":"d"}';
      </js>`,
    },
  };

  store.saveBookSources([source]);
  const res = await engine.searchBooks('边庭雪');
  assert.equal(res.length, 2);
  assert.equal(res[0].name, '边庭雪传');
  assert.equal(res[1].name, '边庭雪录');
  assert.ok(res[0].bookUrl.startsWith('data:;base64,'));
  assert.ok(res[1].bookUrl.startsWith('data:;base64,'));
});

test('postProcessChapter accurately parses 段评 base64 SVG, 本章说 qtbzs, 神评, header-protected novel images, and short drama video URLs', () => {
  const dataRoot = path.join(tmpDir, 'rich-content-db');
  const store = new LegadoStore(dataRoot);
  const engine = new BookSourceEngine(store);

  const novelBook = {
    bookUrl: 'https://demo/novel1',
    tocUrl: 'https://demo/novel1/toc',
    origin: 'demo-src',
    originName: '光遇测试',
    name: '测试小说',
    author: '作者',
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
  const ch = { url: 'https://demo/ch1', title: '第1章', bookUrl: novelBook.bookUrl, index: 0 };
  const svgB64 = Buffer.from('<svg><text>99+</text></svg>', 'utf8').toString('base64');

  const rawChapter = [
    `<p>第一段带段评<img src="data:image/svg+xml;base64,${svgB64},{"click":"showCmt('https://v1.example.com/get_review?p=1', '番茄' ,'段评')","style":"text"}"></p>`,
    `<p><img src="https://cdn.example.com/novel-pic.jpg,{"headers":{"Referer":"https://example.com"}}"></p>`,
    `<p><img src="https://v1.example.com/god_svg?id=7,{"click":"showCmt('https://v1.example.com/get_review?p=2','段评' )","style":"FULL"}"></p>`,
    `<img src="https://v1.example.com/chapter_review_svg?book_id=1&img=1,{'type':'qtbzs',"click":"showCmt('https://v1.example.com/get_review?book_id=1','番茄','本章说' )",'style':'FULL'}">`,
  ].join('\n');

  const parsed = engine.postProcessChapter(novelBook, ch, rawChapter);
  assert.equal(parsed.paragraphs.length, 4);

  // 1. 段评 inline bubble with base64 SVG count = 99 / label = '99+' and clickJs
  assert.equal(parsed.paragraphs[0].text, '第一段带段评');
  assert.equal(parsed.paragraphs[0].bubbles.length, 1);
  assert.equal(parsed.paragraphs[0].bubbles[0].count, 99);
  assert.equal(parsed.paragraphs[0].bubbles[0].label, '99+');
  assert.ok(parsed.paragraphs[0].bubbles[0].clickJs?.includes("showCmt('https://v1.example.com/get_review?p=1'"));

  // 2. Normal novel image with ,{headers:...} MUST NOT be dropped or turned into a bubble!
  assert.equal(parsed.paragraphs[1].bubbles.length, 0);
  assert.equal(parsed.paragraphs[1].richImages.length, 1);
  assert.equal(parsed.paragraphs[1].richImages[0].kind, 'normal');
  assert.equal(parsed.paragraphs[1].richImages[0].src, 'https://cdn.example.com/novel-pic.jpg');
  assert.equal(parsed.paragraphs[1].richImages[0].headers?.Referer, 'https://example.com');

  // 3. 神评论 full-width clickable card
  assert.equal(parsed.paragraphs[2].richImages.length, 1);
  assert.equal(parsed.paragraphs[2].richImages[0].kind, 'god');
  assert.equal(parsed.paragraphs[2].richImages[0].src, 'https://v1.example.com/god_svg?id=7');
  assert.ok(parsed.paragraphs[2].richImages[0].clickJs?.includes('showCmt'));

  // 4. 本章说 qtbzs card with mixed single/double quotes
  assert.equal(parsed.paragraphs[3].richImages.length, 1);
  assert.equal(parsed.paragraphs[3].richImages[0].kind, 'chapter_review');
  assert.equal(parsed.paragraphs[3].richImages[0].src, 'https://v1.example.com/chapter_review_svg?book_id=1&img=1');
  assert.ok(parsed.paragraphs[3].richImages[0].clickJs?.includes('本章说'));

  // 5. Short drama video URL auto-detection & BookType.video (4) auto-upgrade!
  const dramaBook = { ...novelBook, bookUrl: 'https://demo/drama1', name: '孤灯遇暖第三季！', type: 8, mediaType: 0 };
  store.saveBook(dramaBook);
  const dramaUrl =
    'http://dj.qingtian618.com/video/cached/7698645799097355326/720p?key=abc&url=https%3A%2F%2Fv11-reading-video.fqnovelvod.com%2Fvideo%2Ftest%2F%3Fmime_type%3Dvideo_mp4';
  const dramaParsed = engine.postProcessChapter(dramaBook, ch, dramaUrl);
  assert.equal(dramaParsed.videoUrl, dramaUrl);
  assert.equal(dramaParsed.paragraphs.length, 0);
  assert.equal(dramaParsed.updatedBook?.mediaType, 3);
  assert.equal((dramaParsed.updatedBook?.type & 4) !== 0, true);

  // 6. Audio book hosted on fqnovelvod.com with /video/...&mime_type=audio_mpeg MUST be classified as audioUrl, NOT videoUrl!
  const audioBook2 = { ...novelBook, bookUrl: 'https://demo/audio2', name: '番茄有声测试', type: 32, mediaType: 1 };
  const audioVodUrl =
    'https://v5-novelapp.fqnovelvod.com/abc/video/tos/cn/tos-cn-v-710116/xyz/?mime_type=audio_mpeg&qs=13';
  const audioParsed = engine.postProcessChapter(audioBook2, ch, audioVodUrl);
  assert.equal(audioParsed.audioUrl, audioVodUrl);
  assert.equal(audioParsed.videoUrl, undefined);
  assert.equal(audioParsed.paragraphs.length, 0);
});

test('V2 TtsScriptEngineRuntime loads all 5 official Android TTS scripts, options, voices, styles, JSON path & WAV header', async () => {
  const dataRoot = path.join(tmpDir, 'tts-v2-db');
  const store = new LegadoStore(dataRoot);
  const rt = new TtsScriptEngineRuntime(store);

  const engines = rt.getEngines();
  assert.equal(engines.length, 5);
  const ids = engines.map((e) => e.id);
  assert.ok(ids.includes('next_edge_proxy'));
  assert.ok(ids.includes('multitts_forwarder'));
  assert.ok(ids.includes('mimo_v25_tts'));
  assert.ok(ids.includes('stepfun_stepaudio_2_5_tts_v2_manual'));
  assert.ok(ids.includes('mossland_moss_tts'));

  // Load options() & voices() for MiMo V2.5 & Mossland
  const mimoOpts = await rt.loadOptions('mimo_v25_tts');
  assert.ok(mimoOpts.some((o) => o.key === 'apiKey' && o.type === 'password'));
  const mimoVoices = await rt.fetchVoices('mimo_v25_tts', true);
  assert.equal(mimoVoices.length, 4);
  assert.ok((mimoVoices[0].styles || []).length >= 10);

  const mossVoices = await rt.fetchVoices('mossland_moss_tts', true);
  assert.ok(mossVoices.length > 100);

  // Import custom V2 JS script + classic HTTP TTS JSON
  const customImport = rt.importText(`
    // @name 单元测试脚本TTS
    // @uuid unit_test_tts
    // @audioType audio/mpeg
    function options() { return [{ key: 'token', label: 'Token', type: 'text', defaultValue: 'abc' }]; }
    function voices() { return [{ id: 'v1', name: '测试音色' }]; }
    function synthesize(text, voice, params, options) {
      return { url: 'https://tts.test/api?t=' + encodeURIComponent(text) + '&v=' + voice.id, method: 'GET' };
    }
  `);
  assert.equal(customImport.kind, 'script');
  assert.equal(customImport.count, 1);
  assert.ok(rt.getEngineById('unit_test_tts'));

  const httpImport = rt.importText(JSON.stringify([{ id: -999, name: '测试HTTP', url: 'https://demo.local/tts?t={{speakText}}' }]));
  assert.equal(httpImport.kind, 'http');
  assert.equal(httpImport.count, 1);

  // JSON path extraction (MiMo audioExtract) & 44-byte PCM->WAV header
  const extracted = extractJsonByPath(
    { choices: [{ message: { audio: { data: 'UklGRg==' } } }] },
    'choices[0].message.audio.data',
  );
  assert.equal(extracted, 'UklGRg==');

  const wavHdr = buildWavHeader(1024, { sampleRate: 24000, channels: 1, bitsPerSample: 16 });
  assert.equal(wavHdr.length, 44);
  assert.equal(wavHdr.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wavHdr.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wavHdr.readUInt32LE(40), 1024);
});

test('TTS text filtering skips ellipsis/punctuation-only lines, strips XML control chars, splits long paragraphs, and returns silent WAV defensively', async () => {
  // Non-speakable punctuation/symbol/whitespace lines
  for (const s of ['', '   ', '........', '……', '————', '***', '【】', '「」', '\u200B\uFEFF', '🔥🎉']) {
    assert.equal(isSpeakableText(s), false, `expected non-speakable: ${JSON.stringify(s)}`);
  }
  // Speakable lines (including quoted ellipsis, numbers, single CJK char)
  for (const s of ['“杨过……”', '【凡签到者，可增加10cm，地方任选！】', '嗯', '10086', 'A < B && C > D']) {
    assert.equal(isSpeakableText(s), true, `expected speakable: ${JSON.stringify(s)}`);
  }

  // Strips illegal XML 1.0 control characters
  assert.equal(sanitizeTtsText('正常\u0000文字\u000B测试\u200B'), '正常文字测试');

  // Splits long paragraph at natural sentence boundaries
  const longText = '杨过十二岁这年，最大的愿望就两个。第一，别断胳膊。第二，别饿死。'.repeat(30);
  const chunks = splitLongTtsText(longText, 300);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((c) => c.length <= 300));

  // Cleans Electron IPC error wrapper prefix
  assert.equal(
    cleanIpcErrorMessage("Error invoking remote method 'tts:synthesize': Error: Edge 神经语音握手被拒绝 (HTTP 429)"),
    'Edge 神经语音握手被拒绝 (HTTP 429)',
  );

  // Defensive non-speakable synthesis returns valid silent WAV without touching network
  const store = new LegadoStore(path.join(tmpDir, 'tts-silent-db'));
  const ttsSvc = new TtsEngineService(store);
  const res = await ttsSvc.synthesize({ text: '........', engine: 'edge', voiceId: 'zh-CN-XiaoxiaoNeural' });
  assert.equal(res.mimeType, 'audio/wav');
  assert.ok(Buffer.from(res.audioBase64, 'base64').subarray(0, 4).toString('ascii') === 'RIFF');
});

test('manga chapters keep their pages when the same source hides novel illustrations', async () => {
  const store = new LegadoStore(path.join(tmpDir, 'manga-chapter-db'));
  const engine = new BookSourceEngine(store);
  const origin = 'mixed-source';
  const source = {
    bookSourceUrl: origin,
    bookSourceName: '图文聚合',
    bookSourceType: 0,
    ruleContent: {
      content: `<js>
        const vars = JSON.parse(source.getVariable());
        let content = java.hexDecodeToString(result);
        if (vars['更多设置']['显示图片'] === 'false') content = content.replace(/<img[^>]*>/g, '');
        if (chapter.index === 1) {
          vars.lastChapter = chapter.index;
          source.setVariable(JSON.stringify(vars));
        }
        JSON.stringify({content});
      </js>$.content`,
    },
  };
  store.saveBookSources([source]);
  const prefs = { 更多设置: { 显示图片: 'false', 其他: '保留' } };
  store.setSourceVariable(origin, JSON.stringify(prefs));
  const manga = { bookUrl: 'demo:manga', origin, type: 64, mediaType: 2 };
  const novel = { bookUrl: 'demo:novel', origin, type: 8, mediaType: 0 };
  const images = ['https://demo/1.jpg', 'https://demo/2.jpg'];
  const tags = images.map((url) => '<img src="' + url + '" />').join('\n');
  const chapter = {
    index: 0, title: '第一话', bookUrl: manga.bookUrl,
    url: 'data:;base64,' + Buffer.from(tags).toString('base64'),
  };
  const first = await engine.fetchChapterContent(manga, chapter);
  assert.deepEqual(first.paragraphs.flatMap((p) => p.images), images);
  assert.equal(store.getChapterContent(manga.bookUrl, 0), tags);
  assert.equal(store.getSourceVariable(origin), JSON.stringify(prefs));

  const [next, text] = await Promise.all([
    engine.fetchChapterContent(manga, { ...chapter, index: 1 }, false, 0, true),
    engine.fetchChapterContent(novel, {
      ...chapter,
      bookUrl: novel.bookUrl,
      url: 'data:;base64,' + Buffer.from('正文' + tags).toString('base64'),
    }),
  ]);
  assert.deepEqual(next.paragraphs.flatMap((p) => p.images), images);
  assert.equal(text.rawContent, '正文');
  assert.deepEqual(JSON.parse(store.getSourceVariable(origin)), { ...prefs, lastChapter: 1 });
});

test('postProcessChapter accurately extracts novel inline images with width/height/&amp;, manga images, and auto-upgrades audio book URLs', () => {
  const store = new LegadoStore(path.join(tmpDir, 'media-fix-db'));
  const engine = new BookSourceEngine(store);

  const novelBook = {
    bookUrl: 'https://demo/novel-img',
    tocUrl: '',
    origin: 'src1',
    originName: '光遇聚合',
    name: '测试小说插图',
    author: '作者',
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
  const ch = { url: 'https://demo/c34', baseUrl: 'https://demo/c34', title: '第34章', bookUrl: novelBook.bookUrl, index: 33 };
  const rawNovel = [
    `<p>直接扎入了突厥部！<img src="data:image/svg+xml;base64,${Buffer.from('<svg><text>13</text></svg>').toString('base64')},{"click":"showCmt('https://v1.example.com/p','番茄','段评')","style":"text"}"></p>`,
    '<img src="http://p3-reading-sign.fqnovelpic.com/novel-pic-r/327a4b0691e9921f4837582fcaae56e2~tplv-noop.jpeg?lk3s=8d963091&amp;x-expires=1891150525&amp;x-signature=%2BJ1G6%3D" width="760" height="1140">',
    '<p>这一万先头骑兵如虎入羊群。</p>',
    `<img src="https://v1.example.com/chapter_review_svg?img=1,{'type':'qtbzs',"click":"showCmt('https://v1.example.com/r','番茄','本章说')",'style':'FULL'}">`,
  ].join('\n');

  const resNovel = engine.postProcessChapter(novelBook, ch, rawNovel);
  assert.equal(resNovel.paragraphs[0].bubbles.length, 1);
  assert.equal(resNovel.paragraphs[0].bubbles[0].count, 13);
  assert.equal(resNovel.paragraphs[1].images.length, 1);
  assert.equal(
    resNovel.paragraphs[1].images[0],
    'http://p3-reading-sign.fqnovelpic.com/novel-pic-r/327a4b0691e9921f4837582fcaae56e2~tplv-noop.jpeg?lk3s=8d963091&x-expires=1891150525&x-signature=%2BJ1G6%3D',
  );
  assert.equal(resNovel.paragraphs[3].richImages[0].kind, 'chapter_review');

  // Manga self-closing <img> with width/height
  const mangaRaw = '<img src="https://p6-novel.byteimg.com/origin/novel-pic/d6e57aeb75907e664a6cc0509c0d8f21" width="1280" height="2275" />\n<img src="https://p6-novel.byteimg.com/origin/novel-pic/dbfb00836c86a7c1494c36caa225b415" width="1280" height="2275" />';
  const resManga = engine.postProcessChapter({ ...novelBook, type: 64, mediaType: 2 }, ch, mangaRaw);
  assert.equal(resManga.paragraphs.length, 2);
  assert.equal(resManga.paragraphs[0].images[0], 'https://p6-novel.byteimg.com/origin/novel-pic/d6e57aeb75907e664a6cc0509c0d8f21');
  assert.equal(resManga.paragraphs[1].images[0], 'https://p6-novel.byteimg.com/origin/novel-pic/dbfb00836c86a7c1494c36caa225b415');

  // Audio book direct URL hosted on VOD CDN with mime_type=audio_mpeg auto-upgrades mediaType -> 1
  const audioBook = { ...novelBook, bookUrl: 'https://demo/audio-book', type: 8, mediaType: 0 };
  store.saveBook(audioBook);
  const resAudio = engine.postProcessChapter(
    audioBook,
    ch,
    'https://v5-novelapp.fqnovelvod.com/abc/video/tos/cn/xyz/?a=1967&mime_type=audio_mpeg&qs=13',
  );
  assert.ok(resAudio.audioUrl?.includes('mime_type=audio_mpeg'));
  assert.equal(resAudio.videoUrl, undefined);
  assert.equal(resAudio.updatedBook?.mediaType, 1);
  assert.equal(resAudio.updatedBook?.type, 32);
});

test('LegadoJsRuntime suppresses silent preload toasts and collapses raw upstream proxyconnect errors', async () => {
  const store = new LegadoStore(path.join(tmpDir, 'toast-sanitize-db'));
  const runtime = new LegadoJsRuntime(store);
  const emitted = [];
  const fakeWin = {
    isDestroyed: () => false,
    webContents: {
      send: (channel, payload) => emitted.push({ channel, payload }),
    },
  };
  const src = {
    bookSourceUrl: 'https://demo.source',
    bookSourceName: '测试书源',
    bookSourceType: 0,
    enabled: true,
    enabledExplore: false,
    customOrder: 0,
    weight: 0,
    lastUpdateTime: 0,
  };

  const noisyErr =
    'Get "https://api.example.com/?version_name=6.6.5.32&device_brand=Xiaomi&cdid=d4823f0e": proxyconnect tcp: dial tcp 219.154.201.122:6666: connect: connection refused';

  // 1) Foreground noisy proxyconnect error -> collapsed into friendly message
  const fg = await runtime.execute({
    source: src,
    code: `java.toast(${JSON.stringify(noisyErr)}); java.toast('正常短提示');`,
    mainWindow: fakeWin,
    silent: false,
  });
  assert.equal(fg.ok, true);
  assert.equal(fg.toasts.length, 2);
  assert.equal(emitted.length, 2);
  assert.equal(emitted[0].channel, 'source:toast');
  assert.equal(emitted[0].payload.message, '书源服务端代理连接异常，建议切换书源线路或稍后重试');
  assert.equal(emitted[1].payload.message, '正常短提示');

  // 2) Silent background preload -> no IPC toast sent to mainWindow
  emitted.length = 0;
  const bg = await runtime.execute({
    source: src,
    code: `java.toast(${JSON.stringify(noisyErr)});`,
    mainWindow: fakeWin,
    silent: true,
  });
  assert.equal(bg.ok, true);
  assert.equal(bg.toasts.length, 1);
  assert.equal(emitted.length, 0);
});
