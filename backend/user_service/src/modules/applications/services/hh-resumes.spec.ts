import { ApplicationIntegrations } from '../clients/application-integrations';
import { ApplicationRepository } from '../repositories/application.repository';
import { sealSession } from '../utils/application-policy';
import { ApplicationService } from './application.service';

const row = { id: 'hh-demo-01', title: 'Engineer', views: 4, invitations: 0, description: 'Node.js' };

describe('HH resume synchronization', () => {
  const request = jest.fn();
  const client = new ApplicationIntegrations();
  const oldFetch = global.fetch;
  const oldKey = process.env.HH_SESSION_KEY;
  const oldUrl = process.env.HH_BROWSER_URL;
  beforeAll(() => {
    process.env.HH_SESSION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.HH_BROWSER_URL = 'http://localhost:3080/';
    global.fetch = request;
  });
  afterAll(() => {
    global.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.HH_SESSION_KEY;
    else process.env.HH_SESSION_KEY = oldKey;
    if (oldUrl === undefined) delete process.env.HH_BROWSER_URL;
    else process.env.HH_BROWSER_URL = oldUrl;
  });

  it('deduplicates IDs and builds links from IDs only', async () => {
    request.mockResolvedValueOnce(Response.json({ complete: true, resumes: [row, { ...row, url: 'https://other.invalid' }] }));
    expect(await client.resumes('fixture')).toEqual([{ ...row, url: 'https://hh.ru/resume/hh-demo-01', hasDetails: false }]);
  });

  it('rejects errors, incomplete results, or a single malformed card without saving any changes', async () => {
    const settings = { hhSession: sealSession('owner', 'fixture'), hhResumeIds: [row.id] };
    const repo = { settings: jest.fn().mockResolvedValue(settings), syncHhResumes: jest.fn() };
    const service = new ApplicationService(repo as unknown as ApplicationRepository, client);
    for (const response of [
      new Response(null, { status: 502 }),
      Response.json({ resumes: [] }),
      Response.json({ complete: true, resumes: [row, { ...row, id: '!' }] }),
    ]) {
      request.mockResolvedValueOnce(response);
      await expect(service.resyncHh('owner')).rejects.toMatchObject({ kind: 'failed_precondition' });
    }
    expect(repo.syncHhResumes).not.toHaveBeenCalled();
  });

  it('keeps the existing selection, rejects a stale session and pauses on removal', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      applicationSettings: {
        findUnique: jest.fn().mockResolvedValue({ hhSession: 'current', hhResumeId: row.id }),
        update: jest.fn(),
      },
      resume: { upsert: jest.fn(), findMany: jest.fn().mockResolvedValue([{ hhResumeId: row.id }]) },
      applicationVacancy: { updateMany: jest.fn() },
    };
    const repo = new ApplicationRepository({
      $transaction: (action: (db: typeof tx) => Promise<boolean>) => action(tx),
    } as unknown as ConstructorParameters<typeof ApplicationRepository>[0]);
    request.mockResolvedValueOnce(Response.json({ complete: true, resumes: [row, { ...row, id: 'hh-demo-02' }] }));
    const rows = await client.resumes('fixture');
    expect(await repo.syncHhResumes('owner', 'old', rows)).toBe(false);
    expect(tx.resume.upsert).not.toHaveBeenCalled();
    expect(await repo.syncHhResumes('owner', 'current', rows)).toBe(true);
    expect(tx.applicationSettings.update).toHaveBeenLastCalledWith({
      where: { userId: 'owner' }, data: { hhResumeIds: [row.id, 'hh-demo-02'] },
    });
    expect(tx.resume.upsert.mock.calls[0][0].create).toMatchObject({ userId: 'owner', visibility: 'PRIVATE', source: 'hh' });
    const partial = { ...rows[0], hasDetails: true, description: 'Навыки\nTypeScript' };
    await repo.syncHhResumes('owner', 'current', [partial]);
    expect(tx.resume.upsert.mock.lastCall[0].update.about).toBeUndefined();
    const full = { ...partial, description: 'Опыт работы\nEngineer\n\nНавыки\nTypeScript' };
    await repo.syncHhResumes('owner', 'current', [full]);
    // An unrecognized role must not erase a previously complete history.
    expect(tx.resume.upsert.mock.lastCall[0].update.companies).toBeUndefined();
    await repo.syncHhResumes('owner', 'current', [{
      ...full, description: 'Опыт работы\nExample\n1 месяц\nEngineer\nМарт 2024 — Март 2024\nAPI\nРазвернуть\n\nНавыки\nTypeScript',
    }]);
    expect(tx.resume.upsert.mock.lastCall[0].update).toMatchObject({
      about: null, structured: true, totalExperienceMonths: 1,
      companies: { deleteMany: {}, create: [{ name: 'Example', roles: { create: [{ position: 'Engineer', description: 'API' }] } }] },
      tags: { deleteMany: {}, create: [{ name: 'TypeScript' }] },
    });
    await repo.syncHhResumes('owner', 'current', []);
    expect(tx.applicationSettings.update).toHaveBeenLastCalledWith({
      where: { userId: 'owner' }, data: { hhResumeIds: [], hhResumeId: null, mode: 'draft' },
    });
    expect(tx.applicationVacancy.updateMany).toHaveBeenCalledTimes(1);
  });
});
