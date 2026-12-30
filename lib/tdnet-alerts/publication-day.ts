// 日付フィルタ (JST日付 → UTC範囲変換)
export const jstDateToUtcRange = (dateStr: string): { gte: string; lt: string } => {
  const [y, m, d] = dateStr.split("-").map(Number);
  const startUtc = new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - 9 * 60 * 60 * 1000);
  const endUtc   = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
  return { gte: startUtc.toISOString(), lt: endUtc.toISOString() };
};
