// lib/llm.js — OpenAI 兼容大模型客户端，用于翻译
export class AiError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
  }
}

const AI_BASE_URL = (process.env.AI_BASE_URL || '').replace(/\/+$/, '');
const AI_API_KEY = process.env.AI_API_KEY || '';
const AI_MODEL_ID = process.env.AI_MODEL_ID || '';

const SYSTEM_PROMPT =
  '你是一名专业的程序员文档翻译。把用户提供的内容翻译成自然、准确的中文。' +
  '只输出译文，不要任何解释、前言或额外内容。' +
  '保留代码、Markdown 标记、URL、专有名词（库名、框架名、人名、变量名）原样不动。';

export function aiConfigured() {
  return Boolean(AI_BASE_URL && AI_API_KEY && AI_MODEL_ID);
}

export function looksChinese(text) {
  if (!text) return false;
  const s = String(text);
  const zh = (s.match(/[一-鿿]/g) || []).length;
  return zh / s.length > 0.3;
}

export function chunkText(text, maxLen = 6000) {
  const lines = String(text || '').split('\n');
  const chunks = [];
  let cur = '';
  for (const line of lines) {
    if (cur && cur.length + line.length + 1 > maxLen) {
      chunks.push(cur);
      cur = line;
    } else {
      cur = cur ? cur + '\n' + line : line;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

async function callCompletions(url, body, controller) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${AI_API_KEY}`,
    },
    body: JSON.stringify(body),
    signal: controller.signal,
  });
}

// 429/529 是瞬时错误：退避后重试
const RETRYABLE_STATUS = new Set([429, 529]);
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function translateText(text) {
  if (!aiConfigured()) {
    throw new AiError('AI_NOT_CONFIGURED', 'AI 未配置：请在 .env 中填写 AI_BASE_URL / AI_API_KEY / AI_MODEL_ID');
  }
  const textStr = String(text || '').trim();
  if (!textStr) throw new AiError('EMPTY_TEXT', '翻译文本为空');

  const body = {
    model: AI_MODEL_ID,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: textStr },
    ],
    temperature: 0.3,
  };

  // baseURL 可能带或不带 /v1：先按原样，404 时补 /v1 重试
  const candidates = [
    `${AI_BASE_URL}/chat/completions`,
    `${AI_BASE_URL}/v1/chat/completions`,
  ];

  // 单次请求：60s 超时
  async function attempt(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await callCompletions(url, body, controller);
      clearTimeout(timer);
      return res;
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') throw new AiError('TIMEOUT', 'AI 请求超时');
      throw new AiError('NETWORK', `AI 请求失败: ${err.message}`);
    }
  }

  for (const url of candidates) {
    let lastRetryErr = null;
    for (let attemptNo = 0; attemptNo <= MAX_RETRIES; attemptNo++) {
      const res = await attempt(url);

      if (res.status === 404) break; // 路径不对，试下一个 candidate

      if (!res.ok) {
        const detail = (await res.text()).slice(0, 300);
        let code = 'HTTP_ERROR';
        if (res.status === 401 || res.status === 403) code = 'AUTH';
        else if (res.status === 429) code = 'RATE_LIMIT';
        const err = new AiError(code, `AI 请求失败 (${res.status}): ${detail}`, res.status);
        if (RETRYABLE_STATUS.has(res.status) && attemptNo < MAX_RETRIES) {
          lastRetryErr = err;
          await sleep(RETRY_BASE_MS * (attemptNo + 1)); // 1s, 2s, 3s
          continue;
        }
        throw err;
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw new AiError('INVALID_RESPONSE', 'AI 返回格式异常：缺少 choices[0].message.content');
      return content.trim();
    }
    if (lastRetryErr) throw lastRetryErr;
  }
  throw new AiError('HTTP_404', `AI 端点不存在：${candidates.join(' / ')}`);
}
