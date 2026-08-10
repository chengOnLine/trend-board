# TrendBoard AI 翻译功能实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 接入 OpenAI 兼容大模型，提供仓库描述 + README 摘要的自动中文翻译，以及详情 README 的手动翻译。

**Architecture:** 新增独立模块 `lib/llm.js`（OpenAI 兼容 chat/completions 客户端 + 分块 + 中文检测），服务端复用现有 `cache` Map 做翻译缓存（键 `translate:<sha1前16>`，TTL 24h）。榜单接口自动翻译描述→`descZh`，README 摘要接口自动翻译→`summaryZh`；新增 `POST /api/translate` 供详情 README 手动翻译。前端卡片显示译文 + 「中」徽标，详情面板加「翻译 README」按钮切换原文/译文。

**Tech Stack:** Node.js ESM + `dotenv` + 现有 Express / `cache` Map / 浏览器 `marked`

## Global Constraints

- Node ESM（`type: module`）：所有新增文件用 ESM `import/export`
- 依赖仅新增 `dotenv`；不引入测试框架，用 Node 内置脚本 + curl + 服务端日志验证
- 目标语言固定中文（在 `lib/llm.js` 的 system prompt 中指定）
- OpenAI 兼容 `chat/completions`；baseURL 可能带或不带 `/v1`，客户端 404 时自动补 `/v1` 重试
- 翻译缓存复用现有 `cache` Map，键 `translate:<sha1(text)前16位>`，TTL 24h（`TTL.translate`）
- 自动翻译并发上限 **5**（`mapLimit`）
- 任一翻译失败降级保留原文，绝不影响榜单/详情加载
- `.env` 不提交（已在 `.gitignore`）；`.env.example` 提交（`.gitignore` 已有 `!.env.example`）
- `dotenv` 不覆盖已存在的环境变量
- 修改 `server.js` 后需重启服务器才生效：杀 3000 端口进程 → `npm start`（后台）
- 验证命令在 Bash 用 `curl`；Windows PowerShell 必须用 `curl.exe`（PS 的 `curl` 是 Invoke-WebRequest 别名）
- 已知环境限制：`github.com/trending` 页面在该网络不可达，`api.github.com` 可达。Task 5 的 live 验证受此影响，见该任务说明

---

## Task 1: dotenv 加载 + .env/.env.example + 启动横幅

**Files:**
- Modify: `package.json`（新增 `dotenv` 依赖）
- Modify: `server.js`（顶部 `import 'dotenv/config'`；启动横幅加 AI 状态）
- Create: `.env`
- Create: `.env.example`

**Interfaces:**
- Consumes: 无
- Produces: `process.env` 可读到 `.env` 中的 `GITHUB_TOKEN` / `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL_ID`

- [ ] **Step 1: 安装 dotenv**

```bash
npm install dotenv
```

- [ ] **Step 2: server.js 顶部加载 dotenv**

在 `server.js` 第 1 行（`import express from 'express';`）**之前**插入：

```js
import 'dotenv/config';
```

- [ ] **Step 3: 创建 `.env`**（已被 .gitignore 排除，不提交）

```bash
cat > .env <<'EOF'
GITHUB_TOKEN=
AI_BASE_URL=
AI_API_KEY=
AI_MODEL_ID=
EOF
```

- [ ] **Step 4: 创建 `.env.example`**（提交 git，只含空模板与注释）

```bash
cat > .env.example <<'EOF'
# 复制为 .env 并填写（.env 已被 gitignore，不会提交）
# GitHub API Token（可选，提高接口限流 60 -> 5000/hr）
GITHUB_TOKEN=

# AI 大模型配置（OpenAI 兼容接口）
# 例如 DeepSeek: https://api.deepseek.com
AI_BASE_URL=
# 你的 API Key
AI_API_KEY=
# 模型 ID，例如 deepseek-chat / gpt-4o-mini / moonshot-v1-8k
AI_MODEL_ID=
EOF
```

- [ ] **Step 5: 启动横幅加 AI 状态**

把 `server.js` 末尾 `app.listen(PORT, () => {...})` 中的 console.log 块替换为：

