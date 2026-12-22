/** Average and a score for sorting. A listing with one five-star review must not outrank one with two hundred four-and-a-half star reviews, so the score is pulled toward the middle until there are enough reviews. */
export function ratingSummary(sum, count, { prior = 3.5, weight = 3 } = {}) {
  const n = Math.max(Number(count) || 0, 0); const total = Math.max(Number(sum) || 0, 0);
  return { count: n, average: n ? Math.round((total / n) * 10) / 10 : null, score: Math.round(((total + prior * weight) / (n + weight)) * 1000) / 1000 };
}
