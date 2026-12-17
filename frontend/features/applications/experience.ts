import type { Resume, ResumeDetails } from './types';

const months = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const duration = /^(?:\d+\s*(?:год(?:а)?|лет|г\.?)(?:\s+(?:и\s+)?)?)?(?:\d+\s*мес(?:яц(?:а|ев)?)?\.?)?$/i;
const dates = /^([а-яё]+)\s+(\d{4})\s*[—–−-]\s*(?:([а-яё]+)\s+(\d{4})|(?:по\s+)?(?:настоящее время|сейчас|н\.\s*в\.))(?:\s*\(([^)]+)\))?$/i;

type Period = { start: number; end: number };
type Role = Period & { current?: boolean; position: string; period: string; description: string };
type Company = { name: string; roles: Role[] };
export type History = { companies: Company[]; total: string };

function plural(n: number, forms: string[]) {
  const last = n % 10;
  const index = n % 100 >= 11 && n % 100 <= 14 ? 2 : last === 1 ? 0 : last >= 2 && last <= 4 ? 1 : 2;
  return n + ' ' + forms[index];
}

// Both ends are calendar months. A month spent in parallel roles only counts once.
export function tenure(periods: Period[]) {
  let count = 0;
  let last = -1;
  for (const { start, end } of [...periods].sort((a,b) => a.start - b.start)) {
    count += Math.max(0, end - Math.max(start, last + 1) + 1);
    last = Math.max(last, end);
  }
  const years = Math.floor(count / 12);
  const rest = count % 12;
  return [years && plural(years, ['год','года','лет']), rest && plural(rest, ['месяц','месяца','месяцев'])]
    .filter(Boolean).join(' и ');
}

function monthNumber(year: string, name: string) {
  const index = months.findIndex((month) => month.toLowerCase() === name.toLowerCase());
  return index < 0 ? NaN : Number(year) * 12 + index;
}

function currentMonth(now: Date) {
  return now.getFullYear() * 12 + now.getMonth();
}

function history(companies: Company[]): History {
  return { companies, total: tenure(companies.flatMap((company) => company.roles)) };
}

// HH exports company / duration / role / period. A promotion may omit the first two lines.
// If the boundaries are uncertain, let the caller show the complete original text.
export function importedHistory(text: string, now = new Date()): History | undefined {
  const lines = text.replace(/\r\n?/g, '\n').replace(/^\n+/, '').trimEnd().split('\n');
  const companies: Company[] = [];
  let role: Role | undefined;
  let bodyStart = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('\t')) continue;
    const match = dates.exec(lines[i].trim());
    if (!match) continue;
    const [, from, year, to, endYear, length] = match;
    const start = monthNumber(year, from);
    const end = to ? monthNumber(endYear, to) : currentMonth(now);
    if (!(start <= end) || (length && !duration.test(length))) return;

    const position = lines[i-1]?.trim();
    if (!position || position.length > 200 || /^[-•]/.test(lines[i-1])) return;
    const span = lines[i-2]?.trim();
    const newCompany = span && duration.test(span);
    const boundary = i - (newCompany ? 3 : 1);
    if (boundary < bodyStart || (!role && boundary !== 0)) return;
    if (role) role.description = description(lines.slice(bodyStart, boundary));
    if (newCompany) {
      const name = lines[boundary].trim();
      if (!name || name.length > 250) return;
      companies.push({ name, roles: [] });
    }
    const company = companies.at(-1);
    if (!company) return;
    role = { start, end, current: !to, position, period: lines[i].split('(')[0].trim(), description: '' };
    company.roles.push(role);
    bodyStart = i + 1;
  }
  if (!role) return;
  role.description = description(lines.slice(bodyStart));
  return history(companies);
}

function description(lines: string[]) {
  return lines.filter((line) => !/^развернуть$/i.test(line.trim())).map((line) => line.replace(/^\t/, '')).join('\n').trim();
}

function isoMonth(value: string) {
  const parts = /^(\d{4})-(0[1-9]|1[0-2])(?:-|$)/.exec(value);
  return parts ? Number(parts[1]) * 12 + Number(parts[2]) - 1 : NaN;
}

function label(value: number) {
  return months[value % 12] + ' ' + Math.floor(value / 12);
}

export function localHistory(jobs: Resume['work_experiences'], now = new Date()): History | undefined {
  if (!jobs?.length) return;
  const companies = new Map<string, Company>();
  for (const job of [...jobs].sort((a,b) => b.started_at.localeCompare(a.started_at))) {
    const start = isoMonth(job.started_at);
    const end = job.ended_at ? isoMonth(job.ended_at) : currentMonth(now);
    if (!(start <= end)) return;
    const name = [job.company_name, job.city].filter(Boolean).join(' · ');
    const company = companies.get(name) ?? { name, roles: [] as Role[] };
    company.roles.push({
      start, end, position: job.position, description: job.description ?? '',
      period: label(start) + ' — ' + (job.ended_at ? label(end) : 'по настоящее время'),
    });
    companies.set(name, company);
  }
  return history([...companies.values()]);
}

