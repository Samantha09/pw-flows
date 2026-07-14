/** E2E 用：与列表展示对齐的本地时间字符串 */
export type RecordedSendTime = {
    /** 发送瞬间 */
    at: Date;
    /** 告警「最近」比对：精确到分钟 YYYY-MM-DD HH:mm */
    minuteKey: string;
    /** 审计请求时间比对：精确到秒 YYYY-MM-DD HH:mm:ss */
    secondKey: string;
};

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 格式化为 YYYY-MM-DD HH:mm:ss（本地时区） */
export function formatLocalDateTime(date: Date): string {
    const y = date.getFullYear();
    const m = pad2(date.getMonth() + 1);
    const d = pad2(date.getDate());
    const h = pad2(date.getHours());
    const min = pad2(date.getMinutes());
    const s = pad2(date.getSeconds());
    return `${y}-${m}-${d} ${h}:${min}:${s}`;
}

export function recordSendTime(at: Date = new Date()): RecordedSendTime {
    const secondKey = formatLocalDateTime(at);
    return {
        at,
        minuteKey: secondKey.slice(0, 16),
        secondKey,
    };
}

/** 从告警列表「发生时间」单元格解析「最近：」后的展示时间 */
export function parseLatestAlarmDisplayTime(cellText: string): string | null {
    const match = cellText.match(/最近[：:]\s*([^\n]+)/);
    const raw = match?.[1]?.trim();
    if (!raw || raw === '-') {
        return null;
    }
    return raw;
}

/** 展示时间归一化到分钟键，用于与发送时间比对 */
export function toMinuteKey(displayTime: string): string {
    const normalized = displayTime.trim().replace(/\//g, '-');
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(normalized)) {
        return normalized.slice(0, 16);
    }
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized)) {
        return normalized;
    }
    return normalized.slice(0, 16);
}

/** 将告警「最近」展示时间写回为审计列表用的秒级时间 */
export function latestDisplayToSecondKey(latestDisplay: string): string {
    const normalized = latestDisplay.trim().replace(/\//g, '-');
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized)) {
        return `${normalized}:00`;
    }
    return normalized;
}

export function parseLocalDateTime(displayTime: string): Date | null {
    const normalized = displayTime.trim().replace(/\//g, '-');
    const match = normalized.match(
        /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/
    );
    if (!match) {
        return null;
    }
    const [, year, month, day, hour, minute, second = '0'] = match;
    return new Date(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        Number(second)
    );
}
