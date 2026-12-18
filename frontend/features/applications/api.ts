export class SessionExpired extends Error {}

export async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (res.status === 401 && path !== 'session/login' && path !== 'session/register') {
    throw new SessionExpired('Войди в аккаунт');
  }
  const data = await res.json();
  if (!res.ok) {
    const message = Array.isArray(data.message) ? data.message.join('. ') : data.message;
    throw new Error(message || 'Операцию не удалось выполнить.');
  }
  return data as T;
}
