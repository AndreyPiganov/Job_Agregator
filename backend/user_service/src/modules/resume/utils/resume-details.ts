import { UserApplicationError } from '../../../common/errors/user-application.error';
import type { ResumeDetails } from '../../../generated/user/v1/user';
import type { ResumeRecord, WorkExperiencePeriod } from '../interfaces/resume.interfaces';
import { calculateExperienceMonths } from './resume-experience.calculator';

export const detailInclude = {
  companies: { orderBy: { ordinal: 'asc' }, include: { roles: { orderBy: { ordinal: 'asc' } } } },
  tags: { orderBy: { ordinal: 'asc' } },
} as const;

export type StoredDetails = Pick<ResumeRecord, 'structured' | 'companies' | 'tags' | 'educationText'>;

function month(value: string) {
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value))
    throw UserApplicationError.invalidArgument('Укажи месяц и год работы.');
  return new Date(value + '-01T00:00:00Z');
}

function required(value: string, limit: number) {
  const name = value?.trim();
  if (!name || name.length > limit)
    throw UserApplicationError.invalidArgument('Проверь название компании, должности или навыка.');
  return name;
}

export function normalizeDetails(input: ResumeDetails, now = new Date()) {
  const companies = (input.companies ?? []).map((company, ordinal) => {
    if (!company.roles?.length) throw UserApplicationError.invalidArgument('Добавь должность в компании.');
    const roles = company.roles.map((job, index) => {
      const startedAt = month(job.start);
      const endedAt = job.end == null ? null : month(job.end);
      if (startedAt > (endedAt ?? now) || (endedAt && endedAt > now)) {
        throw UserApplicationError.invalidArgument('Проверь даты начала и окончания работы.');
      }
      return {
        ordinal: index,
        position: required(job.position, 200),
        startedAt,
        endedAt,
        description: job.description?.trim() ?? '',
      };
    });
    return { ordinal, name: required(company.name, 250), roles };
  });
  const skills = new Map<string, string>();
  for (const value of input.skills ?? []) {
    const name = required(value, 250).replace(/\s+/g, ' ');
    if (!skills.has(name.toLowerCase())) skills.set(name.toLowerCase(), name);
  }
  const tags = [...skills.values()].map((name, ordinal) => ({ ordinal, name }));
  return { companies, tags, educationText: input.education?.trim() || null };
}

export type DetailsData = ReturnType<typeof normalizeDetails>;

export function experienceMonths(
  details: Pick<DetailsData, 'companies'> | undefined,
  linked: WorkExperiencePeriod[] = [],
) {
  return calculateExperienceMonths([...linked, ...(details?.companies.flatMap((c) => c.roles) ?? [])]);
}

// Prisma nested writes are atomic. Replacement is scoped to the parent resume.
export function writeDetails(data: DetailsData, replace = false) {
  const clear = replace ? { deleteMany: {} } : {};
  return {
    structured: true,
    educationText: data.educationText,
    companies: {
      ...clear,
      create: data.companies.map(({ roles, ...company }) => ({ ...company, roles: { create: roles } })),
    },
    tags: { ...clear, create: data.tags },
  };
}

export function readDetails(row: StoredDetails): ResumeDetails | undefined {
  if (!row.structured) return undefined;
  return {
    companies: row.companies.map(({ name, roles }) => ({
      name,
      roles: roles.map((job) => ({
        position: job.position,
        start: job.startedAt.toISOString().slice(0, 7),
        end: job.endedAt?.toISOString().slice(0, 7),
        description: job.description,
      })),
    })),
    skills: row.tags.map((tag) => tag.name),
    education: row.educationText ?? '',
  };
}
