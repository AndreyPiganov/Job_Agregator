import { createHash, createHmac, createPublicKey, randomBytes, verify, type JsonWebKey } from 'node:crypto';
import { UserApplicationError as AppError } from '../../../common/errors/user-application.error';
import type { ApplicationRepository } from '../repositories/application.repository';

const issuer = 'https://oauth.telegram.org';
const digest = (text: string) => createHash('sha256').update(text).digest('base64url');

export function verifyTelegram(token: string, keys: (JsonWebKey & { kid: string })[], client: string) {
  const [header, payload, signature, extra] = token.split('.');
  if (!signature || extra !== undefined) throw new Error('Bad token');
  const { kid, alg } = JSON.parse(Buffer.from(header, 'base64url').toString());
  const jwk = keys.find((k) => k.kid === kid && k.kty === 'RSA');
  if (
    !kid ||
    alg !== 'RS256' ||
    !jwk ||
    !verify(
      'RSA-SHA256',
      Buffer.from(header + '.' + payload),
      createPublicKey({ key: jwk, format: 'jwk' }),
      Buffer.from(signature, 'base64url'),
    )
  )
    throw new Error('Bad signature');
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  const now = Date.now() / 1000;
  if (
    data.iss !== issuer ||
    String(data.aud) !== client ||
    !data.sub ||
    !Number.isFinite(data.exp) ||
    data.exp <= now ||
    !Number.isFinite(data.iat) ||
    data.iat > now + 60 ||
    !Number.isSafeInteger(data.id) ||
    data.id <= 0
  )
    throw new Error('Invalid claims');
  return String(data.id);
}

export function telegramConfig() {
  const client = process.env.TELEGRAM_OIDC_CLIENT_ID;
  const secret = process.env.TELEGRAM_OIDC_CLIENT_SECRET;
  const redirect = process.env.TELEGRAM_OIDC_REDIRECT_URI;
  if (!client || !secret || !redirect || !process.env.APPLICATION_TELEGRAM_TOKEN?.startsWith(client + ':')) {
    return;
  }
  return { client, secret, redirect };
}

export async function telegramLogin(repo: ApplicationRepository, userId: string, state: string, code: string) {
  const config = telegramConfig();
  if (!config) throw AppError.failedPrecondition('Вход через Telegram пока не настроен.');
  const { client, secret, redirect } = config;
  const current = await repo.settings(userId);
  const nonce = state || randomBytes(32).toString('base64url');
  const hash = digest('telegram-oidc:' + userId + ':' + nonce);
  const verifier = createHmac('sha256', secret).update(hash).digest('base64url');
  if (!state && !code) {
    const params = new URLSearchParams({
      client_id: client,
      redirect_uri: redirect,
      response_type: 'code',
      scope: 'openid profile telegram:bot_access',
      state: nonce,
      code_challenge: digest(verifier),
      code_challenge_method: 'S256',
    });
    await repo.updateSettings(userId, { telegramCodeHash: hash, telegramCodeExpires: new Date(Date.now() + 600000) });
    return { url: issuer + '/auth?' + params, connected: false };
  }
  if (
    !state ||
    !code ||
    current.telegramCodeHash !== hash ||
    !current.telegramCodeExpires ||
    current.telegramCodeExpires <= new Date()
  ) {
    throw AppError.invalidArgument('Ссылка устарела. Начни подключение заново.');
  }
  let chat: string;
  try {
    const response = await fetch(issuer + '/token', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: { authorization: 'Basic ' + Buffer.from(client + ':' + secret).toString('base64') },
      body: new URLSearchParams({
        code,
        client_id: client,
        redirect_uri: redirect,
        code_verifier: verifier,
        grant_type: 'authorization_code',
      }),
    });
    if (!response.ok) throw new Error();
    const { id_token } = (await response.json()) as { id_token: string };
    const keys = await fetch(issuer + '/.well-known/jwks.json', {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!keys.ok) throw new Error();
    chat = verifyTelegram(
      id_token,
      ((await keys.json()) as { keys: Parameters<typeof verifyTelegram>[1] }).keys,
      client,
    );
  } catch {
    throw AppError.failedPrecondition('Не удалось подтвердить вход через Telegram. Попробуй ещё раз.');
  }
  if (!(await repo.finishTelegram(hash, chat)))
    throw AppError.failedPrecondition('Ссылка устарела или Telegram уже подключён к другому аккаунту.');
  return { url: '', connected: true };
}
