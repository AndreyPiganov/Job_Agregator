import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const tracks = ['node', 'go', 'devops'];
export const telegramEvents = ['draft', 'applied', 'attention', 'invitation'];
export const modes = ['draft', 'manual', 'auto'];
export const workFormats = ['unknown', 'remote', 'hybrid', 'office'];
export const editable = ['new', 'draft', 'review', 'failed'];

type AnalysisResume = {
  id: string;
  title: string;
  about: string | null;
  totalExperienceMonths: number;
  workExperiences: { workExperience: { position: string; description: string | null } }[];
  skills: { skill: { name: string } }[];
};

export function hasResumeExperience(resume: Pick<AnalysisResume, 'about' | 'workExperiences'>) {
  return Boolean(resume.about?.trim() || resume.workExperiences.length);
}

export function resumeFacts(resume: AnalysisResume) {
  return {
    title: resume.title,
    about: resume.about,
    months: resume.totalExperienceMonths,
    experience: resume.workExperiences.map(({ workExperience }) => ({
      position: workExperience.position,
      description: workExperience.description,
    })),
    skills: resume.skills.map(({ skill }) => skill.name),
  };
}

export function dispatchFingerprint(resume: AnalysisResume, hhResumeId: string | null) {
  return hashCode(JSON.stringify([resume.id, hhResumeId, resumeFacts(resume)]));
}

/*
 * Нормализует ссылку на карточку резюме hh.ru в его публичный хэш-identifier.
 * hh отдаёт разные формы ссылок (`/resume/<id>`, `/resume/<id>/edit/...`,
 * `/applicant/resumes/<id>/edit/...`, `/resume/<id>/similar/...`), а карточка
 * на странице профиля может вести на редактор или на саму карточку.
 */
export function hhResumeUrl(value: string) {
  try {
    const url = new URL(value);
    if (!/^\/resume\/(?:[a-z0-9_-]{8,100})(?:\/.*)?$/i.test(url.pathname)) return undefined;
    const id = /^\/resume\/([a-z0-9_-]{8,100})/.exec(url.pathname)?.[1];
    if (!id) return undefined;
    return { id, url: `https://hh.ru/resume/${id}` };
  } catch {
    return undefined;
  }
}

export function hhVacancyUrl(value: string) {
  try {
    const url = new URL(value);
    const id = /^\/vacancy\/([1-9]\d{0,14})\/?$/.exec(url.pathname)?.[1];
    if (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      id &&
      /^(?:[a-z0-9-]+\.)?hh\.ru$/.test(url.hostname)
    ) {
      return { id, url: `https://hh.ru/vacancy/${id}` };
    }
  } catch {
    // The caller handles invalid vacancy URLs.
  }
}

export function pairingCode() {
  return randomBytes(24).toString('base64url');
}

export function hashCode(code: string) {
  return createHash('sha256').update(code).digest('hex');
}

function sessionKey(): Buffer {
  const key = Buffer.from(process.env.HH_SESSION_KEY ?? '', 'base64');
  if (key.length !== 32) throw new Error('HH_SESSION_KEY must encode 32 random bytes');
  return key;
}

export function sealSession(userId: string, value: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sessionKey(), nonce);
  cipher.setAAD(Buffer.from(userId));
  const payload = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), payload]).toString('base64');
}

export function openSession(userId: string, value: string) {
  const input = Buffer.from(value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', sessionKey(), input.subarray(0, 12));
  cipher.setAAD(Buffer.from(userId));
  cipher.setAuthTag(input.subarray(12, 28));
  return Buffer.concat([cipher.update(input.subarray(28)), cipher.final()]).toString('utf8');
}

const keywords: Record<string, RegExp> = {
  node: /node(?:\.js|js)|nestjs|nest\.js|express\.js/i,
  go: /\b(?:golang|go)\b/i,
  devops: /\b(?:devops|sre)\b/i,
};

export function filterReason(
  settings: { tracks: string[]; minimumSalary: number; remoteOnly: boolean },
  vacancy: { title: string; description: string; salaryMax: number | null; workFormat: string },
): string {
  if (vacancy.description.trim().length < 100) return 'Нужно полное описание вакансии.';
  if (
    settings.tracks.length &&
    !settings.tracks.some((track) => keywords[track]?.test(vacancy.title + ' ' + vacancy.description))
  ) {
    return 'Вакансия вне выбранных направлений.';
  }
  if (settings.minimumSalary && (vacancy.salaryMax ?? 0) < settings.minimumSalary) {
    return 'Зарплата неизвестна или ниже заданной.';
  }
  if (settings.remoteOnly && vacancy.workFormat !== 'remote') {
    return 'Удалённый формат не подтверждён.';
  }
  return '';
}

export function moscowDayStart(now: Date) {
  const offset = 3 * 60 * 60_000;
  const day = 24 * 60 * 60_000;
  return new Date(Math.floor((now.getTime() + offset) / day) * day - offset);
}