```js
app.listen(PORT, () => {
  console.log(`\n  TrendBoard running at http://localhost:${PORT}\n`);
  console.log(`  GitHub Trending: /api/trending/repos, /api/trending/developers`);
  console.log(`  全网热点: /api/hot, /api/hot/:platform\n`);
  if (!GITHUB_TOKEN) {
    console.log('  Tip: Set GITHUB_TOKEN env var for higher API rate limits (60 -> 5000/hr)\n');
  }
  if (process.env.AI_BASE_URL && process.env.AI_API_KEY && process.env.AI_MODEL_ID) {
    console.log('  AI 翻译: 已启用\n');
  } else {
    console.log('  Tip: 在 .env 填写 AI_BASE_URL / AI_API_KEY / AI_MODEL_ID 以启用翻译\n');
  }
});
```

（此处直接读 `process.env`，Task 3 引入 `aiConfigured()` 后可保持不变或改用它，二选一即可。）

- [ ] **Step 6: 验证**

```bash
# Bash：
pkill -f "node server.js" 2>/dev/null; sleep 1
npm start
# PowerShell 也可：先 Get-NetTCPConnection -LocalPort 3000 拿 PID 后 Stop-Process，再 Start-Process node server.js
```
预期：启动横幅出现「Tip: 在 .env 填写 AI_BASE_URL / AI_API_KEY / AI_MODEL_ID 以启用翻译」，`curl -s http://localhost:3000/ | head -c 200` 仍返回 HTML（无回归）。

- [ ] **Step 7: 提交**

```bash
git add package.json package-lock.json server.js .env.example
git commit -m "feat: load env via dotenv, add .env.example and AI config banner"
```
（`.env` 已被 ignore，不会出现在 `git status`；`git add .env.example` 因 `!.env.example` 生效而能被加入。）

---

## Task 2: lib/llm.js —— OpenAI 兼容翻译客户端（TDD）

**Files:**
- Create: `lib/llm.js`
- Create: `tests/llm-check.mjs`
- Create: `tests/mock-llm-server.mjs`

**Interfaces:**
- Consumes: `process.env.AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL_ID`
- Produces:
  - `aiConfigured()` → `boolean`
  - `looksChinese(text)` → `boolean`（含中文比例 > 30% 视为已中文）
  - `chunkText(text, maxLen=6000)` → `string[]`
  - `translateText(text)` → `Promise<string>`；失败抛 `AiError`（`.code` 取值：`AI_NOT_CONFIGURED` / `EMPTY_TEXT` / `AUTH` / `RATE_LIMIT` / `HTTP_ERROR` / `HTTP_404` / `TIMEOUT` / `NETWORK` / `INVALID_RESPONSE`）

- [ ] **Step 1: 先写失败测试**（`tests/mock-llm-server.mjs` + `tests/llm-check.mjs`）

`tests/mock-llm-server.mjs` —— 假的 OpenAI 兼容服务，用于无真实 Key 验证：

```js
// 假的 OpenAI 兼容服务，用于本地验证。真实路径 200，其它路径 404（触发客户端的 /v1 回退逻辑）。
import http from 'http';

const PORT = Number(process.env.MOCK_PORT || 18080);
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      if ((req.headers['authorization'] || '') !== 'Bearer test-key') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
      }
      let userText = '';
      try {
        userText = JSON.parse(body || '{}').messages?.find(m => m.role === 'user')?.content || '';
      } catch { /* ignore */ }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        id: 'mock-1',
        choices: [{ index: 0, message: { role: 'assistant', content: `【译文】${userText}` } }],
      }));
    }
    // 其它路径全部 404 → 触发客户端的 /v1 回退逻辑
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
});
server.listen(PORT, () => console.log(`[mock-llm] listening on :${PORT}`));
```

`tests/llm-check.mjs`：

