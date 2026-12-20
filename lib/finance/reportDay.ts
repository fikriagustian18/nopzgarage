const zone = "Asia/Jakarta";

export function reportDate(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function reportDay(date: unknown): { gte: Date; lt: Date } | null {
  if (typeof date !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const midnight = new Date(date + "T00:00:00.000Z");
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date) return null;
  const gte = new Date(date + "T00:00:00+07:00");
  return { gte, lt: new Date(gte.getTime() + 86_400_000) };
}
