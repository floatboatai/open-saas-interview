/**
 * @author fxbin
 * @description AI Prompt 输入预算控制
 *
 * 通过硬性上限约束单次 AI 调用的输入规模，
 * 使一次准入请求的 provider 成本可预测。
 */

/** 单次 AI 调用允许包含的最大任务数 */
export const MAX_TASKS_PER_AI_CALL = 20;
/** 单条任务描述最大字符数 */
export const MAX_TASK_DESCRIPTION_CHARS = 500;
/** 单条任务时间字段最大字符数 */
export const MAX_TASK_TIME_CHARS = 32;
/** AI 输出 token 上限，避免超长响应 */
export const MAX_AI_OUTPUT_TOKENS = 4_096;

export interface PlannerTaskInput {
  /** 任务描述 */
  description: string;
  /** 任务预估时长 */
  time: string;
}

export interface PlannerPromptTask {
  /** 任务描述 */
  description: string;
  /** 任务预估时长 */
  time: string;
}

/**
 * 校验并转换任务列表为 AI prompt 输入格式
 *
 * 超过任务数上限或单字段长度上限时抛出错误，
 * 由调用方转为 400 返回给前端。
 *
 * @param tasks 原始任务列表
 * @returns 校验后的 prompt 任务列表
 */
export function prepareTasksForPrompt(
  tasks: PlannerTaskInput[],
): PlannerPromptTask[] {
  if (tasks.length > MAX_TASKS_PER_AI_CALL) {
    throw new Error(
      `At most ${MAX_TASKS_PER_AI_CALL} tasks can be included in one AI schedule`,
    );
  }

  return tasks.map((task) => {
    if (task.description.length > MAX_TASK_DESCRIPTION_CHARS) {
      throw new Error(
        `Task descriptions must be at most ${MAX_TASK_DESCRIPTION_CHARS} characters`,
      );
    }
    if (task.time.length > MAX_TASK_TIME_CHARS) {
      throw new Error(
        `Task time values must be at most ${MAX_TASK_TIME_CHARS} characters`,
      );
    }
    return { description: task.description, time: task.time };
  });
}
