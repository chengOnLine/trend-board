# 优先中文 README 设计文档

> **日期**: 2026-08-11
> **状态**: 已批准（用户确认）
> **背景**: TrendBoard AI 翻译功能已接入。现状是无论仓库是否有中文 README，一律拉取 GitHub 默认（英文）README 再调用 AI 翻译。许多仓库自带中文 README 变体，可直接使用，省掉翻译（也缓解 LLM 网关限流）。

## 目标

检测到仓库存在中文 README 变体时，直接展示中文版；详情面板保留「English 原文」切换，不调用 AI 翻译。未命中中文版时保持现有 AI 翻译行为不变。

## 范围

- 覆盖 `mode=full`（详情面板完整 README）和 `mode=summary`（卡片 README 摘要）两种模式。
- 仅限仓库**根目录**的中文 README；子目录变体（`docs/README.zh-CN.md`、`zh-CN/README.md`）为 v1 局限。
- 不影响 `descZh`（仓库一句话描述仍走 AI 翻译，与 README 无关）。

## 检测机制（方案 A：列目录匹配）

服务端新增助手 `findChineseReadme(owner, repo)`：

1. 一次 `GET /repos/{owner}/{repo}/contents/`（根目录列取）。
2. 过滤条目：文件名（小写）以 `readme` 开头，且包含中文标记 `zh|cn|中文|chinese|hans|简体`，且不是默认 README 文件名。
3. 按优先级排序取第一个：`zh-CN` > `zh_CN` > `zh` > `cn` > `中文` > `chinese`（大小写不敏感，如 `README.zh-cn.md`、`README_zh.md`、`README.中文.md` 均可命中）。
4. 命中后经 contents API（`/repos/{owner}/{repo}/contents/{path}`）取该文件内容。
5. 任何一步失败（列取失败、文件抓取失败、无命中）都**静默回退**为「无中文版」，沿用现有英文 + AI 翻译路径。

## API 形状

### `GET /api/repo/:owner/:repo/readme?mode=full`

```json
{
  "markdown": "<英文原文>",
  "markdownZh": "<中文版>",
  "isChinese": true,
  "name": "...",
  "path": "...",
  "htmlUrl": "...",
  "defaultBranch": "...",
  "aiEnabled": true
}
```

- `isChinese=true` 且 `markdownZh` 存在 → 前端默认显示中文版。
- `isChinese=false` → `markdownZh` 省略，`markdown` 即默认 README，行为同现状。

### `GET /api/repo/:owner/:repo/readme?mode=summary`

```json
{
  "summary": "<中文摘要>",
  "summaryZh": null,
  "isChinese": true
}
```

- 中文版命中：`summary` 取中文 README 的摘要，`summaryZh=null`（已中文，不翻译，省一次 LLM 调用）。
- 未命中：现状不变（`summary` 为英文摘要，`summaryZh` 为 AI 译文）。

## 前端改动（public/app.js）

### 状态

`currentReadme` 增加 `markdownZh`、`isChinese` 字段；`readmeView` 语义扩展：
- `isChinese=true`：`'zh' | 'en'`，默认 `'zh'`
- `isChinese=false`：`'original' | 'translated'`，默认 `'original'`（现有）

### 按钮逻辑（详情面板 README 头）

| 条件 | 按钮 | 行为 |
|---|---|---|
| `isChinese=true` | 「English 原文」↔「中文版」 | 纯切换 zh/en，**不调用 AI** |
| `isChinese=false` 且 `aiEnabled` | 「翻译 README」（现有） | AI 翻译 |
| 其他 | 无按钮 | — |

### `toggleReadmeTranslation`

- `isChinese=true`：在 `markdownZh` 与 `markdown` 之间切换，更新按钮文字，无网络调用。
- `isChinese=false`：保留现有 AI 翻译流程（`translatedReadme` Map 缓存、失败橙色提示、按钮禁用/恢复）。

### 卡片摘要

中文版命中时 `summaryZh` 为空、`summary` 即中文。现有渲染 `readmeSummaryZh ? … : …`（含 `||` 兜底）无需改动。

### `closeDetail` 重置

现有重置逻辑保留，视实现需要将 `readmeView` 重置为对应默认值。

## 边界情况

- 中文文件抓取失败 → 回退英文 + AI 翻译（try/catch 包裹）。
- 根目录列取失败 → 视为无中文版。
- 多个中文变体 → 按优先级取一。
- 缓存：沿用现有 `readme:{owner}:{repo}:{mode}` 键与 TTL（摘要 30min / 全文 1h）。检测结果随 payload 缓存，不额外缓存。
- GitHub 核心限流 5000/hr：每仓库多 1-2 次调用，有缓存，个人使用可接受。

## 测试

1. 语法检查：`node --check server.js`、`node --check public/app.js`。
2. 真实仓库：一个带中文 README 的仓库（如 `doocs/md`）——详情面板默认显示中文、按钮为「English 原文」；一个纯英文仓库（如 `facebook/react`）——仍显示「翻译 README」按钮。
3. 两种 mode 分别验证；中文命中时确认服务端日志**无** AI 调用（无 `[translate]` 记录）。
4. 回归：现有 AI 翻译按钮、失败降级、closeDetail 重置不受影响。

## 局限（v1 明确不做）

- 子目录中文 README。
- 中文 README 质量判断（假设命名即代表内容为中文）。
- 描述（descZh）仍走 AI 翻译。
