# 优先中文 README 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 检测到仓库存在中文 README 变体时，详情面板默认显示中文版、卡片摘要直接用中文（跳过 AI 翻译），并保留「English 原文」切换；未命中时维持现有 AI 翻译行为。

**Architecture:** 服务端在 README 端点里先列仓库根目录、正则匹配中文 README 文件（1-2 次额外 GitHub API 调用），命中则同时返回英文原文 + 中文版 + `isChinese` 标记；前端据 `isChinese` 决定默认视图与按钮（中文切换 vs AI 翻译）。

**Tech Stack:** Node.js Express ESM（现有 server.js）；原生 fetch；现有 `githubAPI()` 助手；现有前端 `public/app.js`（无框架）。

**参考设计:** `docs/superpowers/specs/2026-08-11-chinese-readme-preference-design.md`

## Global Constraints

- Node.js ESM（`"type": "module"`）；只改 `server.js` 与 `public/app.js` 两个文件。
- 无测试框架；验证方式为 `node --check` + curl + chrome-devtools 浏览器实测。
- 改 `server.js` 后必须重启 :3000 服务器（先 `Get-NetTCPConnection -LocalPort 3000` 找 PID，`Stop-Process` 杀掉，再 `Start-Process node server.js`，确认横幅 `AI 翻译: 已启用`）。
- GitHub API 一律走现有 `githubAPI(endpoint)` 助手（自带 curl 回退），token 在 `.env` 的 `GITHUB_TOKEN`。
- 缓存键/TTL 不变：`readme:{owner}:{repo}:{mode}`，summary 30min / full 1h。
- **任何检测失败都必须静默回退**到现有「英文 + AI 翻译」路径，绝不破坏 README 端点。
- 中文版命中时**不得调用 AI**（summaryZh 置 null；前端 zh/en 切换纯本地渲染）。
- UI 文案精确：按钮文字「English 原文」「中文版」「翻译 README」。
- 现有 `renderReadmeMarkdown` / `escapeHtml` / `safeTranslate` / `api.translate` / `translatedReadme` Map 全部不变。

---

### Task 1: 服务端 —— `findChineseReadme` 助手 + README 端点接入（两种 mode）

**Files:**
- Modify: `server.js`（在 `summarizeReadme` 函数后新增助手；改 `/api/repo/:owner/:repo/readme` 路由主体）

**Interfaces:**
- Consumes: 现有 `githubAPI(endpoint)`、`summarizeReadme(markdown)`、`safeTranslate(text)`、`aiConfigured()`
- Produces: `mode=full` 响应新增 `markdownZh`（string|null）+ `isChinese`（bool）；`mode=summary` 响应新增 `isChinese`（bool），中文命中时 `summaryZh: null`

- [ ] **Step 1: 新增中文 README 检测助手**（插在 `summarizeReadme` 函数之后、`app.get('/api/repo/:owner/:repo/readme')` 之前）

```js
// --- 中文 README 检测 ---

function chineseReadmeRank(name) {
  const n = String(name || '').toLowerCase();
  if (!/^readme\b/i.test(n)) return -1;                        // 不是 README 文件
  if (/中文|简体|zh[._-]?cn|zh[._-]?hans/.test(n)) return 0;    // 最优先
  if (/zh/.test(n)) return 1;
  if (/cn/.test(n)) return 2;
  if (/chinese/.test(n)) return 3;
  return -1;
}

async function findChineseReadme(owner, repo, excludeName = '') {
  let entries;
  try {
    entries = await githubAPI(`/repos/${owner}/${repo}/contents/`);
  } catch {
    return null; // 列取失败 → 视为无中文版
  }
  if (!Array.isArray(entries)) return null;
  const zhEntry = entries
    .filter((e) => e.type === 'file')
    .map((e) => ({ e, rank: chineseReadmeRank(e.name) }))
    .filter((x) => x.rank >= 0 && x.e.name !== excludeName)
    .sort((a, b) => a.rank - b.rank)[0];
  if (!zhEntry) return null;
  try {
    const file = await githubAPI(`/repos/${owner}/${repo}/contents/${encodeURIComponent(zhEntry.e.name)}`);
    if (!file?.content) return null;
    return {
      name: file.name,
      markdown: Buffer.from(file.content, 'base64').toString('utf8'),
    };
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: 改写 README 端点主体**（替换 `const response = await githubAPI(...readme)` 之后到 `payload.aiEnabled` 之前的整段）

```js
    const response = await githubAPI(`/repos/${owner}/${repo}/readme`);
    if (!response?.content) {
      return res.status(404).json({ error: 'README not found' });
    }

    const zh = await findChineseReadme(owner, repo, response?.name || '');
    const isChinese = Boolean(zh);
    const markdown = Buffer.from(response.content, 'base64').toString('utf8');
    const summary = summarizeReadme(isChinese ? zh.markdown : markdown);
    const payload = mode === 'summary'
      ? {
          summary,
          summaryZh: isChinese ? null : (aiConfigured() ? await safeTranslate(summary) : null),
          isChinese,
          name: response.name || null,
          path: response.path || null,
          htmlUrl: response.html_url || `https://github.com/${owner}/${repo}#readme`,
        }
      : {
          markdown,
          markdownZh: isChinese ? zh.markdown : null,
          isChinese,
          name: response.name || null,
          path: response.path || null,
          htmlUrl: response.html_url || `https://github.com/${owner}/${repo}#readme`,
          defaultBranch: response.default_branch || null,
        };
