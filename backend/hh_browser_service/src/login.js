import { chromium } from 'playwright';
import { sanitizeStorage } from './hh.js';
import { solveCaptcha, captchaVisible } from './captcha.js';

const loginPageUrl = 'https://hh.ru/account/login';
const resumesPath = '/applicant/resumes';
const resumeLinks = 'a[href^="/resume/"], a[href^="https://hh.ru/resume/"]';

// HH.ru login page selectors (verified from account-settings-2.tsx)
const selectors = {
  loginButton: 'button[data-qa="submit-button"]',
  phoneInput: 'input[data-qa="magritte-phone-input-national-number-input"]',
  emailInput: 'input[data-qa="applicant-login-input-email"]',
  submitButton: 'button[data-qa="submit-button"]',
  codeInput: 'input[data-qa="magritte-pincode-input-field"]',
};

// Вкладки «Телефон»/«Почта»: сам radio скрыт под обёрткой,
// поэтому кликаем по видимому тексту вкладки
const tabs = {
  phone: { text: 'Телефон' },
  email: { text: 'Почта' },
};

/** Определяет email или телефон по формату строки. */
function isEmail(identifier) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
}

/**
 * Ручные stealth-патчи: убираем headless-следы, чтобы HH не показывал CAPTCHA.
 * Дешевле чем puppeteer-extra-plugin-stealth и покрывает основные проверки.
 */
async function applyStealth(context) {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    // Chrome runtime (hh.ru проверяет navigator.webdriver, languages, plugins)
    Object.defineProperty(navigator, 'languages', { get: () => ['ru-RU', 'ru', 'en'] });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
    // Permissions query
    const originalQuery = window.navigator.permissions?.query;
    if (originalQuery) {
      window.navigator.permissions.query = (parameters) =>
        parameters?.name === 'notifications'
          ? Promise.resolve({ state: Notification.permission })
          : originalQuery(parameters);
    }
    // WebGL vendor
    const getParameter = WebGLRenderingContext.prototype.getParameter;
    WebGLRenderingContext.prototype.getParameter = function (parameter) {
      if (parameter === 37445) return 'Intel Inc.';
      if (parameter === 37446) return 'Intel Iris OpenGL Engine';
      return getParameter.call(this, parameter);
    };
  });
}

import { PendingConnections, acceptsAccount } from './credentials.js';
export const sessions = new PendingConnections();

const log = (...args) => console.log(`[${new Date().toISOString()}] [login]`, ...args);

/**
 * Этап 1: открыть страницу входа HH, ввести identifier (email/телефон),
 * нажать «Продолжить» и дождаться появления поля кода.
 * Браузер остаётся открытым, сессия сохраняется по connectId.
 */
