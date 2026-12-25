import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVacancyDescription, vacancyBadges } from '../features/applications/description.ts';

test('parseVacancyDescription groups structured HH-style sections and bullet lists', () => {
  const input = [
    'Ищем Go-разработчика в продуктовую команду.',
    '',
    'Обязанности',
    '- Разработка микросервисов на Go',
    '- Оптимизация PostgreSQL',
    '',
    'Требования',
    '- Опыт от 3 лет',
    '',
    'Условия',
    'Удалённая работа и ДМС.',
  ].join('\n');

  const sections = parseVacancyDescription(input);
  assert.equal(sections.length, 4);
  assert.equal(sections[0].heading, undefined);
  assert.deepEqual(sections[0].blocks, [{ kind: 'paragraph', text: 'Ищем Go-разработчика в продуктовую команду.' }]);
  assert.equal(sections[1].heading, 'Обязанности');
  assert.deepEqual(sections[1].blocks, [{ kind: 'list', items: ['Разработка микросервисов на Go', 'Оптимизация PostgreSQL'] }]);
  assert.equal(sections[2].heading, 'Требования');
  assert.deepEqual(sections[2].blocks, [{ kind: 'list', items: ['Опыт от 3 лет'] }]);
  assert.equal(sections[3].heading, 'Условия');
  assert.deepEqual(sections[3].blocks, [{ kind: 'paragraph', text: 'Удалённая работа и ДМС.' }]);
});

test('parseVacancyDescription splits legacy flattened single-line descriptions by known headings', () => {
  const legacy = 'Мы развиваем платформу. Чем предстоит заниматься: • Писать API на Go • Поддерживать gRPC Требования к кандидату: Опыт с PostgreSQL Мы предлагаем: Удалённый формат и гибкий график.';
  const sections = parseVacancyDescription(legacy);
  assert.deepEqual(sections.map((s) => s.heading), [undefined, 'Обязанности', 'Требования', 'Условия']);
  assert.deepEqual(sections[1].blocks, [{ kind: 'list', items: ['Писать API на Go', 'Поддерживать gRPC'] }]);
  assert.deepEqual(sections[2].blocks, [{ kind: 'paragraph', text: 'Опыт с PostgreSQL' }]);
  assert.deepEqual(sections[3].blocks, [{ kind: 'paragraph', text: 'Удалённый формат и гибкий график.' }]);
});

test('vacancyBadges maps work_format, experience, employment, and city to labeled tones', () => {
  const badges = vacancyBadges({
    work_format: 'remote',
    experience: '3_6',
    employment: 'full',
    city: 'Москва',
  });
  assert.deepEqual(
    badges.map((b) => [b.label, b.tone]),
    [
      ['Удалённо', 'remote'],
      ['3–6 лет', 'level'],
      ['Полная занятость', 'employment'],
      ['Москва', 'city'],
    ],
  );
  assert.deepEqual(vacancyBadges({ work_format: 'unknown', city: '   ' }), []);
});
