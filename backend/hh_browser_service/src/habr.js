// Вход на Habr Карьеру через единый Habr Аккаунт (account.habr.com).
// Страница входа career.habr.com/users/auth/tmid редиректит на account.habr.com,
// где есть форма #ident-form с полями email и password.
// Логика по образцу hh.js/login.js, но без капчи (как просил заказчик).

export const habrCareerOrigin = 'https://career.habr.com';
const authEntryPath = '/users/auth/tmid';

// Домены, чьи cookies разрешаем сохранять в сессии.
const habrDomain = /^(?:[a-z0-9-]+\.)*habr\.(?:com|ru)$/i;
const habrCdnDomain = /^(?:[a-z0-9-]+\.)*habrcdn\.(?:com|ru)$/i;

// Селекторы формы входа Habr Аккаунт (проверены на account.habr.com/ru/ident/*).
const selectors = {
  emailInput: '#ident-form input[name="email"], input.form__field-input[name="email"]',
  passwordInput: '#ident-form input[name="password"], input.form__field-input[name="password"]',
  submitButton: 'button[type="submit"][form="ident-form"], #ident-form button[type="submit"]',
};

/**
 * Ручные stealth-патчи: убираем headless-следы, чтобы Habr не показывал капчу.
 * Те же приёмы, что и в hh_browser_service/login.js.
 */
async function applyStealth(context) {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    Object.defineProperty(navigator, 'languages', { get: () => ['ru-RU', 'ru', 'en'] });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
    const originalQuery = window.navigator.permissions?.query;
    if (originalQuery) {
      window.navigator.permissions.query = (parameters) =>
        parameters?.name === 'notifications'
          ? Promise.resolve({ state: Notification.permission })
          : originalQuery(parameters);
    }
    const getParameter = WebGLRenderingContext.prototype.getParameter;
    WebGLRenderingContext.prototype.getParameter = function (parameter) {
      if (parameter === 37445) return 'Intel Inc.';
      if (parameter === 37446) return 'Intel Iris OpenGL Engine';
      return getParameter.call(this, parameter);
    };
  });
}

/** Оставляет только cookies/origins доменов habr.com/habr.ru без порта. */
export function sanitizeHabrStorage(value) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || !Array.isArray(parsed.cookies) || !Array.isArray(parsed.origins)) {
    throw new Error('Invalid storage state');
  }
  return {
    cookies: parsed.cookies.filter(
      (item) => typeof item.domain === 'string' && habrDomain.test(item.domain.replace(/^\./, '')),
    ),
    origins: parsed.origins.filter((item) => {
      try {
        const url = new URL(item.origin);
        return url.protocol === 'https:' && habrDomain.test(url.hostname) && !url.port;
      } catch {
        return false;
      }
    }),
  };
}

/** Открывает страницу в браузере с сохранённой сессией и ограничением доменов. */
export async function inHabrBrowser(state, action) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ chromiumSandbox: true, timeout: 10_000 });
  try {
    const context = await browser.newContext({
      storageState: sanitizeHabrStorage(state),
      acceptDownloads: false,
      serviceWorkers: 'block',
      locale: 'ru-RU',
    });
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const allowed =
        url.protocol === 'https:' &&
        !url.port &&
        (habrDomain.test(url.hostname) || habrCdnDomain.test(url.hostname));
      return allowed ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(4_000);
    page.setDefaultNavigationTimeout(11_000);
    return await action(page);
  } finally {
    await browser.close();
  }
}

/** Проверяет, не заблокирован ли вход (капча, редирект на логин и т.п.). */
async function blocked(page, response) {
  const path = new URL(page.url()).pathname;
  return (
    response?.status() === 401 ||
    response?.status() === 403 ||
    response?.status() === 429 ||
    /captcha|\/login|\/ident\/in|\/auth\//i.test(path) ||
    (await page.locator('input[name*="captcha"], iframe[src*="captcha"], [data-qa*="captcha"]').first().isVisible())
  );
}

/**
 * Этап входа: открыть страницу авторизации Habr и дождаться формы email/пароль.
 * Браузер остаётся открытым, сессия сохраняется по connectId (см. habr-login.js).
 */
export async function startHabrLogin() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ chromiumSandbox: true, timeout: 15_000 });
  try {
    const context = await browser.newContext({
      locale: 'ru-RU',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      viewport: { width: 1366, height: 768 },
    });
    await applyStealth(context);
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    page.setDefaultNavigationTimeout(15_000);

    // Открываем страницу входа через career.habr.com — она редиректит на account.habr.com.
    await page.goto(habrCareerOrigin + authEntryPath, { waitUntil: 'domcontentloaded' });

    const emailInput = page.locator(selectors.emailInput);
    await emailInput.waitFor({ state: 'visible', timeout: 15_000 });

    return { browser, context, page };
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

/**
 * Этап подтверждения: ввести email и пароль в уже открытую форму,
 * нажать «Войти» и дождаться перехода на career.habr.com с подтверждённым входом.
 */
export async function finishHabrLogin(session, email, password) {
  const { browser, context, page } = session;

  try {
    const emailInput = page.locator(selectors.emailInput);
    await emailInput.waitFor({ state: 'visible', timeout: 5_000 });
    await emailInput.fill(email);

    const passwordInput = page.locator(selectors.passwordInput);
    await passwordInput.waitFor({ state: 'visible', timeout: 5_000 });
    await passwordInput.fill(password);

    const submitButton = page.locator(selectors.submitButton);
    await submitButton.waitFor({ state: 'visible', timeout: 5_000 });
    await submitButton.click();

    // Ждём ухода со страницы входа (любой редирект после успешного входа).
    await page
      .waitForFunction(() => !location.pathname.includes('/ident/in') && !location.pathname.includes('/login'), {
        timeout: 20_000,
      })
      .catch(() => undefined);

    // Переходим на карьеру и проверяем, что вход подтверждён.
    const response = await page.goto(habrCareerOrigin + '/', { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);

    const signedIn =
      (await page.getByText('Выйти', { exact: true }).count()) > 0 ||
      (await page.locator('[data-qa*="user"], .header__user, .user-auth-menu--appearance-desktop [href*="/users/"]').count()) > 0;

    const valid =
      response?.ok() &&
      !blocked(page, response) &&
      new URL(page.url()).origin === habrCareerOrigin &&
      signedIn;

    if (!valid) {
      throw new Error('Unconfirmed account');
    }

    const storageState = sanitizeHabrStorage(await context.storageState());
    return { verified: true, storage_state: JSON.stringify(storageState) };
  } finally {
    await browser.close();
  }
}

/** Проверяет сохранённую сессию: открывает карьеру и подтверждает вход. */
export async function verifyHabrAccount(page) {
  const response = await page.goto(habrCareerOrigin + '/', { waitUntil: 'domcontentloaded' });
  if (!response?.ok() || blocked(page, response)) return false;
  return (
    (await page.getByText('Выйти', { exact: true }).count()) > 0 ||
    (await page.locator('.header__user, [data-qa*="user-menu"]').count()) > 0
  );
}