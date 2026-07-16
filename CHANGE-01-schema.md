# 修改 1：schema.prisma — 新增 AICallLog 表

## 修改内容

在 ContactFormMessage 模型后新增 AICallLog 模型，并在 User 模型里加关联关系。

## 设计思路

- 独立一张表记录每次 AI 调用，不改动现有 GptResponse 表
- userId 做关联，方便查某个用户的所有调用记录
- idempotencyKey 加 @unique，防止同一个请求被重复记录
- 全字段可选（除了 id/userId/status），因为失败时 tokens/cost 等字段为 null
- 不记录完整的 prompt/response 内容（隐私考虑），只记 token 数量和费用
