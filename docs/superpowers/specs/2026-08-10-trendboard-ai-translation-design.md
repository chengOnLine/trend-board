# TrendBoard：AI 大模型翻译功能设计

**日期**：2026-08-10
**版本**：1.0
**状态**：设计阶段（已通过 brainstorm）

## 1. 背景与需求

TrendBoard 已支持仓库 README 展示（列表摘要 + 详情完整 Markdown）。用户希望接入一个 AI 大模型，提供翻译能力：

- **列表卡片摘要**：自动翻译仓库描述（description）和 README 摘要为中文
- **详情 README**：手动点击按钮翻译完整 README
- **配置方式**：用户提供 baseURL、apiKey、modelId，写入 `.env`（不提交 git）

**明确需求**：
- 服务端集成（API Key 不进浏览器），OpenAI 兼容 chat/completions 接口
- 摘要自动翻译 + README 手动翻译
- 翻译结果缓存，避免重复消耗 token
- AI 未配置或失败时，全部降级保留原文，不影响榜单加载

## 2. 配置与依赖

### `.env`（git-ignored，含密钥）
```
GITHUB_TOKEN=
AI_BASE_URL=
AI_API_KEY=
AI_MODEL_ID=
```

### `.env.example`（提交 git，带注释模板）
与上同名，值为空，含注释说明每项含义与获取方式。

### dotenv 加载
- 新增依赖 `dotenv`
- server.js 顶部 `import 'dotenv/config'`
- 无论 `npm start` 还是手动 `node server.js` 都能读到 `.env`
- 启动横幅增加 AI 配置状态提示（已配置 / 未配置）

## 3. 后端架构

### 独立 LLM 模块 `lib/llm.js`
- 从 `process.env` 读取 `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL_ID`
- `aiConfigured()`：三个变量是否齐全
- `translate(text)`：调 `${AI_BASE_URL}/chat/completions`
  - `Authorization: Bearer <AI_API_KEY>`
  - body：`{ model, messages, temperature: 0.3 }`，system prompt 指定中文翻译
  - baseURL 可能带或不带 `/v1`：先按原样调用，404 时自动补 `/v1` 重试
  - 错误映射：401/403→Key 无效、429→限流、超时/网络→原始错误、非 2xx→HTTP 状态
- `looksChinese(text)`：内容已大量含中文则跳过（省 token）
- 长度保护：超长文本截断或分块

### 翻译缓存（复用现有 `cache` Map）
- 键：`translate:<内容哈希>`
- TTL：**24h**
- 同一段文字只调一次 AI，之后全走缓存
- 哈希：`crypto.createHash('sha1').update(text).digest('hex').slice(0, 16)`，对相同文本稳定

### 自动翻译管道（摘要 + 描述）
- **榜单拉取**：对每个 repo 的 `description` 调 `translate` → `descZh`，并发 5，逐条 try/catch
- **README 摘要接口**：`summarizeReadme` 之后对摘要调 `translate` → `summaryZh`，随摘要一起缓存
- **关键约束**：自动翻译任一失败都不影响榜单加载 — 失败保留原文并记日志
- `looksChinese` 命中时直接使用原文作译文（不调 AI）

### `/api/translate` 手动端点（详情 README）
- `POST { text }` → `{ translated }`
- 长 README 分块翻译后拼接（每块独立错误处理，失败的块留原文）
- AI 未配置 → `503 { code: 'AI_NOT_CONFIGURED', error: 'AI 未配置' }`
- 译文按内容哈希缓存 24h

## 4. 前端改动（public/app.js + index.html）

### 列表卡片
- 服务端在 trending 响应与 readme 响应中附带 `aiEnabled` 布尔标志（`aiConfigured()` 结果）
- 有 `descZh` → 显示译文代替 description
- 有 `summaryZh` → 显示译文代替 README 摘要
- 卡片角落小「中」徽标提示已翻译，hover 显示原文（title 属性）
- AI 未配置时无徽标、原文显示

### 详情面板 README
- README 区块标题旁「翻译 README」按钮，由服务端 `aiEnabled` 标志控制显示
- 点击 → `POST /api/translate` → 译文用 marked 渲染在同一 `.readme-body` 容器
- 按钮变「显示原文」，可来回切换
- 加载中按钮转圈禁用
- 前端 `translatedReadme` Map：同一仓库切换详情不重复翻译

## 5. 错误处理与降级

| 场景 | 表现 |
|------|------|
| AI 未配置（.env 空） | 卡片无「中」徽标、README 按钮隐藏；`/api/translate` 返回 503 |
| Key 无效 / 限流 / 超时 | 自动翻译跳过该条保留原文；手动翻译按钮内联报错，不崩面板 |
| 自动翻译单个失败 | 仅跳过该条，榜单照常加载 |
| 长 README 超上限 | 分块翻译，失败块留原文 |
| 服务端 AI 调用异常 | 全部降级保留原文 + 服务端日志 |

## 6. 本期范围（明确）

**要做**：
- `.env` + `.env.example` + dotenv 加载
- `lib/llm.js`（OpenAI 兼容客户端 + 缓存 + 错误映射）
- `/api/translate` 手动端点
- 描述 / README 摘要自动翻译
- 前端卡片译文 + 详情手动翻译按钮
- AI 未配置降级

**不做**：
- 翻译语言切换（固定中文，目标语言走 system prompt）
- 流式输出（SSE）
- 离线持久化翻译（仅内存缓存）
- 多模型/多供应商切换 UI
- 开发者榜翻译

## 7. 验证计划

1. **无 Key 路径**：`.env` 留空 → 启动横幅提示未配置；`curl /api/translate` 返回 503；榜单正常加载原文
2. **有 Key 路径**：
   - `curl` 调 `/api/translate` 翻一段英文 → 返回中文
   - 刷新榜单 → 卡片出现译文 + 「中」徽标
   - 打开详情点「翻译 README」→ 译文渲染、可切回原文
   - 二次请求同一段文本 → 服务端日志无新的 AI 调用（缓存命中）
3. 不引入测试框架，用 curl + 服务端日志验证（与 README 功能一致）

## 8. 风险与缓解

- **翻译成本/延迟** → 内容哈希缓存 24h + 并发 5 + 中文内容跳过 + 失败降级
- **baseURL 格式差异**（带不带 /v1） → 404 自动补 /v1 重试
- **长 README 超模型上下文** → 分块翻译
- **AI 服务不可用** → 全部降级原文，榜单功能不受影响
- **`.env` 误提交** → 已在 .gitignore；`.env.example` 只含空模板

---

**设计自审通过**：Key 安全、自动+手动双链路、缓存省 token、失败全降级。

---

**下一步**：请查看以上 spec，确认无误后告诉我「spec OK」或提出修改。
