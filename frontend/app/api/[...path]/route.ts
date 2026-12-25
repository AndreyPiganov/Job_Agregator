import { NextRequest, NextResponse } from 'next/server';

const access = 'ja_access';
const refresh = 'ja_refresh';
type Tokens = {
  access_token: string;
  access_token_expires_in_seconds: string;
  refresh_token: string;
  refresh_token_expires_in_seconds: string;
};

const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

function cookieOptions() {
  return {
    httpOnly: true, secure: publicOrigin().protocol === 'https:', sameSite: 'lax' as const, path: '/',
  };
}

function publicOrigin() {
  return new URL(process.env.APP_PUBLIC_ORIGIN ?? 'http://localhost:3100');
}

function saveTokens(res: NextResponse, tokens: Tokens) {
  const options = cookieOptions();
  res.cookies.set(access, tokens.access_token, { ...options, maxAge: Number(tokens.access_token_expires_in_seconds) });
  res.cookies.set(refresh, tokens.refresh_token, { ...options, maxAge: Number(tokens.refresh_token_expires_in_seconds) });
}

function clearTokens(res: NextResponse) {
  res.cookies.set(access, '', { ...cookieOptions(), maxAge: 0 });
  res.cookies.set(refresh, '', { ...cookieOptions(), maxAge: 0 });
}

function gateway(path: string, method: string, body?: string, token?: string, enrollmentToken?: string, timeout = 10_000) {
  return fetch(new URL(`/api/v1/${path}`, process.env.GATEWAY_URL ?? 'http://localhost:3000'), {
    method, body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout),
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(enrollmentToken ? { 'x-enrollment-token': enrollmentToken } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
  });
}

function registrationInput(data?: string) {
  try {
    const input: unknown = JSON.parse(data ?? '');
    if (!input || typeof input !== 'object' || Array.isArray(input)) return;
    const { enrollment_token, ...account } = input as Record<string, unknown>;
    if (enrollment_token === undefined) return { body: data };
    if (typeof enrollment_token !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(enrollment_token)) return;
    return { body: JSON.stringify(account), enrollmentToken: enrollment_token };
  } catch {
    return;
  }
}

const registrationErrors: Record<number, string> = {
  400: 'Проверь имя, фамилию, контакты и длину пароля.',
  403: 'Регистрация закрыта или нужен действующий код приглашения.',
  409: 'Аккаунт с этой почтой или телефоном уже существует.',
};

function target(path: string, method: string) {
  if (path === 'vacancies/parse' && method === 'POST') return path;
  if (/^vacancies\/parse\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(path) && method === 'GET') return path;
  if (path === 'session/me' && method === 'GET') return 'auth/me';
  if (path === 'profile' && ['GET', 'PUT'].includes(method)) return 'users/me/profile';
  if (path === 'applications' && method === 'GET') return 'users/me/applications';
  if (path === 'applications/telegram/login' && method === 'POST') return 'users/me/' + path;
  if (path === 'resumes' && ['GET', 'POST'].includes(method)) return 'users/me/resumes';
  if (/^resumes\/[a-f0-9-]{36}$/i.test(path) && ['GET', 'PUT'].includes(method)) return 'users/me/' + path;
  if (/^resumes\/[a-f0-9-]{36}\/text$/i.test(path) && method === 'PATCH') return 'users/me/' + path;
  if (/^applications\/(settings|notifications|resume)$/.test(path) && method === 'PUT') return 'users/me/' + path;
  if (path === 'applications/resync-hh' && method === 'POST') return 'users/me/' + path;
  if (path === 'applications/vacancies' && method === 'POST') return 'users/me/' + path;
  if (path === 'applications/connections/habr' && method === 'DELETE') return 'users/me/' + path;
  if (/^applications\/connections\/(hh|telegram)$/.test(path) && ['POST', 'DELETE'].includes(method)) return 'users/me/' + path;
  if (/^applications\/hh\/connect\/(start|verify)$/.test(path) && method === 'POST') return 'users/me/' + path;
  if (/^applications\/habr\/connect\/(start|verify)$/.test(path) && method === 'POST') return 'users/me/' + path;
  if (/^applications\/vacancies\/[a-f0-9-]{36}\/(draft|submit)$/.test(path) && method === 'POST') return 'users/me/' + path;
  if (/^applications\/vacancies\/[a-f0-9-]{36}\/letter$/.test(path) && method === 'PUT') return 'users/me/' + path;
}

