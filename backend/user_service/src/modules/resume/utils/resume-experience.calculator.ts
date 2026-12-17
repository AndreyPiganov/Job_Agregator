import type { WorkExperiencePeriod } from '../interfaces/resume.interfaces';

const month = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();

// Inclusive calendar months. Concurrent roles count once, gaps never count.
export function calculateExperienceMonths(experiences: readonly WorkExperiencePeriod[], now = new Date()) {
  let last = -Infinity;
  let total = 0;
  for (const job of [...experiences].sort((a, b) => +a.startedAt - +b.startedAt)) {
    const end = month(job.endedAt ?? now);
    total += Math.max(0, end - Math.max(month(job.startedAt), last + 1) + 1);
    last = Math.max(last, end);
  }
  return total;
}
