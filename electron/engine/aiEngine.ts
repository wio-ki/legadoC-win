import type { BrowserWindow } from 'electron';
import type {
  AiChapterPurifyConfig,
  AiCreationProviderConfig,
  AiProviderConfig,
  CreationCard,
  CreationResult,
  ReplaceRule,
  StoryboardSegment,
} from '../../shared/types';
import type { LegadoStore } from '../store';

export interface AiChatStreamRequest {
  sessionId: string;
  providerId?: string;
  model?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}

export interface AiPurifyResult {
  cleanedParagraphs: string[];
  removedAdIndices: number[];
  suggestedRules: ReplaceRule[];
  summary: string;
}

export class AiEngineService {
  constructor(private store: LegadoStore) {}

  private resolveProvider(providerId?: string, model?: string): {
    provider: AiProviderConfig;
    model: string;
  } {
    const settings = this.store.getSettings();
    const providers = this.store.getAiProviders();
    const provider =
      providers.find((p) => p.id === (providerId || settings.aiActiveProviderId)) ||
      providers[0];
    if (!provider) throw new Error('未找到可用的 AI 供应商配置');
    if (!provider.baseUrl) throw new Error(`AI 供应商 ${provider.name} 缺少 Base URL`);
    return {
      provider,
      model: model || settings.aiActiveModel || provider.defaultModel || provider.models[0] || 'gpt-4o-mini',
    };
  }

