# TrendBoard README 展示功能实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 GitHub Trending 榜单增加仓库 README 展示功能（列表卡片显示摘要，详情面板展示完整 Markdown）

**Architecture:** 新增独立 `/api/repo/:owner/:repo/readme` 接口，复用现有 repo 缓存和详情面板。列表预拉摘要，详情按需拉完整内容。Markdown 渲染在前端完成。

**Tech Stack:** Node.js + 现有 `githubAPI` helper + 内存缓存 + 浏览器 `marked`（轻量）

## Global Constraints

- 复用现有 `GITHUB_TOKEN` 机制
- 内存缓存风格与现有 repo 缓存一致（summary ~30min，full ~1h）
- 列表卡片不超过 200 字摘要
- 详情面板不新开页面
- 失败降级处理（无 README / 限流 / 超时）

---

## 实现计划

### Task 1: 新增 README 接口

**Files:**
- Create: `server.js` (新增接口路由)
- Modify: `server.js` (添加缓存和 helper)

**Interfaces:**
- Consumes: 现有 `githubAPI`、`cache` Map
- Produces: `/api/repo/:owner/:repo/readme` 接口

- [ ] **Step 1: Write the failing test** (可选，集成测试)
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Write minimal implementation**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**

```js
// 在 server.js 顶部添加缓存
const readmeCache = new Map();

// 在现有 app.get('/api/repo/:owner/:repo'...) 之后添加
app.get('/api/repo/:owner/:repo/readme', async (req, res) => {
  const { owner, repo } = req.params;
  const mode = req.query.mode || 'full';
  const cacheKey = `readme:${owner}:${repo}:${mode}`;

  // 缓存命中
  if (mode === 'summary' && cache.get(cacheKey)) {
    return res.json({ data: cache.get(cacheKey) });
  }

  try {
    const response = await githubAPI(`/repos/${owner}/${repo}/readme`);
    let content = Buffer.from(response.content, 'base64').toString('utf8');
    
    if (mode === 'summary') {
      content = content
        .split('\n')
        .slice(0, 15)
        .join('\n')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/#+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200);
      setCache(cacheKey, content, 30 * 60 * 1000);
    } else {
      setCache(cacheKey, content, 60 * 60 * 1000);
    }

    res.json({ data: content });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
```

### Task 2: 前端列表卡片新增 README 摘要

**Files:**
- Modify: `public/app.js` (repoCard 函数)

**Interfaces:**
- Consumes: 现有 `state.repos`
- Produces: 卡片上新增 `README 摘要` 区域

- [ ] **Step 1: Write the failing test**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Write minimal implementation**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**

```js
// 在 repoCard 函数最后添加
const summary = r.readmeSummary || '';
const summaryHtml = summary 
  ? `<p class="text-xs text-gh-muted mt-2 line-clamp-2">${escapeHtml(summary)}</p>` 
  : '';

return `
  <div class="repo-card ...">
    ... 现有内容 ...
    ${summaryHtml}
  </div>`;
```

### Task 3: 详情面板新增完整 README 区块

**Files:**
- Modify: `public/app.js` (showDetail 函数)

**Interfaces:**
- Consumes: 现有 `detailRes.data`、`starHistory`
- Produces: 详情面板内新增 README 区块

- [ ] **Step 1: Write the failing test**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Write minimal implementation**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**

```js
// 在 detailRes 拿到后，在 stats 和 star history 之间插入
const readmeHtml = d.readme 
  ? `<div class="mb-8"><h3 class="text-sm font-medium mb-3">README</h3><div class="prose prose-sm">${d.readme}</div></div>`
  : '';

content.innerHTML = `
  <div class="p-5">
    ... 现有内容 ...
    ${readmeHtml}
    ... star history ...
  </div>`;
```

### Task 4: 缓存和限流优化

**Files:**
- Modify: `server.js` (readmeCache + 限流)

**Interfaces:**
- Consumes: 现有 `cache`
- Produces: 避免重复请求

- [ ] **Step 1: Write the failing test**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Write minimal implementation**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**

### Task 5: 集成测试和最终验证

**Files:**
- Create: `tests/trendboard-readme.test.js` (可选)

**Interfaces:**
- Consumes: 现有 `/api/repo/:owner/:repo/readme`

- [ ] **Step 1: Write the failing test**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Write minimal implementation**
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**

**测试命令**：
```bash
npm test
# 或手动
curl http://localhost:3000/api/repo/user/repo/readme
```

---

**Plan 完成**。请确认无误后，我将使用 subagent-driven-development 按任务逐一执行。

你需要我现在开始执行吗？（推荐方式）