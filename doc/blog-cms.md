# Blog CMS —— AI 辅助博客内容平台

在 Open SaaS(Wasp) 模板之上新增的一个完整功能模块：从「AI 写作 → 审校 → SEO 发布」的内容流水线，到一套统一的 **成本 / 滥用控制护栏**、一个 **OpenAI 兼容的计费网关**，以及最新加入的 **RAG 知识库**（用作者自己的资料给写作 Agent「接地」）。

全部代码位于 `src/blog-cms/`，通过 `blog-cms.wasp.ts` 声明并挂载到 `main.wasp.ts`。

---

## 1. 功能总览

| 领域 | 功能 | 关键文件 |
|---|---|---|
| 内容生成 | SSE 流式写作 Agent（一次调用产出正文 + SEO 元数据 + 标签） | `agents.ts` `streamGenerate.ts` |
| 内容质检 | 审校 Agent（SEO 质量清单打分，决定能否发布） | `agents.ts` `operations.ts` |
| 发布流水线 | 状态机 DRAFT→PENDING_REVIEW→APPROVED/REJECTED→PUBLISHED、canonical、sitemap | `operations.ts` `sitemap.ts` |
| 公开博客 | 免登录文章列表 + 文章详情页（prerender 友好） | `BlogIndexPage.tsx` `PublicPostPage.tsx` |
| 图片 | 本地磁盘存储 + 公开代理路由（永久 URL，可嵌 Markdown） | `media.ts` |
| 成本/滥用控制 | 限流 + 余额原子预授权/结算 + 日志 + 幂等 | `aiGuard.ts` `pricing.ts` |
| LLM 网关 | OpenAI 兼容 `/v1/chat/completions`，按 token 计费到 API Key 所有者 | `proxy.ts` `apiKeys.ts` |
| 成本看板 | 24h 用量/花费/token 时序图、余额、限流窗口 | `operations.ts(getAiUsage)` `AiUsagePage.tsx` |
| **RAG 知识库（新）** | 文本入库(分块→embedding→Qdrant)、按用户检索、注入写作 Agent 并标注引用 | `rag.ts` `knowledge.ts` `knowledgeOps.ts` `KnowledgeBasePage.tsx` |

---

## 2. RAG 知识库

### 2.1 目的
纯 LLM 只会用「训练时的通用知识」，会过时、会编、不懂你的私有资料。RAG 让写作 Agent 在生成前先检索**作者自己上传的资料**，把相关片段塞进 prompt，从而：
- **事实/术语接地**——文章用你的产品事实、你的品牌用词；
- **减少幻觉 + 可引用**——正文用 `[1] [2]` 内联标注来源；
- 换资料即可更新，无需重训模型。

### 2.2 数据流
```
① 入库 (Ingestion)                        ② 检索增强生成 (RAG @ 写作时)
粘贴文本                                    拿到 brief/topic
  → chunkText 分块(≈800字, 重叠100字)          → embed(topic)   （bge-m3, 1024维）
  → embedding 服务向量化                       → Qdrant search（filter: userId, topK=4, score≥0.4）
  → upsert 到 Qdrant「blogcms_kb」             → buildContextBlock 拼「参考资料[1..K]」
     payload:{docId,userId,title,ordinal,text}  → 注入 streamWriteAgent 的 user 消息
  → 写 KnowledgeDoc 元数据行                    → 模型基于资料写作 + 内联引用
                                              → SSE 先推 {type:"sources"} 让前端展示命中来源
```

### 2.3 组件职责
- **`rag.ts`（纯函数，可单测，无任何 `wasp/*` 依赖）**：`chunkText`（按段落/句子/空白优先切分、带重叠、防切词、pathological 输入可终止）、`buildContextBlock`（编号引用块）、`dedupeHits`（去重取高分）。对应测试 `rag.test.ts`（11 例）。
- **`knowledge.ts`（服务端 infra，`fetch` REST）**：`embed()` 调 OpenAI 兼容 `/v1/embeddings`；`ensureCollection()` 首次自动建库(1024维/Cosine)；`upsertDocChunks()`、`deleteDocChunks()`、`retrieveHits()/retrieveContext()`。`isRagConfigured()` 决定整套功能是否启用。
- **`knowledgeOps.ts`（Wasp query/action）**：`getKnowledgeDocs`（仅元数据，不下发全文）、`addKnowledgeText`（限流 + 入库 + 建行 + 记一条 `embed` 日志）、`deleteKnowledgeDoc`（先删向量再删行，带归属校验）。
- **`KnowledgeBasePage.tsx`**：粘贴标题+正文入库、列表、删除；导航入口在 `user/constants.ts`。
- **写作注入点**：`agents.ts` 的 `streamWriteAgent` 新增可选 `referenceBlock` 参数 + 一段 system 补充指令；`streamGenerate.ts` 在开流前 `retrieveContext(prompt, user.id)`。