```js
// lib/llm.js 验证脚本。用法：
//   node tests/llm-check.mjs                             # 未配置路径
//   AI_BASE_URL=http://127.0.0.1:18080 AI_API_KEY=test-key  AI_MODEL_ID=test-model node tests/llm-check.mjs  # 成功路径（/v1 回退）
//   AI_BASE_URL=http://127.0.0.1:18080 AI_API_KEY=wrong-key AI_MODEL_ID=test-model node tests/llm-check.mjs  # 鉴权失败路径
import { aiConfigured, looksChinese, chunkText, translateText } from '../lib/llm.js';

function assert(cond, msg) {
  if (!cond) { console.error('FAIL: ' + msg); process.exit(1); }
  console.log('PASS: ' + msg);
}

if (!aiConfigured()) {
  assert(looksChinese('这是一个中文测试') === true, 'looksChinese 识别中文');
  assert(looksChinese('Hello world') === false, 'looksChinese 排除英文');
  try {
    await translateText('x');
    assert(false, '未配置时应抛出 AI_NOT_CONFIGURED');
  } catch (e) {
    assert(e.code === 'AI_NOT_CONFIGURED', '未配置时抛出 AI_NOT_CONFIGURED');
  }
} else {
  const t = await translateText('Hello world');
  assert(t === '【译文】Hello world', `translateText 返回译文: ${t}`);
  if (process.env.AI_API_KEY === 'wrong-key') {
    try {
      await translateText('Hello');
      assert(false, '错误 key 应抛出 AUTH');
    } catch (e) {
      assert(e.code === 'AUTH', '错误 key 抛出 AUTH');
    }
  }
}

const big = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
const chunks = chunkText(big, 50);
assert(chunks.length > 1, `chunkText 分块 (${chunks.length} 块)`);
assert(chunks.every(c => c.length <= 50), 'chunkText 每块不超过 maxLen');
assert(chunks.join('\n') === big, 'chunkText 拼接还原原文');

console.log('\nALL PASS');
```

- [ ] **Step 2: 运行测试确认失败**

```bash
node tests/llm-check.mjs
```
预期：FAIL —— `lib/llm.js` 不存在 / `ERR_MODULE_NOT_FOUND`。

- [ ] **Step 3: 实现 `lib/llm.js`**

```js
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

  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await callCompletions(url, body, controller);
      clearTimeout(timer);

      if (res.status === 404) continue; // 路径不对，试下一个 candidate

      if (!res.ok) {
        const detail = (await res.text()).slice(0, 300);
        let code = 'HTTP_ERROR';
        if (res.status === 401 || res.status === 403) code = 'AUTH';
        else if (res.status === 429) code = 'RATE_LIMIT';
        throw new AiError(code, `AI 请求失败 (${res.status}): ${detail}`, res.status);
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw new AiError('INVALID_RESPONSE', 'AI 返回格式异常：缺少 choices[0].message.content');
      return content.trim();
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof AiError) throw err;
      if (err.name === 'AbortError') throw new AiError('TIMEOUT', 'AI 请求超时');
      throw new AiError('NETWORK', `AI 请求失败: ${err.message}`);
    }
  }
  throw new AiError('HTTP_404', `AI 端点不存在：${candidates.join(' / ')}`);
}
```

- [ ] **Step 4: 运行测试确认通过**

```bash
# 终端 1：启动 mock 服务
node tests/mock-llm-server.mjs

# 终端 2：三条路径各跑一次
node tests/llm-check.mjs
AI_BASE_URL=http://127.0.0.1:18080 AI_API_KEY=test-key AI_MODEL_ID=test-model node tests/llm-check.mjs
AI_BASE_URL=http://127.0.0.1:18080 AI_API_KEY=wrong-key AI_MODEL_ID=test-model node tests/llm-check.mjs
# PowerShell 写法：$env:AI_BASE_URL='http://127.0.0.1:18080'; $env:AI_API_KEY='test-key'; $env:AI_MODEL_ID='test-model'; node tests/llm-check.mjs
```
预期：三条均 `ALL PASS`。第二条走 `/v1` 回退（mock 对 `/chat/completions` 返回 404）；第三条验证 AUTH。

- [ ] **Step 5: 提交**

```bash
git add lib/llm.js tests/llm-check.mjs tests/mock-llm-server.mjs
git commit -m "feat: add OpenAI-compatible LLM translation client (lib/llm.js)"
```

---

## Task 3: 服务端翻译缓存 + 辅助函数

**Files:**
- Modify: `server.js`（导入 `crypto` + `lib/llm.js`；`TTL` 加 `translate`；`setCache` 后加 `hashText` / `getTranslation` / `setTranslation` / `safeTranslate` / `mapLimit`）

