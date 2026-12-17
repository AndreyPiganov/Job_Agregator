import { test } from 'node:test';
import assert from 'node:assert/strict';
import { experienceSummary, importedHistory, localHistory, tenure } from '../features/applications/experience.ts';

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
