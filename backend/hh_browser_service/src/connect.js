import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { chromium } from 'playwright';
import { sanitizeStorage, waitForHhLogin } from './hh.js';

const input = createInterface({ input: stdin, output: stdout });
let browser;
try {
  const base = new URL(process.argv[2] ?? 'http://localhost:3000');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.username || base.password || (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback))) {
    throw new Error('Используй HTTPS или localhost.');
  }
  const code = (await input.question('Одноразовый код из панели: ')).trim();
  if (!/^[\w-]{32}$/.test(code)) throw new Error('Некорректный код.');
  browser = await chromium.launch({ headless: false, chromiumSandbox: true });
  const context = await browser.newContext({ locale: 'ru-RU' });
  const page = await context.newPage();
  console.log('Войди по телефону или почте и введи код в окне hh.ru. Если после входа откроется главная, перейди в «Мои резюме».');
  if (!(await waitForHhLogin(page)).length) throw new Error('Не удалось подтвердить вход и найти резюме на HH.');
  const state = sanitizeStorage(await context.storageState());
  const res = await fetch(new URL('/api/v1/applications/connect-hh', base), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, storage_state: JSON.stringify(state) }),
    signal: AbortSignal.timeout(30_000), redirect: 'error',
  });
  if (res.status === 404) throw new Error('Код привязки истёк или уже использован. Создай новый код в панели.');
  if (!res.ok) throw new Error(`Проверка сессии на сервере завершилась с HTTP ${res.status}.`);
  console.log('Аккаунт HH подключён. Выбери резюме в настройках панели.');
} catch (error) {
  if (error?.name === 'TimeoutError') {
    console.error('Не дождался входа. Убедись, что открыта страница «Мои резюме» с резюме, и повтори привязку.');
  } else if (error instanceof Error && !/playwright|fetch/i.test(error.name + error.message)) {
    console.error(error.message.split('\n')[0]);
  } else console.error('Не удалось подключить HH. Проверь браузер, адрес сервера и код.');
  process.exitCode = 1;
} finally {
  input.close();
  await browser?.close();
}