export async function startLogin(connectId, identifier, owner) {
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

    await page.goto(loginPageUrl, { waitUntil: 'domcontentloaded' });
    log(`page loaded: ${page.url()}`);

    // Нажимаем «Войти» чтобы перейти на форму ввода email/телефон
    const loginButton = page.locator(selectors.loginButton);
    await loginButton.waitFor({ state: 'visible' });
    await loginButton.click();

    // Определяем тип: email или телефон
    const email = isEmail(identifier);
    log(`identifier type: ${email ? 'email' : 'phone'}`);
    // Переключаем на нужную вкладку (телефон выбран по умолчанию, но
    // переключение на email надёжнее, если пользователь ввёл email).
    // Radio скрыт под обёрткой — кликаем по видимому тексту вкладки.
    // .first() обязателен: на странице есть видимый и скрытый дубли
    // radio/label, иначе strict mode violation при click().
    const tab = email ? tabs.email : tabs.phone;
    const tabButton = page.getByText(tab.text, { exact: true }).first();
    await tabButton.waitFor({ state: 'visible', timeout: 10_000 });
    await tabButton.click();

    const identifierInput = page.locator(email ? selectors.emailInput : selectors.phoneInput);
    await identifierInput.waitFor({ state: 'visible', timeout: 15_000 });
    await identifierInput.fill(identifier);
    log('identifier filled, submitting');

    const submitButton = page.locator(selectors.submitButton);
    await submitButton.waitFor({ state: 'visible' });
    await submitButton.click();
    log(`submitted, url=${page.url()}`);

    // Ждём появления поля для кода
    const codeInput = page.locator(selectors.codeInput);
    await codeInput.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
    let codeVisible = await codeInput.isVisible();
    log(`codeVisible=${codeVisible} url=${page.url()}`);

    // Если код-поля нет — возможно HH показал CAPTCHA. Пробуем решить через vision-OCR.
    if (!codeVisible) {
      log(`captchaShown=${await captchaVisible(page)}`);
      // До трёх попыток: распознавание может угадать текст со второй попытки,
      // а HH показывает новую картинку после каждой неверной.
      for (let attempt = 1; attempt <= 3 && !codeVisible; attempt += 1) {
        if (!(await captchaVisible(page))) break;
        log(`captcha attempt ${attempt}`);
        // solveCaptcha может упасть на своём abort/OCR-ошибке: без catch такое
        // исключение доходит до внешнего catch, там закрывается браузер и
        // сессия теряется, хотя страница логина осталась живой.
        try {
          await solveCaptcha(page);
        } catch (captchaError) {
          log(`captchaError=${captchaError?.message ?? captchaError}`);
        }
        await codeInput.waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
        codeVisible = await codeInput.isVisible();
        log(`attempt ${attempt}: codeVisible=${codeVisible}`);
      }
      log(`captchaSolved=${codeVisible}`);
    }

    if (codeVisible) sessions.add(connectId, owner, { browser, context, page });
    else await browser.close();
    return { codeVisible };
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

/**
 * Этап 2: ввести код подтверждения, нажать «Продолжить»,
 * дождаться перехода на страницу резюме, собрать storage_state + resume_ids.
 */
export async function finishLogin(session, code) {
  const { browser, context, page } = session;

  try {
    const codeInput = page.locator(selectors.codeInput);
    await codeInput.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
    if (await codeInput.isVisible()) {
      await codeInput.fill(code);
      const codeSubmit = page.locator(selectors.submitButton);
      if (await codeSubmit.count() > 0) {
        await codeSubmit.click();
      } else {
        await codeInput.press('Enter');
      }
    }

    // Ждём ухода со страницы логина (любой редирект после ввода кода)
    await page.waitForFunction(
      () => !location.pathname.includes('/account/login'),
      { timeout: 20_000 }
    ).catch(() => undefined);
    log(`code submitted, left login; url=${page.url()}`);

    // Активно переходим на страницу резюме
    const response = await page.goto(`https://hh.ru${resumesPath}`, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
    log(`resumes goto: url=${page.url()} ok=${response?.ok()}`);

    const resumeIds = [];
    const links = page.locator(resumeLinks);
    await links.first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
    const hrefs = await links.evaluateAll((elements) =>
      elements.map((link) => link.getAttribute('href'))
    );
    for (const href of hrefs) {
      if (!href) continue;
      const target = new URL(href, 'https://hh.ru');
      if (target.origin === 'https://hh.ru') {
        const match = /^\/resume\/([a-z0-9_-]{8,100})\/?$/i.exec(target.pathname);
        if (match && !resumeIds.includes(match[1])) resumeIds.push(match[1]);
      }
    }

    const valid = acceptsAccount({
      ok: response?.ok(),
      url: page.url(),
      blocked: await page.locator('input[name*="captcha"], iframe[src*="captcha"], [data-qa*="captcha"], input[type="password"]').first().isVisible(),
      signedIn: await page.getByText('Выйти', { exact: true }).count() > 0,
      resumeCount: resumeIds.length,
    });
    log(`acceptsAccount: ${JSON.stringify({ ok: response?.ok(), url: page.url(), resumeCount: resumeIds.length, valid })}`);
    if (!valid) throw new Error('Unconfirmed account');
    const storageState = sanitizeStorage(await context.storageState());

    return { verified: true, storage_state: JSON.stringify(storageState), resume_ids: resumeIds };
  } finally {
    await browser.close();
  }
}
