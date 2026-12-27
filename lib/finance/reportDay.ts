const zone = "Asia/Jakarta";
const DAY_MS = 86_400_000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export function reportDate(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function reportDay(date: unknown): { gte: Date; lt: Date } | null {
  if (typeof date !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const midnight = new Date(date + "T00:00:00.000Z");
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  const gte = new Date(date + "T00:00:00+07:00");
  return { gte, lt: new Date(gte.getTime() + DAY_MS) };
}

/** Returns the half-open WIB range for a calendar day, month, or year. */
export function reportPeriod(value: unknown): ReturnType<typeof reportDay> {
  if (typeof value !== "string") {
    return null;
  }
  if (!/^(?!0000)\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(value)) {
    return reportDay(value);
  }
  const firstDay = value.length === 4 ? `${value}-01-01` : `${value}-01`;
  const start = reportDay(firstDay);
  if (!start) {
    return null;
  }
  const next = new Date(start.gte.getTime() + WIB_OFFSET_MS);
  next.setUTCMonth(next.getUTCMonth() + (value.length === 4 ? 12 : 1));
  return { gte: start.gte, lt: new Date(next.getTime() - WIB_OFFSET_MS) };
}

interface CashMovement {
  date: string;
  inflow: number;
  outflow: number;
}

interface CashFlowPoint {
  date: string;
  Pendapatan: number;
  Pengeluaran: number;
}

/** Groups cash movements by WIB date, or by month for a yearly report. */
export function buildCashFlowSeries(period: string, movements: CashMovement[]): CashFlowPoint[] {
  const range = reportPeriod(period);
  if (!range) {
    return [];
  }
  const yearly = period.length === 4;
  const points = new Map<string, CashFlowPoint>();
  for (let cursor = range.gte.getTime(); cursor < range.lt.getTime(); cursor += DAY_MS) {
    const date = new Date(cursor + WIB_OFFSET_MS).toISOString().slice(0, 10);
    const key = yearly ? date.slice(0, 7) : date;
    if (!points.has(key)) {
      points.set(key, {
        date: yearly ? date.slice(5, 7) : date.slice(8, 10),
        Pendapatan: 0,
        Pengeluaran: 0,
      });
    }
  }
  for (const movement of movements) {
    const timestamp = new Date(movement.date);
    if (!(timestamp >= range.gte && timestamp < range.lt)) {
      continue;
    }
    const key = new Date(timestamp.getTime() + WIB_OFFSET_MS)
      .toISOString()
      .slice(0, yearly ? 7 : 10);
    const point = points.get(key);
    if (point) {
      point.Pendapatan += movement.inflow;
      point.Pengeluaran += movement.outflow;
    }
  }
  return [...points.values()];
}
