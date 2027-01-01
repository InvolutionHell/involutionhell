// 每个进程内的精确滑动窗口。站点助手和建议共用文本与日额度，图片单独计分钟数。
export const MINUTE = 60_000;
export const DAY = MINUTE * 60 * 24;
export const LIMIT = { text: 10, image: 5, daily: 100 } as const;

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  /** 允许下一次请求的窗口边界，单位为 Unix 毫秒。 */
  reset: number;
}

// 同毫秒的请求也各有自己的记录。溢出记录分配到独立窗口后仍共享撤销状态。
type Visit = { at: number; cancelled: boolean };
type History = Record<keyof typeof LIMIT, Visit[]>;

function trim(times: Visit[], cutoff: number) {
  // 远端响应可能乱序到达，已撤销项不一定在队首。各数组最多只有对应档的上限条记录。
  let kept = 0;
  for (const visit of times) {
    if (!visit.cancelled && visit.at > cutoff) times[kept++] = visit;
  }
  times.length = kept;
}

function blocked(limit: number, reset: number): RateLimitResult {
  return { success: false, limit, remaining: 0, reset };
}

export class ChatQuota {
  private readonly visits = new Map<string, History>();
  private readonly overflow: History = { text: [], image: [], daily: [] };

  constructor(private readonly capacity = 8192) {}

  take(address: string, hasImage: boolean, now: number): RateLimitResult {
    return this.reserve(address, hasImage, now).result;
  }

  // 先同步预占，避免等待远端时并发超额。只有远端明确拒绝才撤销这一笔。
  reserve(address: string, hasImage: boolean, now: number) {
    const visit = { at: now, cancelled: false };
    const result = this.record(address, hasImage, visit);
    return {
      result,
      cancel: () => {
        if (!result.success || visit.cancelled) return;
        visit.cancelled = true;
        const current = this.visits.get(address);
        if (current?.daily.every((entry) => entry.cancelled))
          this.visits.delete(address);
      },
    };
  }

  private record(
    address: string,
    hasImage: boolean,
    visit: Visit,
  ): RateLimitResult {
    const now = visit.at;
    // 按最后一次计数时间排序。溢出地址共享一份保守额度，不能挤掉已有访客的记录。
    for (const [key, { daily }] of this.visits) {
      while (daily.at(-1)?.cancelled) daily.pop();
      if (daily.length && daily[daily.length - 1].at > now - DAY) break;
      this.visits.delete(key);
    }
    // 槽位释放时无法区分溢出访客，新记录必须继承未过期的共享计数。
    const history =
      this.visits.get(address) ??
      (this.visits.size >= this.capacity
        ? this.overflow
        : {
            text: [...this.overflow.text],
            image: [...this.overflow.image],
            daily: [...this.overflow.daily],
          });
    const kind = hasImage ? "image" : "text";
    const minute = history[kind];
    const daily = history.daily;
    trim(minute, now - MINUTE);
    trim(daily, now - DAY);
    // 同时触顶时以恢复更晚的窗口为准，拒绝不续期。
    const dailyFull = daily.length >= LIMIT.daily;
    const minuteFull = minute.length >= LIMIT[kind];
    if (
      dailyFull &&
      (!minuteFull || daily[0].at + DAY >= minute[0].at + MINUTE)
    )
      return blocked(LIMIT.daily, daily[0].at + DAY);
    if (minuteFull) return blocked(LIMIT[kind], minute[0].at + MINUTE);
    minute.push(visit);
    daily.push(visit);
    if (history !== this.overflow) {
      this.visits.delete(address);
      this.visits.set(address, history);
    }
    const dayRemaining = LIMIT.daily - daily.length;
    const minuteRemaining = LIMIT[kind] - minute.length;
    return dayRemaining < minuteRemaining
      ? {
          success: true,
          limit: LIMIT.daily,
          remaining: dayRemaining,
          reset: daily[0].at + DAY,
        }
      : {
          success: true,
          limit: LIMIT[kind],
          remaining: minuteRemaining,
          reset: minute[0].at + MINUTE,
        };
  }
}