### 2.4 关键设计取舍
- **新建独立 collection `blogcms_kb`**，绝不复用/污染 Qdrant 上已有的其他 collection。
- **按 `userId` 过滤检索**：天然多租户隔离，作者之间不串资料。
- **零新依赖**：Qdrant / embedding 全走 `fetch`，与 `proxy.ts` 风格一致，不引入 SDK。
- **优雅降级**：未配置 env 时 `isRagConfigured()=false`，入库/检索直接 no-op，其余功能照常。
- **检索永不拖垮生成**：检索出错只记日志并回退到「无增强写作」，不让 RAG 故障阻断出文。
- **向量与元数据的一致性**：入库时先落向量再建元数据行（失败则不留悬空行）；删除时先删向量再删行（失败则保留可重试的行，不留孤儿向量）。
- **成本**：embedding 走作者自己的服务，**不扣 AI 余额**，但仍限流并记 `embed` 日志，用量在看板可见。
- **范围**：本期仅**纯文本**入库；图片入库（多模态 / 图转述）列入后续规划。

---

## 3. 成本 & 滥用控制（护栏）

所有 AI 入口（write / review / proxy / embed）共用 `aiGuard.ts` 一套原语，顺序为
**幂等 → 限流 → 余额预授权(hold) → 执行 → 结算/退款 + 日志**：

- **限流**：固定窗口(1h/20 次)，用「原子自增后读回」避免并发绕过。
- **余额**：`aiBalance`（¥，Decimal）。预授权把「最坏成本」放进 `WHERE aiBalance>=hold` 的**单条原子扣减**里，闭合 TOCTOU 竞态；成功按真实 token 结算退差价，失败全额退。
- **计费**：`pricing.ts` 纯函数三档定价（输入命中缓存 / 未命中 / 输出），Decimal 精确。
- **幂等**：客户端可带 key，重放已完成调用直接回放结果，不重复跑模型、不重复扣费。
- 订阅用户跳过扣费，但仍限流 + 记日志。

---

## 4. LLM 网关（OpenAI 兼容）

`POST /v1/chat/completions`：任何 OpenAI 客户端把 baseURL 指过来、用 `sk-blogcms-...` 鉴权即可。网关解析出 Key 所有者 → 复用上面同一套护栏计费 → 透传上游（阻塞/流式均支持，流式嗅探尾部 usage 计费）。Key 只存 sha256 hash，明文仅创建时展示一次。

---

## 5. 环境变量

RAG 相关（全部可选，未配置则 RAG 关闭；密钥仅放在 gitignore 的 `.env.server`）：

```
QDRANT_URL=http://127.0.0.1:6333     # Qdrant 地址，留空=关闭 RAG
QDRANT_API_KEY=                       # 可选，安全实例用
QDRANT_COLLECTION=blogcms_kb          # 首次使用自动建库
EMBEDDING_API_URL=https://api.siliconflow.cn/v1/embeddings
EMBEDDING_API_KEY=sk-...              # 密钥仅在 .env.server
EMBEDDING_MODEL=BAAI/bge-m3
EMBEDDING_DIM=1024
```

schema 定义在 `src/blog-cms/env.ts`，合并进 `src/env.ts` 的 `serverEnvValidationSchema`；占位示例见 `.env.server.example`。

---

## 6. 数据模型（本次新增）

```prisma
model KnowledgeDoc {           // 只存元数据 + 原文；向量在 Qdrant
  id        String @id @default(uuid())
  createdAt DateTime @default(now())
  user      User   @relation(fields:[userId], references:[id])
  userId    String
  title     String              // 引用来源名
  source    String @default("text")
  content   String              // 被 embed 的原文
  charCount Int    @default(0)
  chunkCount Int   @default(0)  // Qdrant 中存了几个向量
  @@index([userId])
}
```
迁移：`migrations/20260812085807_blog_cms_knowledge_base/`。`AiCallLog.agent` 取值扩展为 `write|seo|review|proxy|embed`。

---

## 7. 测试与验证

- **单测**：`rag.test.ts`（chunk 边界/重叠/终止、引用块、去重）11 例全绿；`pricing.test.ts`、`slug.test.ts`、`apiKeyUtils.test.ts` 覆盖计费/slug/密钥纯逻辑。
- **编译**：`wasp compile` 通过；`wasp db migrate-dev` 迁移成功。
- 运行单测：`./node_modules/.bin/vitest run src/blog-cms/rag.test.ts`

---

## 8. 后续规划
- 图片入库：视觉模型转述/OCR → 文本 embedding（复用现有链路），或接多模态 embedding 做以图搜图。
- 检索增强：rerank 重排、混合检索(BM25+向量)、按相似度自适应 topK。
- 把知识库也接入**审校 Agent**（拿原文核对文章事实）。
- 入库改为异步任务 + 进度状态（`status` 字段已预留），支持大文件/URL 抓取。
- 增量去重：同一文档重复入库时按内容指纹跳过。
