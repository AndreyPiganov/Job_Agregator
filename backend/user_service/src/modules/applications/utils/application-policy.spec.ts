import { dispatchFingerprint, hasResumeExperience, filterReason, hhVacancyUrl, moscowDayStart, openSession, sealSession } from './application-policy';

describe('application policy', () => {
  it('accepts and normalizes only direct HTTPS vacancy links on HH', () => {
    expect(hhVacancyUrl('https://spb.hh.ru/vacancy/123?utm_source=mail')).toEqual({
      id: '123',
      url: 'https://hh.ru/vacancy/123',
    });
    expect(hhVacancyUrl('https://hh.ru.example.com/vacancy/123')).toBeUndefined();
    expect(hhVacancyUrl('https://user@hh.ru/vacancy/123')).toBeUndefined();
  });

  it('does not auto-qualify incomplete mail or unknown salary under a salary filter', () => {
    const settings = { tracks: ['node'], minimumSalary: 110_000, remoteOnly: true };
    const vacancy = {
      title: 'Node.js backend',
      description: 'NestJS. '.repeat(14),
      salaryMax: null,
      workFormat: 'remote',
    };
    expect(filterReason(settings, { ...vacancy, description: '' })).toContain('описание');
    expect(filterReason(settings, vacancy)).toContain('Зарплата');
    expect(filterReason(settings, { ...vacancy, salaryMax: 120_000 })).toBe('');
  });

  const resume = {
    id: 'resume-a', title: 'Backend', about: ' ', totalExperienceMonths: 12, skills: [],
    workExperiences: [{ workExperience: { position: 'Developer', description: 'API' } }],
  };

  it('accepts structured experience or text and rejects empty resumes', () => {
    expect(hasResumeExperience(resume)).toBe(true);
    expect(hasResumeExperience({ about: 'Developer', workExperiences: [] })).toBe(true);
    expect(hasResumeExperience({ about: '  ', workExperiences: [] })).toBe(false);
  });

  it('invalidates an automatic letter when its local resume, HH resume or facts change', () => {
    const original = dispatchFingerprint(resume, 'hh-a');
    expect(dispatchFingerprint({ ...resume }, 'hh-a')).toBe(original);
    expect(dispatchFingerprint({ ...resume, id: 'resume-b' }, 'hh-a')).not.toBe(original);
    expect(dispatchFingerprint(resume, 'hh-b')).not.toBe(original);
    expect(dispatchFingerprint({ ...resume, workExperiences: [] }, 'hh-a')).not.toBe(original);
  });

  it('uses the Moscow calendar day for dispatch limits', () => {
    expect(moscowDayStart(new Date('2026-12-08T22:00:00Z')).toISOString()).toBe('2026-12-08T21:00:00.000Z');
  });

  it('binds authenticated session ciphertext to its owner', () => {
    const old = process.env.HH_SESSION_KEY;
    process.env.HH_SESSION_KEY = Buffer.alloc(32, 5).toString('base64');
    try {
      const sealed = sealSession('owner', 'example HH session');
      expect(sealed).not.toContain('example HH session');
      expect(openSession('owner', sealed)).toBe('example HH session');
      expect(() => openSession('other', sealed)).toThrow();
    } finally {
      if (old === undefined) delete process.env.HH_SESSION_KEY;
      else process.env.HH_SESSION_KEY = old;
    }
  });
});