**Interfaces:**
- Consumes: `lib/llm.js` 的 `aiConfigured` / `looksChinese` / `translateText`；现有 `getCache` / `setCache`
- Produces:
  - `hashText(text)` → `string`
  - `getTranslation(text)` → `string|null`
  - `setTranslation(text, translated)` → `void`
  - `safeTranslate(text)` → `Promise<string|null>`（缓存命中返回译文；已是中文或失败返回 `null`）
  - `mapLimit(items, limit, fn)` → `Promise<void>`（并发跑 `fn(item, index)`，单个失败不中断）

- [ ] **Step 1: 改 imports**

在 `server.js` 顶部 imports 区（`import { promisify } from 'util';` 之后）加：

```js
import { createHash } from 'crypto';
import { aiConfigured, looksChinese, translateText } from './lib/llm.js';
```

- [ ] **Step 2: `TTL` 加 `translate`**

```js
const TTL = { trending: 600000, repo: 1800000, starHistory: 3600000, readmeSummary: 1800000, readmeFull: 3600000, translate: 86400000 };
```

- [ ] **Step 3: `setCache` 函数之后插入辅助函数**

```js
// --- 翻译缓存与辅助 ---
function hashText(text) {
  return createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16);
}

function getTranslation(text) {
  return getCache(`translate:${hashText(text)}`);
}

function setTranslation(text, translated) {
  setCache(`translate:${hashText(text)}`, translated, TTL.translate);
}

async function safeTranslate(text) {
  if (!text) return null;
  const cached = getTranslation(text);
  if (cached != null) return cached;
  if (looksChinese(text)) return null; // 已中文不调 AI
  try {
    const translated = await translateText(text);
    setTranslation(text, translated);
    return translated;
  } catch (err) {
    console.error(`[translate] ${err.code || 'ERROR'}: ${err.message}`);
    return null;
  }
}

async function mapLimit(items, limit, fn) {
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      try { await fn(items[i], i); } catch (err) { console.error('[mapLimit]', err.message); }
    }
  });
  await Promise.all(workers);
}
```

- [ ] **Step 4: 验证（服务器能启动 + 无回归）**

```bash
# 重启（杀 3000 端口进程后 npm start）
curl -s http://localhost:3000/api/languages | head -c 200
```
预期：`/api/languages` 正常返回 JSON（imports / helpers 无语法错误、旧接口无回归）。若 `lib/llm.js` 或 `crypto` 导入失败，启动会直接报错，此时修复后再验。

- [ ] **Step 5: 提交**

```bash
git add server.js
git commit -m "feat: add translation cache and helpers on server"
```

---

## Task 4: POST /api/translate 端点（手动 README 翻译）

**Files:**
- Modify: `server.js`（加 `express.json({ limit: '2mb' })`；新增 `/api/translate` 路由，放在 README 路由附近）

**Interfaces:**
- Consumes: `aiConfigured` / `chunkText` / `safeTranslate` / `getTranslation` / `setTranslation`
- Produces: `POST /api/translate`，body `{ text }` → `{ data: translated, cached?: boolean }`；未配置返回 `503 { code: 'AI_NOT_CONFIGURED' }`；空/超长返回 400

- [ ] **Step 1: 加 JSON body 中间件**

在 `server.js` 的 `app.use(express.static(path.join(__dirname, 'public')));` 之后加：

```js
app.use(express.json({ limit: '2mb' }));
```

- [ ] **Step 2: 加 `/api/translate` 路由**（放在 `app.get('/api/repo/:owner/:repo/readme', ...)` 之后）

```js
app.post('/api/translate', async (req, res) => {
  try {
    if (!aiConfigured()) {
      return res.status(503).json({ code: 'AI_NOT_CONFIGURED', error: 'AI 未配置：请在 .env 中填写 AI_BASE_URL / AI_API_KEY / AI_MODEL_ID' });
    }
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'text 不能为空' });
    if (text.length > 60000) return res.status(400).json({ error: 'text 过长（上限 60000 字符）' });

    const cached = getTranslation(text);
    if (cached != null) return res.json({ data: cached, cached: true });

    const chunks = chunkText(text);
    const translatedChunks = [];
    for (const chunk of chunks) {
      const t = await safeTranslate(chunk);
      translatedChunks.push(t != null ? t : chunk); // 单块失败留原文
    }
    const translated = translatedChunks.join('\n');
    setTranslation(text, translated);
    res.json({ data: translated });
  } catch (err) {
    console.error('[translate]', err.message);
    res.status(500).json({ error: err.message });
  }
});
```

