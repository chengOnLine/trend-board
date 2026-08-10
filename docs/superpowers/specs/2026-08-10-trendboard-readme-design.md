# TrendBoard：GitHub 榜单仓库 README 展示功能设计

**日期**：2026-08-10  
**版本**：1.0  
**状态**：设计阶段（已通过 brainstorm）

## 1. 背景与需求

TrendBoard 目前提供 GitHub Trending 榜单（仓库 + 开发者）。用户希望通过 README 更直观地了解每个仓库的用途。

**明确需求**：
- **列表卡片**：显示 README 摘要（方便扫读）
- **详情面板**：展示完整 README（Markdown 渲染）
- **加载策略**：榜单加载后预拉摘要，点开详情再拉完整内容
- **复用现有架构**：不新开页面，不改动现有 repo 详情面板

## 2. 整体架构

### 后端新增接口
```
GET /api/repo/:owner/:repo/readme
```
- 查询参数：`?mode=summary|full`（默认 `full`）
- 响应：`{ data: string }`（Markdown 文本或摘要文本）
- 缓存：summary ~30min，full ~1h（与现有 repo 缓存风格一致）

### 数据源
GitHub Contents API：
```
GET /repos/{owner}/{repo}/readme
```
- 返回 `content`（base64）→ decode → Markdown 文本
- 支持 `?ref=main`、`?ref=master`

### 前端实现

#### 列表卡片（预拉摘要）
- trending 加载后对当前页 repo **并发预拉** summary
- 卡片描述下方显示 2–4 行纯文本摘要
- 加载中：短 skeleton

#### 详情面板（完整 README）
- 打开侧栏时拉 `full` 模式
- 在 description/topics 与 star history 之间插入 README 区块
- 使用轻量 Markdown 渲染器（基础标题、列表、代码块、链接）
- 图片：相对路径转 `raw.githubusercontent.com` 地址
- 失败：显示 “README 不可用” + GitHub 链接

## 3. 技术选型

- **后端**：Node.js + 现有 `githubAPI` helper + 内存缓存
- **前端**：浏览器原生 `marked`（轻量）或 `marked` CDN
- **并发**：前端限制 5 并发，相同 repo 去重
- **缓存**：与现有 repo 缓存风格一致（`cache.get(key)`）

## 4. 错误处理与限流

- 404 / 无 README → 前端静默（不打断浏览）
- rate limit → 详情提示“请设置 GITHUB_TOKEN”；列表停止继续预拉
- 超时 / 网络 → 可重试，不阻塞详情其他数据
- 服务端沿用现有 `GITHUB_TOKEN` + `githubAPI` 机制

## 5. 本期范围（明确）

**要做**：
- summary/full README API
- 列表卡片预拉摘要
- 详情面板完整 Markdown 渲染
- 缓存 + 去重

**不做**：
- 离线持久化
- 翻译/总结
- 开发者榜 README
- 批量导出
- 图片预览优化

## 6. 验证计划

1. 手动测试
   - 列表卡片有摘要
   - 详情可渲染完整 README
   - 无 README / 限流 可降级
   - 有 GITHUB_TOKEN 更稳
2. 性能测试（预拉并发限流）
3. 缓存正确性（summary vs full）

## 7. 风险与缓解

- GitHub API 限流 → 增加缓存 + 降级提示
- Markdown 渲染不稳定 → 前后端都做基础清理
- 部分仓库 README 过大 → 详情按需加载 + 限制字数

---

**设计自审通过**：结构清晰、边界明确、复用现有代码。

---

**下一步**：请查看以上 spec，确认无误后告诉我“spec OK”或提出修改。