import { api, handleApiError } from "wasp/client/api";
import { deserialize, serialize } from "wasp/core/serialization";
import type { AnimationRecord } from "wasp/entities";

/** HTML 动画生成可能较慢；ky 默认仅 10s，此处单独放宽 */
const GENERATE_ANIMATION_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * 调用 generate-animation，客户端超时 5 分钟。
 * 不走默认 generateAnimation（ky 10s），避免模型慢时前端先超时、后端仍落库。
 */
export async function generateAnimationWithLongTimeout(args: {
  prompt: string;
}): Promise<AnimationRecord> {
  try {
    const json = await api
      .post("/operations/generate-animation", {
        json: serialize(args),
        timeout: GENERATE_ANIMATION_TIMEOUT_MS,
        // POST 默认不重试；显式关闭，避免长请求异常时重复扣费
        retry: 0,
      })
      .json();
    // 与 Wasp callOperation 一致：ky 的 .json() 为 unknown
    return deserialize(json as any) as AnimationRecord;
  } catch (error) {
    throw handleApiError(error);
  }
}
