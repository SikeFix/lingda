/** 判断项目当前是否在人工服务工作时间内（按 Asia/Shanghai 时区） */
export function checkBusinessHours(settings: any): { online: boolean; offlineMessage: string } {
  const defaultOffline =
    "当前为非人工服务时段，您的诉求已登记，我们将在工作时间第一时间跟进处理；您也可以留下联系方式或让我们为您创建服务工单。";
  const bh = settings?.businessHours;
  if (!bh || !bh.enabled) {
    return { online: true, offlineMessage: "" };
  }

  const offlineMessage = String(bh.offlineMessage || "").trim() || defaultOffline;
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const day = dayMap[parts.weekday] ?? now.getDay();
  const hhmm = `${parts.hour === "24" ? "00" : parts.hour}:${parts.minute}`;

  const days: number[] = Array.isArray(bh.days) && bh.days.length ? bh.days.map(Number) : [1, 2, 3, 4, 5];
  const start = String(bh.start || "09:00");
  const end = String(bh.end || "18:00");

  const inDay = days.includes(day);
  const inTime = start <= end ? hhmm >= start && hhmm <= end : hhmm >= start || hhmm <= end;
  return { online: inDay && inTime, offlineMessage };
}