- [ ] **Step 3: 验证**

先验证未配置路径（`.env` 的 AI 三个变量为空）：

```bash
curl -s -X POST http://localhost:3000/api/translate -H "Content-Type: application/json" -d '{"text":"hello"}'
# 预期：503 {"code":"AI_NOT_CONFIGURED","error":"AI 未配置：..."}
```

再验证已配置路径（临时把 `.env` 的 AI 变量指向 mock，**用完要改回真实值或清空**）：

```bash
# .env 临时填：
#   AI_BASE_URL=http://127.0.0.1:18080
#   AI_API_KEY=test-key
#   AI_MODEL_ID=test-model
# 重启服务器；mock 服务保持运行

# 1) 基本翻译
curl -s -X POST http://localhost:3000/api/translate -H "Content-Type: application/json" -d '{"text":"Hello world"}'
# 预期：{"data":"【译文】Hello world"}

# 2) 缓存命中：服务端日志无新的 AI 调用，返回带 cached:true
curl -s -X POST http://localhost:3000/api/translate -H "Content-Type: application/json" -d '{"text":"Hello world"}'
# 预期：{"data":"【译文】Hello world","cached":true}

# 3) 空 body
curl -s -X POST http://localhost:3000/api/translate -H "Content-Type: application/json" -d '{}'
# 预期：400 {"error":"text 不能为空"}

# 4) 长文本分块：生成约 13.5k 字符（1500 行）真实换行内容，译文应分 3 块左右且覆盖全部行
node -e 'process.stdout.write(JSON.stringify({text: Array.from({length:1500},(_,i)=>"line "+i).join(String.fromCharCode(10))}))' > /tmp/tr_payload.json
curl -s -X POST http://localhost:3000/api/translate -H "Content-Type: application/json" --data @/tmp/tr_payload.json | head -c 120
# 预期：data 含多个「【译文】line ...」（≥2 个不同译文块），而非 400
```

验证完**将 `.env` 的 AI 三行还原为空**（真实 Key 由用户最后填写）。

- [ ] **Step 4: 提交**

```bash
git add server.js
git commit -m "feat: add /api/translate endpoint for on-demand README translation"
```

---

## Task 5: 描述自动翻译（trending 接口）

**Files:**
- Modify: `server.js`（`/api/trending/repos` 路由）

**Interfaces:**
- Consumes: `aiConfigured` / `mapLimit` / `safeTranslate`
- Produces: trending 响应每个 repo 带 `descZh`；响应顶层带 `aiEnabled` 布尔

- [ ] **Step 1: 改 trending 路由**

把 `app.get('/api/trending/repos', ...)` 路由体替换为（关键变化在 `parseRepos` 之后 + 两个 `res.json` 加 `aiEnabled`）：

```js
app.get('/api/trending/repos', async (req, res) => {
  try {
    const { since = 'daily', language = '' } = req.query;
    const refresh = req.query.refresh === 'true';
    const cacheKey = `repos:${since}:${language}`;
    if (!refresh) {
      const cached = getCache(cacheKey);
      if (cached) return res.json({ data: cached, cached: true, lastUpdate: getCacheTs(cacheKey), aiEnabled: aiConfigured() });
    }

    const html = await fetchTrendingHTML(since, language, false);
    const repos = parseRepos(html);

    if (aiConfigured()) {
      await mapLimit(repos, 5, async r => {
        if (r.description) r.descZh = await safeTranslate(r.description);
      });
    }

    setCache(cacheKey, repos, TTL.trending);
    res.json({ data: repos, aiEnabled: aiConfigured(), lastUpdate: Date.now() });
  } catch (err) {
    console.error('[repos]', err.message, err.stack);
    res.status(500).json({ error: err.name === 'AbortError' ? 'Request to GitHub timed out, please retry' : err.message });
  }
});
```

- [ ] **Step 2: 验证**