  /** 流式 AI 对话（支持 reasoning_content / <think> 实时思考过程横条 + 用量与速度统计） */
  async streamChat(
    req: AiChatStreamRequest,
    win: BrowserWindow | null,
  ): Promise<{
    content: string;
    reasoning: string;
    usage: { promptTokens?: number; completionTokens?: number; totalTokens?: number; durationMs: number };
  }> {
    const { provider, model } = this.resolveProvider(req.providerId, req.model);
    const endpoint = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const startedAt = Date.now();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(provider.headers || {}),
    };
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: req.messages,
        stream: true,
        stream_options: { include_usage: true },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`AI 请求失败 (${res.status}): ${errText.slice(0, 260)}`);
    }

    const reader = res.body?.getReader();
    if (!reader) throw new Error('AI 响应流不可读');

    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let reasoning = '';
    let inThinkTag = false;
    let usage: { promptTokens?: number; completionTokens?: number; totalTokens?: number } = {};

    const emitChunk = (deltaContent: string, deltaReasoning: string) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('ai:stream-chunk', {
          sessionId: req.sessionId,
          deltaContent,
          deltaReasoning,
          content,
          reasoning,
        });
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload) as {
            choices?: Array<{
              delta?: { content?: string; reasoning_content?: string; reasoning?: string };
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
          };
          if (json.usage) {
            usage = {
              promptTokens: json.usage.prompt_tokens,
              completionTokens: json.usage.completion_tokens,
              totalTokens: json.usage.total_tokens,
            };
          }
          const delta = json.choices?.[0]?.delta;
          if (!delta) continue;

          let dReasoning = delta.reasoning_content || delta.reasoning || '';
          let dContent = delta.content || '';

          // Parse inline <think>...</think> tags transparently
          if (dContent.includes('<think>')) {
            inThinkTag = true;
            dContent = dContent.replace('<think>', '');
          }
          if (inThinkTag) {
            if (dContent.includes('</think>')) {
              const parts = dContent.split('</think>');
              dReasoning += parts[0];
              dContent = parts.slice(1).join('');
              inThinkTag = false;
            } else {
              dReasoning += dContent;
              dContent = '';
            }
          }

          if (dReasoning) reasoning += dReasoning;
          if (dContent) content += dContent;
          if (dContent || dReasoning) emitChunk(dContent, dReasoning);
        } catch {
          // ignore non-json SSE line
        }
      }
    }

    return {
      content,
      reasoning,
      usage: { ...usage, durationMs: Date.now() - startedAt },
    };
  }

  /**
   * 阅读C 特色：AI 章节净化（去广告 / 清噪声反劫持 / 修错别字），返回净化结果与可复用替换规则
   */
  async purifyChapter(
    bookName: string,
    paragraphs: string[],
    cfg: AiChapterPurifyConfig,
  ): Promise<AiPurifyResult> {
    const { provider, model } = this.resolveProvider();
    const endpoint = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const indexedText = paragraphs.map((p, i) => `[${i}] ${p}`).join('\n');

    const prompt = `你是小说章节净化引擎。请分析以下按 [索引] 编号的小说段落，严格输出 JSON 对象（不要包含 Markdown 代码块）：
{
  "adIndices": [纯广告/求票/站外引流/防盗乱码段落的整数索引],
  "replacements": [{"old": "原错误或噪声片段", "new": "修正后片段", "reason": "typo|noise"}]
}
开启项：去除广告=${cfg.removeAds}，清理噪声/乱码=${cfg.cleanNoise}，修正明显错别字=${cfg.fixTypos}。
严禁改写正常剧情或删减正文对话。`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(provider.headers || {}),
    };
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: indexedText.slice(0, 24000) },
        ],
        temperature: 0.1,
      }),
    });
    if (!res.ok) throw new Error(`AI 净化请求失败: HTTP ${res.status}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content || '{}';
    const cleanedJson = raw.replace(/^```json\s*|\s*```$/g, '').trim();
    const parsed = JSON.parse(cleanedJson) as {
      adIndices?: number[];
      replacements?: Array<{ old: string; new: string; reason?: string }>;
    };

    const adSet = new Set((parsed.adIndices || []).filter((n) => Number.isInteger(n)));
    const replacements = (parsed.replacements || []).filter((r) => r.old && r.old !== r.new);

    const cleanedParagraphs: string[] = [];
    paragraphs.forEach((p, idx) => {
      if (adSet.has(idx)) return;
      let line = p;
      for (const r of replacements) {
        line = line.split(r.old).join(r.new);
      }
      if (line.trim()) cleanedParagraphs.push(line);
    });

    const now = Date.now();
    const suggestedRules: ReplaceRule[] = replacements.map((r, i) => ({
      id: now + i,
      name: `AI净化(${r.reason || 'fix'}): ${r.old.slice(0, 14)}`,
      group: 'AI章节净化',
      pattern: r.old,
      replacement: r.new,
      scope: bookName,
      scopeTitle: false,
      scopeContent: true,
      isEnabled: true,
      isRegex: false,
      timeoutMillisecond: 3000,
      order: 0,
    }));

    if (cfg.autoApplyRules && suggestedRules.length > 0) {
      this.store.saveReplaceRules(suggestedRules);
    }

    return {
      cleanedParagraphs,
      removedAdIndices: Array.from(adSet),
      suggestedRules,
      summary: `移除 ${adSet.size} 段广告/噪声，生成 ${suggestedRules.length} 条精确修正规则`,
    };
  }

  /**
   * 阅读C 特色：AI 多角色听书分镜归因（输出旁白/对白/内心独白 + 说话人与性别）
   */
  async analyzeChapterStoryboard(paragraphs: string[]): Promise<StoryboardSegment[]> {
    // Fast heuristic fallback if no AI key is configured
    const settings = this.store.getSettings();
    const provider = this.store
      .getAiProviders()
      .find((p) => p.id === settings.aiActiveProviderId);

    if (!provider || (!provider.apiKey && !provider.baseUrl.includes('127.0.0.1'))) {
      return this.heuristicStoryboard(paragraphs);
    }

    try {
      const { model } = this.resolveProvider();
      const endpoint = `${provider.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const indexed = paragraphs.slice(0, 120).map((p, i) => `[${i}] ${p}`).join('\n');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          temperature: 0.1,
          messages: [
            {
              role: 'system',
              content:
                '你是小说有声剧分镜师。请将每段按索引归类为 NARRATION/DIALOGUE/THOUGHT，识别说话人名 speakerName 与性别 speakerGender(male/female/neutral)。严格输出 JSON: {"segments":[{"paragraphIndex":0,"kind":"NARRATION","speakerName":"旁白","speakerGender":"neutral","emotion":"calm"}]}',
            },
            { role: 'user', content: indexed },
          ],
        }),
      });
      if (!res.ok) return this.heuristicStoryboard(paragraphs);
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = (data.choices?.[0]?.message?.content || '{}').replace(/^```json\s*|\s*```$/g, '');
      const parsed = JSON.parse(raw) as {
        segments?: Array<{
          paragraphIndex: number;
          kind: 'NARRATION' | 'DIALOGUE' | 'THOUGHT';
          speakerName: string;
          speakerGender: 'female' | 'male' | 'neutral';
          emotion?: string;
        }>;
      };
      if (!parsed.segments?.length) return this.heuristicStoryboard(paragraphs);

      const map = new Map(parsed.segments.map((s) => [s.paragraphIndex, s]));
      return paragraphs.map((text, idx) => {
        const hit = map.get(idx);
        return {
          paragraphIndex: idx,
          kind: hit?.kind || 'NARRATION',
          text,
          speakerName: hit?.speakerName || '旁白',
          speakerGender: hit?.speakerGender || 'neutral',
          emotion: hit?.emotion,
        };
      });
    } catch {
      return this.heuristicStoryboard(paragraphs);
    }
  }

  private heuristicStoryboard(paragraphs: string[]): StoryboardSegment[] {
    return paragraphs.map((text, idx) => {
      const hasQuote = /[“"「『]/.test(text);
      const isFemale = /(她|姑娘|小姐|师姐|公主|夫人|少女|娘子|女)/.test(text);
      const isMale = /(他|公子|少爷|师兄|大叔|老者|少年|男子|将军)/.test(text);
      return {
        paragraphIndex: idx,
        kind: hasQuote ? 'DIALOGUE' : 'NARRATION',
        text,
        speakerName: hasQuote ? (isFemale ? '女性角色' : isMale ? '男性角色' : '角色对白') : '旁白',
        speakerGender: hasQuote ? (isFemale ? 'female' : isMale ? 'male' : 'neutral') : 'neutral',
      };
    });
  }

  /** 根据 5 分区素材卡片生成生图提示词 */
  composeCreationPrompt(cards: CreationCard[]): string {
    const enabled = cards.filter((c) => c.enabled && c.content.trim());
    const byZone = (z: CreationCard['zone']) =>
      enabled
        .filter((c) => c.zone === z)
        .map((c) => `${c.title ? `${c.title}: ` : ''}${c.content.trim()}`)
        .join('；');

    const sections = [
      byZone('selectedText') ? `【原著选段】${byZone('selectedText')}` : '',
      byZone('character') ? `【人设外貌】${byZone('character')}` : '',
      byZone('scene') ? `【场景氛围】${byZone('scene')}` : '',
      byZone('background') ? `【世界观背景】${byZone('background')}` : '',
      byZone('notes') ? `【画风与备注】${byZone('notes')}` : '',
    ].filter(Boolean);

    return sections.join('\n');
  }

  /**
   * AI 创作生图（支持硅基流动 / OpenAI Images 兼容接口 / 本地 Local Dream 8081）
   */
  async generateImage(params: {
    prompt: string;
    providerId?: string;
    size?: string;
    bookUrl?: string;
    chapterIndex?: number;
    paragraphIndex?: number;
  }): Promise<CreationResult> {
    const settings = this.store.getSettings();
    const providers = this.store.getAiCreationProviders();
    const provider: AiCreationProviderConfig | undefined =
      providers.find((p) => p.id === (params.providerId || settings.aiCreationActiveProviderId)) ||
      providers[0];
    if (!provider) throw new Error('未找到 AI 生图供应商配置');

    let imageUrl = '';
    const size = params.size || provider.size || '1024x1024';

    if (provider.kind === 'local_dream') {
      const [w, h] = size.split('x').map((n) => parseInt(n, 10) || 768);
      const genUrl = provider.localDreamGenerateUrl
        ? `${provider.localDreamGenerateUrl.replace(/\/+$/, '')}/generate`
        : provider.baseUrl;
      const res = await fetch(genUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: params.prompt,
          width: w,
          height: h,
          steps: 24,
        }),
      });
      if (!res.ok) throw new Error(`Local Dream 生成失败: HTTP ${res.status}`);
      const text = await res.text();
      // Local Dream can return SSE or JSON with base64 image
      const b64Match = text.match(/"image"\s*:\s*"([^"]+)"/) || text.match(/"b64_json"\s*:\s*"([^"]+)"/);
      if (!b64Match) throw new Error('Local Dream 未返回有效图像数据');
      const rawB64 = b64Match[1].replace(/^data:image\/\w+;base64,/, '');
      const saved = this.store.saveMediaFile(Buffer.from(rawB64, 'base64'), 'png');
      imageUrl = `file:///${saved.replace(/\\/g, '/')}`;
    } else {
      if (!provider.apiKey) throw new Error(`请先为 ${provider.name} 填写 API Key`);
      const res = await fetch(provider.baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          prompt: params.prompt,
          size,
          n: 1,
        }),
      });
      if (!res.ok) {
        const err = await res.text().catch(() => '');
        throw new Error(`AI 生图失败 (${res.status}): ${err.slice(0, 220)}`);
      }
      const data = (await res.json()) as {
        data?: Array<{ url?: string; b64_json?: string }>;
        images?: Array<{ url?: string }>;
      };
      const first = data.data?.[0];
      if (first?.b64_json) {
        const saved = this.store.saveMediaFile(Buffer.from(first.b64_json, 'base64'), 'png');
        imageUrl = `file:///${saved.replace(/\\/g, '/')}`;
      } else if (first?.url || data.images?.[0]?.url) {
        const remote = (first?.url || data.images?.[0]?.url)!;
        const imgRes = await fetch(remote);
        if (imgRes.ok) {
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const saved = this.store.saveMediaFile(buf, 'png');
          imageUrl = `file:///${saved.replace(/\\/g, '/')}`;
        } else {
          imageUrl = remote;
        }
      } else {
        throw new Error('接口未返回图片 URL 或 Base64');
      }
    }

    const result: CreationResult = {
      id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      prompt: params.prompt,
      providerId: provider.id,
      model: provider.model,
      imageUrl,
      mediaKind: 'image',
      bookUrl: params.bookUrl,
      chapterIndex: params.chapterIndex,
      paragraphIndex: params.paragraphIndex,
      createdAt: Date.now(),
    };
    this.store.saveCreationResult(result);
    return result;
  }

  /**
   * 智谱 CogVideoX 视频生成（提交任务 + 异步轮询 + mp4 结果入库，对齐阅读C 2026-08-31）
   */
  async generateVideo(params: {
    prompt: string;
    apiKey?: string;
    model?: string;
    imageUrl?: string;
  }): Promise<CreationResult> {
    const zhipuProv = this.store
      .getAiCreationProviders()
      .find((p) => p.kind === 'zhipu' || p.id.includes('zhipu'));
    const apiKey = params.apiKey || zhipuProv?.apiKey;
    if (!apiKey) throw new Error('请先在 AI 创作设置中为智谱供应商填写 API Key');
    const model = params.model || 'cogvideox-flash';

    const submitRes = await fetch('https://open.bigmodel.cn/api/paas/v4/videos/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        prompt: params.prompt,
        ...(params.imageUrl ? { image_url: params.imageUrl } : {}),
      }),
    });
    if (!submitRes.ok) {
      const txt = await submitRes.text().catch(() => '');
      throw new Error(`提交视频生成失败 (${submitRes.status}): ${txt.slice(0, 200)}`);
    }
    const submitData = (await submitRes.json()) as { id?: string };
    if (!submitData.id) throw new Error('智谱未返回视频任务 ID');

    // Poll async result up to 180s
    let videoUrl = '';
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      const poll = await fetch(
        `https://open.bigmodel.cn/api/paas/v4/async-result/${encodeURIComponent(submitData.id)}`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
      );
      if (!poll.ok) continue;
      const pData = (await poll.json()) as {
        task_status?: string;
        video_result?: Array<{ url?: string }>;
      };
      if (pData.task_status === 'SUCCESS' && pData.video_result?.[0]?.url) {
        videoUrl = pData.video_result[0].url;
        break;
      }
      if (pData.task_status === 'FAIL') {
        throw new Error('视频生成任务失败');
      }
    }
    if (!videoUrl) throw new Error('视频生成等待超时');

    const result: CreationResult = {
      id: `crv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      prompt: params.prompt,
      providerId: zhipuProv?.id || 'zhipu-video',
      model,
      imageUrl: videoUrl,
      mediaKind: 'video',
      createdAt: Date.now(),
    };
    this.store.saveCreationResult(result);
    return result;
  }
}
