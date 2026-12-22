import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@redis/client';
import { VacancyParsingService } from './vacancy-parsing.service';

jest.mock('@redis/client', () => ({ createClient: jest.fn() }));

describe('HH manual import queue', () => {
  const db = { isReady: true, on: jest.fn(), eval: jest.fn(), zCard: jest.fn().mockResolvedValue(0), mGet: jest.fn() };
  let service: VacancyParsingService;
  beforeEach(() => {
    jest.resetAllMocks();
    (createClient as jest.Mock).mockReturnValue(db);
    service = new VacancyParsingService(new ConfigService());
  });

  it('submits a public query without credentials and scopes status to its owner', async () => {
    db.eval.mockResolvedValue('ok');
    const { taskId } = await service.start('u1', 'QA', '2');
    const options = db.eval.mock.calls[0][1];
    expect(JSON.parse(options.arguments[0])).toEqual({
      ID: taskId,
      Query: 'QA',
      Area: '2',
      Fresh: true,
      Since: expect.any(Number),
    });
    expect(options.keys).toContain('hh:jobs:u1');
    db.mGet.mockResolvedValue(['u1', '{"status":"running","queued":20}', null, '1']);
    await expect(service.status('u2', taskId)).rejects.toThrow(NotFoundException);
    await expect(service.status('u1', taskId)).resolves.toMatchObject({ queued: 20 });
  });

  it('reports busy and offline instead of pretending to start work', async () => {
    db.eval.mockResolvedValueOnce('busy').mockResolvedValueOnce('offline');
    await expect(service.start('u')).rejects.toThrow(ConflictException);
    await expect(service.start('u')).rejects.toThrow(ServiceUnavailableException);
  });
});