async function handle(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const method = req.method;
  const path = (await context.params).path.join('/');
  if (method !== 'GET' && req.headers.get('origin') !== publicOrigin().origin) {
    return json({ message: 'Запрос с неизвестного сайта' }, 403);
  }
  const data = ['POST', 'PUT', 'PATCH'].includes(method) ? await req.text() : undefined;
  if (data && Buffer.byteLength(data) > 85_000) return json({ message: 'Слишком большой запрос' }, 413);

  try {
    if (path === 'vacancies' && method === 'GET') {
      return await listCatalog(req.nextUrl.searchParams);
    }

    const action = path === 'session/login' ? 'login' : path === 'session/register' ? 'register' : null;
    if (action && method === 'POST') {
      const input = action === 'register' ? registrationInput(data) : { body: data };
      if (!input) return json({ message: 'Проверь данные и код приглашения.' }, 400);
      const upstream = await gateway('auth/' + action, 'POST', input.body, undefined, input.enrollmentToken);
      if (!upstream.ok) {
        const message = action === 'register'
          ? registrationErrors[upstream.status] ?? 'Не удалось создать аккаунт. Попробуй позже.'
          : 'Не удалось войти. Проверь почту, телефон или пароль.';
        return json({ message }, upstream.status);
      }
      const { tokens } = await upstream.json() as { tokens: Tokens };
      const res = json({ ok: true }, upstream.status);
      saveTokens(res, tokens);
      return res;
    }

    const refreshToken = req.cookies.get(refresh)?.value;
    if (path === 'session/logout' && method === 'POST') {
      const res = json({ ok: true });
      clearTokens(res);
      if (refreshToken) {
        await gateway('auth/logout', 'POST', JSON.stringify({ refresh_token: refreshToken })).catch(() => undefined);
      }
      return res;
    }

    const upstreamPath = target(path, method);
    if (!upstreamPath) return json({ message: 'Маршрут не найден' }, 404);
    const timeout = path === 'applications/telegram/login' ? 16_000 :
      path === 'applications/resync-hh' ? 55_000 :
      path.startsWith('applications/hh/connect/') || path.startsWith('applications/habr/connect/') ? 100_000 : 10_000;
    const token = req.cookies.get(access)?.value;
    let tokens: Tokens | undefined;
    let upstream = token ? await gateway(upstreamPath, method, data, token, undefined, timeout) : undefined;
    if ((!upstream || upstream.status === 401) && refreshToken) {
      const rotated = await gateway('auth/refresh', 'POST', JSON.stringify({ refresh_token: refreshToken }));
      if (rotated.ok) {
        const session = await rotated.json() as { tokens: Tokens };
        tokens = session.tokens;
        upstream = await gateway(upstreamPath, method, data, tokens.access_token, undefined, timeout);
      } else if (rotated.status >= 500) {
        return json({ message: 'Сервис авторизации временно недоступен' }, 502);
      }
    }
    if (!upstream || upstream.status === 401) {
      const res = json({ message: 'Войди в аккаунт' }, 401);
      clearTokens(res);
      return res;
    }
    const res = json(await upstream.json(), upstream.status);
    if (tokens) saveTokens(res, tokens);
    return res;
  } catch {
    return json({ message: 'Gateway временно недоступен' }, 502);
  }
}

async function listCatalog(input: URLSearchParams) {
  const page = Number(input.get('page') ?? '1');
  const query = input.get('q')?.trim() ?? '';
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || query.length > 200) {
    return json({ message: 'Проверь поисковый запрос и номер страницы' }, 400);
  }

  const size = input.get('items_per_page') || '24';
  const exclude = input.get('exclude')?.trim() ?? '';
  if (!['12', '24', '48'].includes(size) || exclude.length > 200) return json({ message: 'Проверь параметры поиска.' }, 400);
  const params = new URLSearchParams({ page: String(page), items_per_page: size, sort: 'date_desc' });
  if (exclude) params.set('exclude', exclude);
  for (const key of ['source', 'work_format', 'experience', 'employment', 'with_salary']) {
    const value = input.get(key);
    if (value) params.set(key, value);
  }
  const sort = input.get('sort') || 'date_desc';
  const period = input.get('period');
  const city = input.get('city')?.trim();
  const fields = input.getAll('search_field');
  const minimum = input.get('min_salary');
  const maximum = input.get('max_salary');
  const currency = input.get('currency') || 'RUB';
  if (!['date_desc', 'date_asc', 'salary_desc', 'salary_asc'].includes(sort) ||
    (period && !['day', '3_days', 'week'].includes(period)) ||
    (city && (city.length > 200 || city.split(',').length > 20)) ||
    fields.length > 3 || fields.some((field) => !['title', 'company_name', 'description'].includes(field)) ||
    [minimum, maximum].some((value) => value && !/^[0-9]{1,9}$/.test(value)) ||
    (minimum && maximum && Number(minimum) > Number(maximum)) ||
    !['RUB', 'USD', 'EUR', 'KZT', 'BYN'].includes(currency)) {
    return json({ message: 'Проверь параметры поиска и границы зарплаты.' }, 400);
  }
  params.set('sort', sort);
  if (period) params.set('period', period);
  if (city) params.set('city', city);
  if (minimum) params.set('min_salary', minimum);
  if (maximum) params.set('max_salary', maximum);
  if (minimum || maximum || sort.startsWith('salary')) params.set('currency', currency);
  if (query) {
    params.set('q', query);
    for (const field of fields.length ? new Set(fields) : ['title', 'company_name']) params.append('search_field', field);
  }
  const result = await gateway('vacancies?' + params, 'GET');
  return json(await result.json(), result.status);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
