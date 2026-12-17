import type { ResumeCompany } from '../../../generated/user/v1/user';
import { normalizeDetails } from './resume-details';

const months = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];
const duration = /^(?:\d+\s*(?:год(?:а)?|лет|г\.?)(?:\s+(?:и\s+)?)?)?(?:\d+\s*мес(?:яц(?:а|ев)?)?\.?)?$/i;
const dates =
  /^([а-яё]+)\s+(\d{4})\s*[—–−-]\s*(?:([а-яё]+)\s+(\d{4})|(?:по\s+)?(?:настоящее время|сейчас|н\.\s*в\.))(?:\s*\(([^)]+)\))?$/i;

function monthNumber(year: string, name: string) {
  const index = months.findIndex((month) => month.toLowerCase() === name.toLowerCase());
  return index < 0 ? NaN : Number(year) * 12 + index;
}

function currentMonth(now: Date) {
  return now.getFullYear() * 12 + now.getMonth();
}

function monthInput(value: number) {
  return Math.floor(value / 12) + '-' + String((value % 12) + 1).padStart(2, '0');
}

const level =
  /^(?:(?:базовый|начальный|средний|продвинутый|высокий|экспертный) уровень|без уровня|уровень не указан|указать уровни|навыки без уровня|редактировать)\s*:?$/i;

function skillNames(text: string) {
  const names = new Map<string, string>();
  for (const value of text.split(/[\n,;·•]+/)) {
    const name = value.trim().replace(/\s+/g, ' ');
    const key = name.toLowerCase();
    if (name && !level.test(name) && !names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}

// Parse only recognized HH layouts and the former web editor's text format.
// An ambiguous block is retained for manual correction, never silently discarded.
function work(body: string): ResumeCompany[] | undefined {
  const lines = body.trimEnd().split('\n');
  const companies: ResumeCompany[] = [];
  let last: ResumeCompany['roles'][number] | undefined;
  let offset = 0;
  const duties = (until: number) =>
    lines
      .slice(offset, until)
      .map((s) => s.replace(/^\t/, ''))
      .join('\n')
      .trim();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('\t')) continue;
    const match = dates.exec(lines[i].trim());
    if (!match) continue;
    const [, from, year, to, endYear, length] = match;
    const start = monthNumber(year, from);
    const end = to ? monthNumber(endYear, to) : currentMonth(new Date());
    if (!(start <= end) || end > currentMonth(new Date()) || (length && !duration.test(length))) return;
    const position = lines[i - 1]?.trim();
    if (!position || position.length > 200 || /^[-•]/.test(lines[i - 1])) return;
    const span = lines[i - 2]?.trim();
    const newCompany = span && duration.test(span);
    const boundary = i - (newCompany ? 3 : 1);
    if (boundary < offset || (!last && boundary !== 0)) return;
    if (last) last.description = duties(boundary);
    if (newCompany) {
      const name = lines[boundary].trim();
      if (!name || name.length > 250) return;
      companies.push({ name, roles: [] });
    }
    const company = companies.at(-1);
    if (!company) return;
    last = { position, start: monthInput(start), end: to ? monthInput(end) : undefined, description: '' };
    company.roles.push(last);
    offset = i + 1;
  }
  if (!last) return;
  last.description = duties(lines.length);
  return companies;
}

export function importResume(text: string | null, fromHh = true) {
  const normalized = (text ?? '').replace(/\r\n?/g, '\n');
  const cleaned = fromHh
    ? normalized
        .split('\n')
        .filter((line) => !/^(?:развернуть|свернуть|показать ещё)$/i.test(line.trim()))
        .join('\n')
    : normalized;
  const parts = cleaned.split(/^(Опыт работы|Навыки|О себе|Образование)\n/gm);
  const companies: ResumeCompany[] = [];
  const about = [parts[0].trim()];
  const skills: string[] = [];
  const education: string[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const section = parts[i];
    const body = parts[i + 1].trimEnd();
    if (section === 'Опыт работы') {
      const entries = work(body);
      if (entries) companies.push(...entries);
      else about.push(section + '\n' + body);
    } else if (section === 'Навыки') {
      for (const name of skillNames(body)) {
        if (name.length > 250) about.push(name);
        else skills.push(name);
      }
    } else if (section === 'Образование') education.push(body.trim());
    else about.push(body.trim());
  }
  return {
    about: about.filter(Boolean).join('\n\n') || null,
    details: normalizeDetails({ companies, skills, education: education.join('\n\n') }),
  };
}
