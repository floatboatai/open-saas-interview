# 修改 3：callLogger.ts — AI 调用日志记录

## 设计思路

1. 每次调用不管成功失败都记，方便排查
2. 从 OpenAI response 里提取 token 用量和 model 信息
3. 费用按 OpenAI 官方定价估算（gpt-3.5-turbo: $0.0015/1K input, $0.002/1K output）
4. 记录 IP 用于事后追查滥用来源
