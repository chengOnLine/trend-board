// Reliability check — EXACT app request shape from lib/llm.js
// body = { model, messages:[system,user], temperature:0.3 } — no max_tokens, no chat_template_kwargs
// 用法: 在项目根目录运行 `node tests/reliability-check.mjs`（.env 提供 AI_BASE_URL / AI_API_KEY）
import 'dotenv/config';

const BASE = process.env.AI_BASE_URL.replace(/\/+$/, '');
const KEY = process.env.AI_API_KEY;

const SYSTEM_PROMPT =
  '你是一名专业的程序员文档翻译。把用户提供的内容翻译成自然、准确的中文。' +
  '只输出译文，不要任何解释、前言或额外内容。' +
  '保留代码、Markdown 标记、URL、专有名词（库名、框架名、人名、变量名）原样不动。';

const TEXTS = [
  'React Native combines the best parts of native development with React, a best-in-class JavaScript library for building user interfaces.',
  '# FastAPI\n\nFastAPI is a modern, fast (high-performance), web framework for building APIs with Python 3.6+ based on standard Python type hints.',
  'Run `npm install` to install dependencies. Use the `fetch()` API to load data. See the LICENSE file for terms of use.',
  '## Installation\n\n```bash\npip install requests\n```\n\nThen import it in your code. Contributions are welcome! Please read CONTRIBUTING.md first.',
  'This repository contains a lightweight dashboard that aggregates trending repositories and developer activity from GitHub. It updates hourly and supports custom ignore rules.',
];

const MODELS = ['glm-4.7-flash', 'deepseek-v4-flash'];

const zh = (s) => (String(s).match(/[\u4e00-\u9fff]/g) || []).length;

async function one(model, text, t) {
  const body = {
    model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: text },
    ],
    temperature: 0.3,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50000);
  try {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.status === 404) return '404';
    if (!res.ok) return `HTTP ${res.status}`;
    const data = await res.json();
    const content = (data?.choices?.[0]?.message?.content || '').trim();
    if (!content) return 'empty';
    if (content === text.trim()) return 'echo';
    const n = zh(content);
    if (n === 0) return 'no-zh: ' + content.slice(0, 60).replace(/\n/g, ' ');
    return `ok(${n}zh): ` + content.slice(0, 50).replace(/\n/g, ' ');
  } catch (err) {
    return err.name === 'AbortError' ? 'TIMEOUT' : 'ERR: ' + err.message;
  } finally {
    clearTimeout(timer);
  }
}

for (const m of MODELS) {
  console.log(`\n=== ${m} ===`);
  for (let i = 0; i < TEXTS.length; i++) {
    const r = await one(m, TEXTS[i], i);
    console.log(`text${i + 1}: ${r}`);
  }
}
console.log('\nDONE');