```bash
curl -s http://localhost:3000/api/trending/repos | head -c 400
```
- 若返回数据数组：AI 已配置（mock/真实 Key）时，首项应带 `descZh`；未配置时无 `descZh` 且顶层 `aiEnabled:false`。数据不落地时正常。
- 若返回网络错误（`github.com/trending` 在该网络不可达，已知环境限制）：确认错误与改造前一致（`timeout` / 网络类），即本次改动无回归即可；`descZh` 流水线已由 Task 4 的 `/api/translate` + Task 2 的 mock 测试覆盖。
- 回归检查：`/api/trending/developers` 仍正常。

- [ ] **Step 3: 提交**

```bash
git add server.js
git commit -m "feat: auto-translate repo descriptions in trending endpoint"
```

---

## Task 6: README 摘要自动翻译 + aiEnabled

**Files:**
- Modify: `server.js`（`/api/repo/:owner/:repo/readme` 路由）

**Interfaces:**
- Consumes: `aiConfigured` / `safeTranslate`
- Produces: summary 模式 payload 带 `summaryZh`；两种模式 payload 均带 `aiEnabled`

- [ ] **Step 1: 改 readme 路由**

把 `app.get('/api/repo/:owner/:repo/readme', ...)` 路由体的 payload 构造块替换为：

```js
    const markdown = Buffer.from(response.content, 'base64').toString('utf8');
    const summary = summarizeReadme(markdown);
    const payload = mode === 'summary'
      ? {
          summary,
          summaryZh: aiConfigured() ? await safeTranslate(summary) : null,
          name: response.name || null,
          path: response.path || null,
          htmlUrl: response.html_url || `https://github.com/${owner}/${repo}#readme`,
        }
      : {
          markdown,
          name: response.name || null,
          path: response.path || null,
          htmlUrl: response.html_url || `https://github.com/${owner}/${repo}#readme`,
          defaultBranch: response.default_branch || null,
        };

    payload.aiEnabled = aiConfigured();
    setCache(cacheKey, payload, mode === 'summary' ? TTL.readmeSummary : TTL.readmeFull);
    res.json({ data: payload });
```

（`catch` 块不动。）

- [ ] **Step 2: 验证**（`api.github.com` 可达，可 live 验证）

```bash
# 未配置（.env 的 AI 变量为空，重启后）：
curl -s "http://localhost:3000/api/repo/facebook/react/readme?mode=summary" | head -c 400
# 预期：{"data":{"summary":"...","summaryZh":null,...,"aiEnabled":false}}

# 已配置（.env 指向 mock，重启后）：
curl -s "http://localhost:3000/api/repo/facebook/react/readme?mode=summary" | head -c 400
# 预期：summaryZh 存在且以「【译文】」开头（mock），aiEnabled:true

# full 模式：
curl -s "http://localhost:3000/api/repo/facebook/react/readme?mode=full" | head -c 200
# 预期：aiEnabled 正确；无回归
```
若需要反复改 AI 配置测试，重启服务器即可清空内存缓存。验证完**还原 .env**。

- [ ] **Step 3: 提交**

```bash
git add server.js
git commit -m "feat: auto-translate README summaries and expose aiEnabled"
```

---

## Task 7: 前端卡片 —— 译文 + 「中」徽标

**Files:**
- Modify: `public/app.js`（`loadData` 映射、`repoCard`、`preloadReadmeSummaries`）

**Interfaces:**
- Consumes: trending payload 的 `descZh`；readme summary payload 的 `summaryZh`
- Produces: 卡片优先显示 `descZh`/`summaryZh`，带「中」徽标；hover（title）显示原文

- [ ] **Step 1: `loadData` 映射补 `readmeSummaryZh` 默认值**

```js
      state.repos = (res.data || []).map(r => ({
        ...r,
        readmeSummary: r.readmeSummary || '',
        readmeSummaryZh: r.readmeSummaryZh || '',
        readmeLoading: false,
      }));
```

- [ ] **Step 2: `repoCard` 优先显示译文 + 徽标**

把 `repoCard` 中描述行和 README 摘要行替换为：

```js
  const descTranslated = Boolean(r.descZh);
  const descText = r.descZh || r.description;
```
然后描述行（`${r.description ? ... : ''}` 那行）替换为：

```js
          ${descText
            ? `<p class="text-sm text-gh-muted mb-2 line-clamp-2"${descTranslated ? ` title="${escapeHtml(r.description)}"` : ''}>${escapeHtml(descText)}${descTranslated ? ' <span class="text-gh-purple text-[10px] align-middle" title="已翻译为中文">中</span>' : ''}</p>`
            : ''}
