import { importResume } from './import-resume';
import { experienceMonths, normalizeDetails, writeDetails } from './resume-details';

describe('resume-owned details', () => {
  const role = { position: 'QA', start: '2022-01', end: '2022-05', description: 'API' };
  const draft = { companies: [{ name: 'A', roles: [role] }], skills: ['Go', 'go', 'REST API'], education: '' };

  it('splits HH roles and ignores control labels, not ordinary phrases', () => {
    const { about, details } = importResume(
      [
        'Опыт работы',
        'A',
        '1 год',
        'QA',
        'Январь 2022 — Май 2022',
        'Развернуть сервис',
        'Развернуть',
        'Dev',
        'Май 2022 — Декабрь 2022',
        'API',
        'Б',
        '1 месяц',
        'Стажёр',
        'Март 2021 — Март 2021',
        'UI',
        'Навыки',
        'Средний уровень',
        'Go',
        'go',
        'REST API',
        'О себе',
        'Текст',
        'Образование',
        'Вуз',
      ].join('\n'),
    );
    expect(about).toBe('Текст');
    expect(details.companies).toHaveLength(2);
    expect(details.companies[0].roles[0].description).toBe('Развернуть сервис');
    expect(details.companies[0].roles[1].position).toBe('Dev');
    expect(details.tags.map((t) => t.name)).toEqual(['Go', 'REST API']);
    expect(details.educationText).toBe('Вуз');
    expect(experienceMonths(details)).toBe(13);
  });

  it('retains ambiguous work text and explicit manual lines', () => {
    expect(importResume('Опыт работы\nКомпания без дат').about).toBe('Опыт работы\nКомпания без дат');
    expect(importResume('О себе\nРазвернуть', false).about).toBe('Развернуть');
  });

  it('handles open periods and rejects invalid periods', () => {
    const input = (start: string, end?: string) => ({
      ...draft,
      companies: [{ name: 'A', roles: [{ ...role, start, end }] }],
    });
    expect(normalizeDetails(input('2020-06')).companies[0].roles[0].endedAt).toBeNull();
    expect(() => normalizeDetails(input('2023-02', '2023-01'))).toThrow();
    expect(() => normalizeDetails(input('2023-13'))).toThrow();
    expect(() => normalizeDetails(input('9999-01'))).toThrow();
  });

  it('uses nested resume-local writes for replacement, including an explicit empty history', () => {
    const input = normalizeDetails(draft);
    const copy = writeDetails(input);
    expect(copy.companies.create[0].roles.create[0].position).toBe('QA');
    expect(copy.tags.create.map((t) => t.name)).toEqual(['Go', 'REST API']);
    const empty = writeDetails(normalizeDetails({ companies: [], skills: [], education: '' }), true);
    expect(empty.companies).toEqual({ deleteMany: {}, create: [] });
    expect(empty.tags).toEqual({ deleteMany: {}, create: [] });
  });
});