```

- [ ] **Step 3: 语法检查**

```bash
node --check server.js   # 预期无输出
```

- [ ] **Step 4: 重启服务器**（杀旧 PID → 启动新进程 → 确认横幅）

- [ ] **Step 5: 正向验证 —— 有中文变体的仓库**

```bash
curl -s "localhost:3000/api/repo/ant-design/ant-design/readme?mode=full"
# 预期: "isChinese": true 且 "markdownZh" 非空(内容含中文)

curl -s "localhost:3000/api/repo/ant-design/ant-design/readme?mode=summary"
# 预期: "isChinese": true 且 "summaryZh": null（不再调用 AI）
```

- [ ] **Step 6: 反向验证 —— 无中文变体的仓库（回归）**

```bash
curl -s "localhost:3000/api/repo/facebook/react/readme?mode=full"
# 预期: "isChinese": false 且无 markdownZh

curl -s "localhost:3000/api/repo/facebook/react/readme?mode=summary"
# 预期: "isChinese": false 且 "summaryZh" 非空（仍走 AI 翻译）
```

- [ ] **Step 7: 提交**

```bash
git add server.js
git commit -m "feat: prefer Chinese README variants on the server"
```

---

### Task 2: 前端 —— 详情面板中文版/English 切换

**Files:**
- Modify: `public/app.js`（`currentReadme` 状态、`showDetail` README 块、`toggleReadmeTranslation`）

**Interfaces:**
- Consumes: `mode=full` 响应的 `markdown` / `markdownZh` / `isChinese` / `aiEnabled` / `htmlUrl`
- Produces: `currentReadme` 新增 `markdownZh`、`isChinese`；`readmeView` 取 `'zh' | 'en' | 'original' | 'translated'`；按钮三态

- [ ] **Step 1: 改 `showDetail` 的 README 块**（替换 `const readmeData = ...` 到 `} else if (readmeError) {` 之间的 `if (readmeData?.markdown) { ... }` 整块）

```js
    if (readmeData?.markdown) {
      const branch = d.defaultBranch || 'main';
      const isChinese = Boolean(readmeData.isChinese);
      const initialMarkdown = isChinese ? (readmeData.markdownZh || readmeData.markdown) : readmeData.markdown;
      const rendered = renderReadmeMarkdown(initialMarkdown, owner, repo, branch);
      currentReadme = { owner, repo, markdown: readmeData.markdown, markdownZh: readmeData.markdownZh || null, branch, isChinese };
      readmeView = isChinese ? 'zh' : 'original';
      const translateBtn = isChinese
        ? `<button id="readme-translate-btn" onclick="toggleReadmeTranslation()" class="text-xs text-gh-blue hover:underline border border-gh-border rounded-md px-2 py-0.5 hover:bg-gh-hover transition-colors">English 原文</button>`
        : readmeData.aiEnabled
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
    } else if (readmeError) {
```

- [ ] **Step 2: 扩展 `toggleReadmeTranslation`**（在函数开头、`const key = ...` 之前插入中文分支；其余 AI 逻辑原样保留）

```js
  // 已有中文 README：在中文版 / English 原文之间纯切换，不走 AI
  if (currentReadme.isChinese) {
    if (readmeView === 'zh') {
      readmeView = 'en';
      btn.textContent = '中文版';
      body.innerHTML = renderReadmeMarkdown(currentReadme.markdown, currentReadme.owner, currentReadme.repo, currentReadme.branch);
    } else {
      readmeView = 'zh';
      btn.textContent = 'English 原文';
      body.innerHTML = renderReadmeMarkdown(currentReadme.markdownZh, currentReadme.owner, currentReadme.repo, currentReadme.branch);
    }
    return;
  }
```

（`closeDetail` 现有 `readmeView = 'original'` 重置保持不变 —— 下次打开时 `showDetail` 会按 `isChinese` 重新设置默认值。）

- [ ] **Step 3: 语法检查**

```bash
node --check public/app.js   # 预期无输出
```

- [ ] **Step 4: 浏览器正向验证（chrome-devtools，服务器运行中）**

```js
await showDetail('ant-design', 'ant-design');
// 预期: README 正文默认是中文,按钮文字为「English 原文」
// 点击按钮 → 正文切英文,按钮变「中文版」;再点 → 切回中文
```

- [ ] **Step 5: 浏览器反向验证（回归 —— AI 翻译按钮不受影响）**

```js
await showDetail('facebook', 'react');
// 预期: 正文为英文,按钮为「翻译 README」,点击后走原 AI 翻译流程(「翻译中…」→「显示原文」)
```

- [ ] **Step 6: 提交**

```bash
git add public/app.js
git commit -m "feat: switch between Chinese and English README in detail panel"
```

---

## 最终验证（可选，合并后）

1. 打开 `http://localhost:3000`，点开 `ant-design/ant-design`：正文中文、按钮「English 原文」可切英文。
2. 点开 `facebook/react`：正文英文、「翻译 README」按钮照常。
3. 服务器日志确认：ant-design 相关请求**无** `[translate]` 记录（中文命中没走 AI）。