```
README 摘要三态块替换为：

```js
          ${r.readmeSummaryZh
            ? `<p class="text-xs text-gh-muted/90 mb-3 line-clamp-2 border-l-2 border-gh-border pl-2" title="${escapeHtml(r.readmeSummary)}">${escapeHtml(r.readmeSummaryZh)} <span class="text-gh-purple text-[10px] align-middle" title="已翻译为中文">中</span></p>`
            : r.readmeSummary
              ? `<p class="text-xs text-gh-muted/90 mb-3 line-clamp-2 border-l-2 border-gh-border pl-2">${escapeHtml(r.readmeSummary)}</p>`
              : r.readmeLoading
                ? `<p class="text-xs text-gh-muted mb-3 animate-pulse">加载 README…</p>`
                : '<div class="mb-3"></div>'}
```

- [ ] **Step 3: `preloadReadmeSummaries` 接收 `summaryZh`**

```js
        .then(res => {
          if (res?.data?.summary) {
            r.readmeSummary = res.data.summary;
            r.readmeSummaryZh = res.data.summaryZh || '';
          } else if (res?.error && /rate limit/i.test(res.error)) {
            readmePreloadStop = true;
          }
        })
```

- [ ] **Step 4: 验证**

```bash
node --check public/app.js   # 语法检查，预期无输出
```
浏览器验证（若 chrome-devtools MCP 可用；不可用则手动打开 `http://localhost:3000`）：
```js
// 在页面 console 或 evaluate_script 中：
repoCard({ owner:'a', repo:'b', description:'English desc', descZh:'中文描述', readmeSummary:'Eng summary', readmeSummaryZh:'中文摘要', stars:1, forks:1, starsGained:0, language:'JavaScript' })
// 预期：返回的 HTML 同时包含「中文描述」和「中」徽标、「中文摘要」
```
（trending 数据受网络限制时，卡片 live 数据验证可延后到网络恢复；渲染逻辑以上述注入式验证为准。）

- [ ] **Step 5: 提交**

```bash
git add public/app.js
git commit -m "feat: show translated descriptions and summaries on repo cards"
```

---

## Task 8: 前端详情面板 —— 「翻译 README」按钮

**Files:**
- Modify: `public/app.js`（`api` 对象加 `translate`；模块态 `translatedReadme`/`currentReadme`/`readmeView`；`showDetail` README 头加按钮 + 记录 `currentReadme`；新增 `toggleReadmeTranslation`；`closeDetail` 重置）

**Interfaces:**
- Consumes: `POST /api/translate`；full readme payload 的 `aiEnabled` / `markdown` / `htmlUrl`
- Produces: README 区块「翻译 README」↔「显示原文」切换；前端 `translatedReadme` Map 缓存同一仓库译文

- [ ] **Step 1: `api` 对象加 `translate`**

```js
  async translate(text) {
    const r = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    return r.json();
  },
```

- [ ] **Step 2: 加模块级状态**（放在 `let starChart = null;` 附近）

```js
const translatedReadme = new Map(); // `${owner}/${repo}` -> 译文
let currentReadme = null;           // { owner, repo, markdown, branch }
let readmeView = 'original';        // 'original' | 'translated'
```

- [ ] **Step 3: `showDetail` README 头加按钮**

把 `showDetail` 中 `let readmeHtml = ''; if (readmeData?.markdown) {...}` 块替换为：

```js
    let readmeHtml = '';
    if (readmeData?.markdown) {
      const branch = d.defaultBranch || 'main';
      const rendered = renderReadmeMarkdown(readmeData.markdown, owner, repo, branch);
      currentReadme = { owner, repo, markdown: readmeData.markdown, branch };
      readmeView = 'original';
      const translateBtn = readmeData.aiEnabled
        ? `<button id="readme-translate-btn" onclick="toggleReadmeTranslation()" class="text-xs text-gh-blue hover:underline border border-gh-border rounded-md px-2 py-0.5 hover:bg-gh-hover transition-colors">翻译 README</button>`
        : '';
      readmeHtml = `
        <div class="mb-5">
          <div class="flex items-center justify-between mb-3">
            <h3 class="text-sm font-medium">README</h3>
            <div class="flex items-center gap-2">
              ${translateBtn}
              ${readmeData.htmlUrl ? `<a href="${escapeHtml(readmeData.htmlUrl)}" target="_blank" class="text-xs text-gh-blue hover:underline">View on GitHub</a>` : ''}
            </div>
          </div>
          <div id="readme-body" class="readme-body border border-gh-border rounded-lg p-4 bg-gh-bg/60 max-h-[480px] overflow-y-auto">${rendered}</div>
        </div>`;
    }
```

