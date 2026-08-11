// Serial-with-delay rate test: 12 repo-desc-style texts, 1 at a time, 500ms apart
// 用法: 在项目根目录运行 `node tests/rate-test.mjs`（.env 提供 AI_BASE_URL / AI_API_KEY / AI_MODEL_ID）
import 'dotenv/config';

const BASE = process.env.AI_BASE_URL.replace(/\/+$/, '');
const KEY = process.env.AI_API_KEY;

const SYSTEM_PROMPT =
  '你是一名专业的程序员文档翻译。把用户提供的内容翻译成自然、准确的中文。' +
  '只输出译文，不要任何解释、前言或额外内容。' +
  '保留代码、Markdown 标记、URL、专有名词（库名、框架名、人名、变量名）原样不动。';

const TEXTS = Array.from({ length: 12 }, (_, i) =>
  `Repository #${i + 1}: A lightweight tool that ${['automates build pipelines', 'manages environment configs', 'tracks package versions', 'parses log files', 'bundles frontend assets', 'runs scheduled jobs', 'caches API responses', 'generates API clients', 'validates JSON schemas', 'migrates database schemas', 'watches file changes', 'synchronizes git remotes'][i]} with a simple CLI.`
);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let ok = 0, timeout = 0, rate = 0, over = 0, other = 0;
const t0 = Date.now();

for (let i = 0; i < TEXTS.length; i++) {
  const body = {
    model: process.env.AI_MODEL_ID,
    messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: TEXTS[i] }],
    temperature: 0.3,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.status === 429) { rate++; console.log(`#${i + 1}: 429 rate-limited`); }
    else if (res.status === 529) { over++; console.log(`#${i + 1}: 529 overloaded`); }
    else if (!res.ok) { other++; console.log(`#${i + 1}: HTTP ${res.status}`); }
    else { const c = (await res.json())?.choices?.[0]?.message?.content || ''; if (c.includes('翻译') || /[\u4e00-\u9fff]/.test(c)) { ok++; console.log(`#${i + 1}: ok`); } else { other++; console.log(`#${i + 1}: no-zh`); } }
  } catch (err) {
    if (err.name === 'AbortError') { timeout++; console.log(`#${i + 1}: TIMEOUT`); }
    else { other++; console.log(`#${i + 1}: ERR ${err.message}`); }
  } finally {
    clearTimeout(timer);
  }
  await sleep(500);
}

console.log(`\nRESULT over ${((Date.now() - t0) / 1000).toFixed(1)}s: ok=${ok} 429=${rate} 529=${over} timeout=${timeout} other=${other}`);
