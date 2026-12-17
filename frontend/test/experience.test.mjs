import { test } from 'node:test';
import assert from 'node:assert/strict';
import { experienceSummary, importedHistory, localHistory, readDraft, rolePeriod, skillNames, structuredHistory, tenure, writeDraft } from '../features/applications/experience.ts';

const sample = [
  'Компания А', '8 месяцев',
  'DevOps-инженер', 'Декабрь 2025 — Июль 2026 (8 месяцев)', 'Задачи первой роли',
  'QA Engineer', 'Декабрь 2025 — Июль 2026 (8 месяцев)', 'Задачи второй роли',
  'Системный аналитик', 'Декабрь 2025 — Июль 2026 (8 месяцев)', 'Сбор требований',
  'Компания Б', '1 год и 5 месяцев',
  'Стажёр', 'Июль 2024 — Ноябрь 2025 (1 год и 5 месяцев)', 'Проект',
].join('\n');

test('one company can have several roles without inflating tenure', () => {
  const { companies, total } = importedHistory(sample);
  assert.equal(total, '2 года и 1 месяц');
  assert.equal(companies.length, 2);
  assert.equal(tenure(companies[0].roles), '8 месяцев');
  assert.equal(companies[0].roles[1].position, 'QA Engineer');
  assert.equal(companies[0].roles[0].description, 'Задачи первой роли');
  assert.equal(companies[0].roles[2].description, 'Сбор требований');
  assert.equal(companies[1].roles[0].description, 'Проект');
  assert.equal(experienceSummary('Опыт работы\n' + sample + '\n\nНавыки\nGo'), total);
});

test('legacy free-form and incomplete records stay readable as plain text', () => {
  for (const body of ['Просто текст', 'Текст\n' + sample, 'Организация\nРоль\nИюнь 2024 — Июль 2024',
    'Организация\n8 месяцев\nРоль\nИюнь 2026 — Май 2025']) assert.equal(importedHistory(body), undefined);
  assert.equal(experienceSummary('О себе\n' + sample), undefined);
});

test('one month, ongoing roles, partial overlaps and gaps', () => {
  const now = new Date(2026, 5, 24);
  assert.equal(importedHistory('А\r\n1 месяц\r\nИнженер\r\nИюнь 2026 – по настоящее время', now).total, '1 месяц');
  const data = localHistory([
    {company_name:'А',position:'Инженер',started_at:'2026-03-01'},
    {company_name:'Б',position:'QA',started_at:'2026-01-10',ended_at:'2026-04-04'},
    {company_name:'Б',position:'QA',started_at:'2025-01-01',ended_at:'2025-01-15'},
  ], now);
  assert.equal(data.total, '7 месяцев');
  assert.equal(data.companies.length, 2);
  assert.equal(data.companies[0].roles[0].period, 'Март 2026 — по настоящее время');
  assert.equal(tenure([{start:0,end:22}]), '1 год и 11 месяцев');
});

test('companies, overlapping roles, skills and education survive editing a copy', () => {
  const input = 'Опыт работы\n' + sample + '\n\nНавыки\nСредний уровень\nSQL\nDocker\nО себе\nПрофиль\nОбразование\nУниверситет';
  const draft = readDraft(input);
  assert.equal(draft.companies.length, 2);
  assert.equal(draft.companies[0].roles[1].start, '2025-12');
  assert.equal(draft.companies[0].roles[1].end, '2026-07');
  assert.deepEqual(draft.skills, ['SQL','Docker']);
  assert.equal(draft.about, 'Профиль');
  assert.equal(draft.education, 'Университет');
  const updated = writeDraft(draft);
  assert.equal(structuredHistory(updated.details).total, '2 года и 1 месяц');
  assert.deepEqual(readDraft(updated.about,updated.details), draft);
  draft.companies[0].roles.splice(1, 1);
  draft.companies[0].roles[0].position = 'Инженер';
  draft.companies[1].roles[0].current = true;
  draft.companies[1].roles[0].end = '';
  draft.skills.push('C++');
  assert.deepEqual(roundTrip(draft), draft);
});

test('duties may contain dates, durations and section headings', () => {
  const draft = readDraft('Опыт работы\n' + sample);
  draft.companies[0].roles[0].description = 'План работ\nЯнварь 2020 — Февраль 2020\n\nНавыки\nGo\n2 месяца';
  draft.companies[0].roles[1].description = '';
  draft.companies[0].roles[2].description = 'Разработка\n\nРелиз';
  draft.about = 'Текст\nОбразование\nФакультет';
  assert.deepEqual(roundTrip(draft), draft);
});

test('skills keep multi-word names and punctuation, ignoring levels and duplicates', () => {
  assert.deepEqual(skillNames('Базовый уровень\nSQL, sql; Use case\nСредний уровень\nC++ · C#\nПродвинутый уровень\nNode.js • REST API\nБез уровня'),
    ['SQL', 'Use case', 'C++', 'C#', 'Node.js', 'REST API']);
  assert.deepEqual(skillNames('   ,  ; \n'), []);
  const onlySkills = readDraft('Навыки\nGit\nDocker');
  assert.deepEqual(roundTrip(onlySkills), onlySkills);
});

test('free text and unrecognized work history stay editable after adding skills', () => {
  for (const text of ['Просто текст', 'Опыт работы\nРаботал с 2019 года\n\nПоддерживал систему']) {
    const draft = readDraft(text);
    assert.equal(draft.about, text);
    draft.skills = ['Git'];
    assert.deepEqual(roundTrip(draft), draft);
  }
});

test('reject incomplete, reversed, invalid and future periods before saving', () => {
  const draft = readDraft('Опыт работы\n' + sample);
  const job = draft.companies[0].roles[0];
  for (const end of ['', '2025-11','2025-13','9999-12']) {
    job.end = end;
    assert.equal(rolePeriod(job), undefined);
    assert.equal(writeDraft(draft), undefined);
  }
  job.end = job.start;
  assert.equal(tenure([rolePeriod(job)]), '1 месяц');
  job.position = ' ';
  assert.equal(writeDraft(draft), undefined);
});

function roundTrip(draft) {
  const payload = writeDraft(draft);
  return readDraft(payload.about, JSON.parse(JSON.stringify(payload.details)));
}
