import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import { importResume } from './utils/import-resume';
import { experienceMonths, writeDetails } from './utils/resume-details';

// One-off, idempotent conversion. Dry run by default. Never log resume text.
async function backfill(apply: boolean) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const db = new PrismaClient({ adapter: new PrismaPg(process.env.DATABASE_URL, { schema: 'user' }) });
  const counts = { scanned: 0, updated: 0, companies: 0, roles: 0, skills: 0, unrecognized: 0 };
  let after: string | undefined;
  try {
    for (;;) {
      const rows = await db.resume.findMany({
        where: {
          structured: false,
          id: after ? { gt: after } : undefined,
          OR: [
            { source: 'hh' },
            { source: 'manual', about: { startsWith: 'Опыт работы\n' } },
            { source: 'manual', about: { startsWith: 'Навыки\n' } },
            { source: 'manual', about: { startsWith: 'О себе\n' } },
            { source: 'manual', about: { startsWith: 'Образование\n' } },
          ],
        },
        select: {
          id: true,
          userId: true,
          source: true,
          updatedAt: true,
          about: true,
          workExperiences: { select: { workExperience: { select: { startedAt: true, endedAt: true } } } },
        },
        orderBy: { id: 'asc' },
        take: 50,
      });
      if (!rows.length) break;
      for (const row of rows) {
        after = row.id;
        counts.scanned++;
        const { about, details } = importResume(row.about, row.source === 'hh');
        if (row.about?.startsWith('Опыт работы\n') && !details.companies.length) {
          counts.unrecognized++;
          continue;
        }
        counts.companies += details.companies.length;
        counts.roles += details.companies.reduce((n, c) => n + c.roles.length, 0);
        counts.skills += details.tags.length;
        if (!apply) continue;
        const linked = row.workExperiences.map((entry) => entry.workExperience);
        await db.resume.update({
          where: {
            id: row.id,
            userId: row.userId,
            source: row.source,
            structured: false,
            updatedAt: row.updatedAt,
            about: row.about,
          },
          data: {
            about,
            ...writeDetails(details),
            totalExperienceMonths: experienceMonths(details, linked),
            updatedAt: row.updatedAt,
          },
        });
        counts.updated++;
      }
    }
    console.log(counts);
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  backfill(process.argv.includes('--apply')).catch((error) => {
    console.error('Resume migration failed', error.code ?? error.name);
    process.exitCode = 1;
  });
}
