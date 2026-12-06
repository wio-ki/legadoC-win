/**
 * 1:1 对齐阅读C App 端 AppPattern.notReadAloudRegex 与 TTS 文本清洗规则
 */

/**
 * 不可发音段落正则：仅包含空白、控制符、标点、分隔符、符号（不含任何汉字/字母/数字）
 * 对应 Android: Regex("^(\\s|\\p{C}|\\p{P}|\\p{Z}|\\p{S})+$")
 */
export const NOT_READ_ALOUD_RE = /^[\s\p{C}\p{P}\p{Z}\p{S}]+$/u;

/** XML 1.0 / SSML 非法控制字符与零宽字符 */
const ILLEGAL_TTS_CHARS_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFEFF\u200B-\u200F\u2028\u2029\uFFFE\uFFFF]/g;

/** 清洗送入 TTS 引擎的文本，移除非法 XML 控制字符与多余空白 */
export function sanitizeTtsText(raw: string): string {
  return String(raw || '')
    .replace(ILLEGAL_TTS_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 判断段落是否包含可朗读内容（过滤 ........ / …… / —— / *** / 纯符号空白段） */
export function isSpeakableText(raw: string): boolean {
  const cleaned = sanitizeTtsText(raw);
  if (!cleaned) return false;
  return !NOT_READ_ALOUD_RE.test(cleaned);
}

/**
 * 将超长段落按自然句界切分为 <= maxLen 字符的分片，避免在线 TTS 超时或截断
 */
export function splitLongTtsText(text: string, maxLen = 450): string[] {
  const cleaned = sanitizeTtsText(text);
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks: string[] = [];
  let remaining = cleaned;

  while (remaining.length > maxLen) {
    const window = remaining.slice(0, maxLen);
    // Prefer sentence-ending punctuation
    let cut = -1;
    for (const re of [/[。！？!?\n]/g, /[；;：:]/g, /[，,、\s]/g]) {
      let m: RegExpExecArray | null;
      while ((m = re.exec(window)) !== null) {
        if (m.index >= Math.floor(maxLen * 0.35)) {
          cut = m.index + 1;
        }
      }
      if (cut > 0) break;
    }
    if (cut <= 0) cut = maxLen;
    const piece = remaining.slice(0, cut).trim();
    if (piece && isSpeakableText(piece)) chunks.push(piece);
    remaining = remaining.slice(cut).trim();
  }

  if (remaining && isSpeakableText(remaining)) {
    chunks.push(remaining);
  }
  return chunks.length > 0 ? chunks : [cleaned];
}

/** 清理 Electron IPC 异常前缀，给用户展示干净的错误文案 */
export function cleanIpcErrorMessage(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw || '未知错误');
  return msg
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
}