export function splitResume(text: string) {
  return text.replace(/\r\n/g, '\n').split(/^(Опыт работы|Навыки|О себе|Образование)\n/gm)
    .map((part) => part.replace(/^\t(?=(?:Опыт работы|Навыки|О себе|Образование)$)/gm, ''));
}

export function experienceSummary(text: string, jobs?: Resume['work_experiences']) {
  const linked = localHistory(jobs);
  const parts = splitResume(text);
  const index = parts.findIndex((part, i) => i % 2 && part === 'Опыт работы');
  const typed = index < 0 ? undefined : importedHistory(parts[index+1]);
  return tenure([...(linked?.companies ?? []), ...(typed?.companies ?? [])].flatMap((c) => c.roles)) || undefined;
}

export type RoleDraft = { position: string; start: string; end: string; current: boolean; description: string };
export type CompanyDraft = { name: string; roles: RoleDraft[] };
export type ResumeDraft = { companies: CompanyDraft[]; skills: string[]; about: string; education: string };

const level = /^(?:(?:базовый|начальный|средний|продвинутый|высокий|экспертный) уровень|без уровня|уровень не указан|указать уровни|навыки без уровня|редактировать)\s*:?$/i;

export function skillNames(text: string) {
  const names = new Map<string, string>();
  for (const value of text.split(/[\n,;·•]+/)) {
    const name = value.trim().replace(/\s+/g, ' ');
    const key = name.toLowerCase();
    if (name && !level.test(name) && !names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}

function monthInput(value: number) {
  return Math.floor(value / 12) + '-' + String(value % 12 + 1).padStart(2, '0');
}

export function thisMonth() {
  return monthInput(currentMonth(new Date()));
}

export function readDraft(text: string, details?: ResumeDetails): ResumeDraft {
  if (details) return {
    about: text,
    education: details.education ?? '',
    skills: [...(details.skills ?? [])],
    companies: (details.companies ?? []).map((c) => ({
      name: c.name, roles: c.roles.map((role) => ({
        position: role.position, description: role.description ?? '',
        start: role.start, end: role.end ?? '', current: !role.end,
      })),
    })),
  };
  const parts = splitResume(text);
  const draft: ResumeDraft = { companies: [], skills: [], about: parts[0].trim(), education: '' };
  for (let i = 1; i < parts.length; i += 2) {
    const heading = parts[i];
    const body = parts[i + 1].trimEnd();
    if (heading === 'Навыки') {
      draft.skills = skillNames([...draft.skills, body].join('\n'));
    } else if (heading === 'Образование') {
      draft.education = [draft.education, body].filter(Boolean).join('\n\n');
    } else {
      const history = heading === 'Опыт работы' && importedHistory(body);
      if (history) {
        for (const company of history.companies) {
          draft.companies.push({ name: company.name, roles: company.roles.map((role) => ({
            position: role.position, description: role.description, current: !!role.current,
            start: monthInput(role.start), end: role.current ? '' : monthInput(role.end),
          })) });
        }
      } else {
        // Never discard work that did not match the HH layout.
        const original = heading === 'О себе' ? body : heading + '\n' + body;
        draft.about = [draft.about, original].filter(Boolean).join('\n\n');
      }
    }
  }
  return draft;
}

export function rolePeriod(role: RoleDraft) {
  const month = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
  if (!month.test(role.start) || (!role.current && !month.test(role.end))) return;
  const start = isoMonth(role.start);
  const now = currentMonth(new Date());
  const end = role.current ? now : isoMonth(role.end);
  return start <= end && end <= now ? { start, end } : undefined;
}


export type ResumePayload = {about: string; details: ResumeDetails};

export function writeDraft(draft: ResumeDraft): ResumePayload | undefined {
  const companies: ResumeDetails['companies'] = [];
  for (const company of draft.companies) {
    if (!company.name.trim() || !company.roles.length) return;
    const roles: ResumeDetails['companies'][number]['roles'] = [];
    for (const role of company.roles) {
      if (!role.position.trim() || !rolePeriod(role)) return;
      roles.push({
        position: role.position.trim(), start: role.start, end: role.current ? undefined : role.end,
        description: role.description.trim(),
      });
    }
    companies.push({ name: company.name.trim(), roles });
  }
  return {about: draft.about.trim(), details: {companies, skills: draft.skills, education: draft.education.trim()}};
}

export function structuredHistory(details: ResumeDetails): History | undefined {
  if (!details.companies?.length) return;
  return history(details.companies.map((company) => ({
    name: company.name,
    roles: company.roles.map((role) => {
      const start = isoMonth(role.start);
      const end = role.end ? isoMonth(role.end) : currentMonth(new Date());
      return {start, end, position: role.position, description: role.description,
        period: label(start) + ' — ' + (role.end ? label(end) : 'по настоящее время')};
    }),
  })));
}

export function monthCountLabel(count: number) {
  return count ? tenure([{ start: 0, end: count - 1 }]) : '';
}
