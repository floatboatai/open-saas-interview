/**
 * UTC+8（Asia/Shanghai）日界与分钟窗口工具。
 * 额度按上海日历日重置；限流按 UTC 分钟桶做双桶滑动窗口。
 */

export function getUtc8Day(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  // 上海次日 00:00 对应的 UTC 时间戳，用于计算当天剩余 TTL。
  const nextMidnightUtc =
    Date.UTC(year, month - 1, day + 1) - 8 * 60 * 60 * 1000;

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    ttlSeconds: Math.max(
      1,
      Math.ceil((nextMidnightUtc - now.getTime()) / 1000),
    ),
  };
}

export function getUtcMinute(now = new Date()) {
  const minute = now.toISOString().slice(0, 16);
  return { minute, ttlSeconds: 60 - now.getUTCSeconds() || 60 };
}

export function previousUtcMinute(minute: string) {
  const timestamp = Date.parse(`${minute}:00.000Z`);
  if (Number.isNaN(timestamp)) {
    throw new Error(`Invalid UTC minute bucket: ${minute}`);
  }
  return new Date(timestamp - 60_000).toISOString().slice(0, 16);
}

// 上一分钟计数按「当前分钟还剩多少秒」加权，得到约 60 秒的滑动窗口用量。
export function slidingWindowCount(
  currentCount: number,
  previousCount: number,
  remainingSecondsInMinute: number,
) {
  return previousCount * (remainingSecondsInMinute / 60) + currentCount;
}