- [ ] **Step 4: 新增 `toggleReadmeTranslation` 函数**（放在 `renderReadmeMarkdown` 之后）

```js
async function toggleReadmeTranslation() {
  const btn = document.getElementById('readme-translate-btn');
  const body = document.getElementById('readme-body');
  if (!btn || !body || !currentReadme) return;
  const key = `${currentReadme.owner}/${currentReadme.repo}`;

  if (readmeView === 'translated') {
    readmeView = 'original';
    btn.textContent = '翻译 README';
    body.innerHTML = renderReadmeMarkdown(currentReadme.markdown, currentReadme.owner, currentReadme.repo, currentReadme.branch);
    return;
  }

  btn.disabled = true;
  btn.textContent = '翻译中…';
  try {
    let translated = translatedReadme.get(key);
    if (!translated) {
      const res = await api.translate(currentReadme.markdown);
      if (res?.error) throw new Error(res.error);
      translated = res.data || '';
      translatedReadme.set(key, translated);
    }
    readmeView = 'translated';
    btn.textContent = '显示原文';
    body.innerHTML = renderReadmeMarkdown(translated, currentReadme.owner, currentReadme.repo, currentReadme.branch);
  } catch (err) {
    const note = document.createElement('p');
    note.className = 'text-xs text-gh-orange mt-2';
    note.textContent = '翻译失败：' + (err.message || '未知错误');
    btn.after(note);
    btn.textContent = '翻译 README';
  } finally {
    btn.disabled = false;
  }
}
window.toggleReadmeTranslation = toggleReadmeTranslation;
```

- [ ] **Step 5: `closeDetail` 重置状态**

```js
function closeDetail() {
  document.getElementById('detail-panel').classList.add('hidden-panel');
  document.getElementById('overlay').classList.add('hidden');
  if (starChart) { starChart.dispose(); starChart = null; }
  currentReadme = null;
  readmeView = 'original';
}
```

- [ ] **Step 6: 验证**

```bash
node --check public/app.js   # 预期无输出
```
浏览器验证（chrome-devtools 可用时）：
```js
// 在 localhost:3000 页面 console 中，AI 已配置（mock 或真实 Key）+ 服务器运行：
await showDetail('facebook', 'react');   // 或点击任一卡片
// 预期：README 头出现「翻译 README」按钮
document.getElementById('readme-translate-btn')?.click();
// 预期：按钮变「翻译中…」→ 成功后变「显示原文」，#readme-body 变为译文渲染
document.getElementById('readme-translate-btn')?.click();
// 预期：切回原文
```
不可用时的替代验证：手动浏览器打开详情面板点按钮；若 trending 数据不可达，通过 console 直接 `showDetail('facebook','react')` 触发。

- [ ] **Step 7: 提交**

```bash
git add public/app.js
git commit -m "feat: add translate README button to detail panel"
```

---

## 最终验证（真实 Key）

1. 用户将真实 `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL_ID` 填入 `.env`（`GITHUB_TOKEN` 如有也一并填），重启服务器。
2. 启动横幅显示「AI 翻译: 已启用」。
3. `curl -s -X POST localhost:3000/api/translate -H "Content-Type: application/json" -d '{"text":"Build a fast web app"}'` → 返回真实中文译文。
4. 打开 `http://localhost:3000`：榜单卡片描述出现中文 + 「中」徽标；README 摘要为中文。
5. 打开详情点「翻译 README」→ 完整 README 变中文，可切回原文。
6. 二次请求同一文本 → 服务端日志无新 AI 调用（缓存命中）。

**Plan 完成。** 确认后我将使用 subagent-driven-development 按任务逐一执行。
