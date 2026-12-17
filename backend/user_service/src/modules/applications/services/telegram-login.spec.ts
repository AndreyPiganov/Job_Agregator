import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { telegramLogin, verifyTelegram } from './telegram-login';
import type { ApplicationRepository } from '../repositories/application.repository';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = [{ ...publicKey.export({ format: 'jwk' }), kid: 'k' }];
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(overrides: object = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'https://oauth.telegram.org',
    aud: '42',
    iat: now,
    exp: now + 60,
    sub: 'opaque',
    id: 123,
    ...overrides,
  };
  const input = encode({ alg: 'RS256', kid: 'k' }) + '.' + encode(claims);
  return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
}

it('uses the signed Telegram ID and rejects invalid signatures, issuer, audience and expiry', () => {
  expect(verifyTelegram(token(), keys, '42')).toBe('123');
  for (const jwt of [
    token() + 'invalid',
    token({ aud: '99' }),
    token({ exp: 1 }),
    token({ iss: 'example.org' }),
    token({ id: undefined }),
  ]) {
    expect(() => verifyTelegram(jwt, keys, '42')).toThrow();
  }
});

it('binds state to the requesting user, checks PKCE and prevents replay', async () => {
  const env = process.env;
  const settings: Record<string, unknown> = {};
  const repo = {
    settings: async () => settings,
    updateSettings: async (_: string, data: object) => Object.assign(settings, data),
    finishTelegram: jest.fn(async (hash: string, chat: string) => {
      expect(hash).toEqual(settings.telegramCodeHash);
      expect(chat).toBe('123');
      settings.telegramCodeHash = null;
      return true;
    }),
  } as unknown as ApplicationRepository;
  const network = jest.spyOn(globalThis, 'fetch');
  try {
    process.env = {
      ...env,
      TELEGRAM_OIDC_CLIENT_ID: '42',
      TELEGRAM_OIDC_CLIENT_SECRET: 'fixture',
      TELEGRAM_OIDC_REDIRECT_URI: 'https://example.test/',
      APPLICATION_TELEGRAM_TOKEN: '42:test',
    };
    const url = new URL((await telegramLogin(repo, 'owner', '', '')).url);
    const state = url.searchParams.get('state')!;
    await expect(telegramLogin(repo, 'other', state, 'code')).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
    network
      .mockImplementationOnce(async (_, init) => {
        const verifier = (init!.body as URLSearchParams).get('code_verifier')!;
        expect(createHash('sha256').update(verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
        return Response.json({ id_token: token() });
      })
      .mockResolvedValueOnce(Response.json({ keys }));
    expect((await telegramLogin(repo, 'owner', state, 'code')).connected).toBe(true);
    await expect(telegramLogin(repo, 'owner', state, 'code')).rejects.toThrow();
    expect(network).toHaveBeenCalledTimes(2);
  } finally {
    network.mockRestore();
    process.env = env;
  }
});
