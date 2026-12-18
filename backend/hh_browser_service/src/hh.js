import { chromium } from 'playwright';

export const hhOrigin = 'https://hh.ru';
export const resumeIdPattern = /^[a-z0-9_-]{8,100}$/i;
export const hhDomain = /^(?:[a-z0-9-]+\.)?hh\.ru$/i;
export const resumesPath = '/applicant/resumes';
const resumeLinks = 'a[href^="/resume/"], a[href^="https://hh.ru/resume/"]';

export function sanitizeStorage(value) {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || !Array.isArray(parsed.cookies) || !Array.isArray(parsed.origins)) throw new Error('Invalid storage state');
  return {
    cookies: parsed.cookies.filter((item) => typeof item.domain === 'string' && hhDomain.test(item.domain.replace(/^\./, ''))),
    origins: parsed.origins.filter((item) => {
      try {
        const url = new URL(item.origin);
        return url.protocol === 'https:' && hhDomain.test(url.hostname) && !url.port;
      } catch {
        return false;
      }
    }),
  };
}

export async function inHhBrowser(state, action) {
  const browser = await chromium.launch({ chromiumSandbox: true, timeout: 10_000 });
  try {
    const context = await browser.newContext({
      storageState: sanitizeStorage(state), acceptDownloads: false, serviceWorkers: 'block', locale: 'ru-RU',
    });
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const allowed = url.protocol === 'https:' && !url.port &&
        (hhDomain.test(url.hostname) || /^(?:[a-z0-9-]+\.)*hhcdn\.ru$/i.test(url.hostname));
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

async function blocked(page, response) {
  const path = new URL(page.url()).pathname;
  return response?.status() === 401 || response?.status() === 403 || response?.status() === 429 ||
    /captcha|\/login|\/account\/login|\/auth\//i.test(path) ||
    await page.locator('input[name*="captcha"], iframe[src*="captcha"], [data-qa*="captcha"]').first().isVisible();
}

export async function verifyAccount(page, origin = hhOrigin) {
  const response = await page.goto(origin + resumesPath, { waitUntil: 'domcontentloaded' });
  if (new URL(page.url()).origin !== origin || new URL(page.url()).pathname !== resumesPath ||
    !response?.ok() || await blocked(page, response)) return [];
  const links = page.locator(resumeLinks);
  await links.first().waitFor({ state: 'visible' }).catch(() => undefined);
  const hrefs = await links.evaluateAll((elements) => elements.map((link) => link.getAttribute('href')));
  return [...new Set(hrefs.map((href) => {
    const target = new URL(href, origin);
    return target.origin === origin ? /^\/resume\/([a-z0-9_-]{8,100})\/?$/i.exec(target.pathname)?.[1] : undefined;
  }).filter(Boolean))];
}

export async function waitForHhLogin(page, { origin = hhOrigin, timeout = 8 * 60_000 } = {}) {
  await page.goto(origin + resumesPath, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(
    ({ origin, path, selector }) => location.origin === origin && location.pathname === path &&
      Boolean(document.querySelector(selector)),
    { origin, path: resumesPath, selector: resumeLinks },
    { timeout },
  );
  return verifyAccount(page, origin);
}

const review = (reason) => ({ state: 'review', reason });
const pause = (reason) => ({ state: 'review', reason, pause: true });

export async function applyOnHh(page, { vacancy_id: id, resume_id: resume, cover_letter: letter }, origin = hhOrigin) {
  let clicked = false;
  try {
    const vacancy = new URL(`/vacancy/${id}`, origin);
    const response = await page.goto(vacancy.href, { waitUntil: 'domcontentloaded' });
    if (await blocked(page, response)) return pause('HH запросил вход или проверку. Переподключи аккаунт вручную.');
    if (!response?.ok() || !sameVacancy(page, vacancy)) return review('Карточка HH недоступна или переместилась.');
    if (await page.getByText('Вы откликнулись', { exact: true }).first().isVisible()) {
      return { state: 'applied', reason: 'HH уже показывает отклик на эту вакансию.' };
    }

    // Click only an explicit cover-letter control, never the default one-click Apply button.
    const letterLink = page.getByRole('link', { name: 'Написать сопроводительное', exact: true });
    if (await letterLink.count() === 1 && await letterLink.isVisible()) {
      await letterLink.click();
    } else {
      const cta = page.locator('a[data-qa="vacancy-response-link-top"]');
      const href = await cta.count() === 1 ? await cta.getAttribute('href') : null;
      const target = href ? new URL(href, vacancy) : null;
      if (!target || target.origin !== origin || target.pathname !== '/applicant/vacancy_response' ||
        target.searchParams.get('vacancyId') !== id) {
        return review('Не найдена однозначная форма отклика с письмом.');
      }
      const formResponse = await page.goto(target.href, { waitUntil: 'domcontentloaded' });
      if (await blocked(page, formResponse)) return pause('HH остановил отправку и требует ручной проверки.');
    }

    if (!sameVacancy(page, vacancy)) return review('Открылась другая вакансия или внешний сайт.');
    const form = page.locator('[data-qa="vacancy-response-popup"], form[data-qa="vacancy-response-form"]');
    await form.waitFor({ state: 'visible' });
    if (await form.locator('input:not([type=hidden]):not([type=radio][name="resumeId"]), [data-qa*="question"], select:not([name="resumeId"]):not([data-qa="vacancy-response-resume-select"])').count()) {
      return review('HH требует дополнительные данные. Ответь на вопросы вручную.');
    }
    const select = form.locator('select[name="resumeId"], select[data-qa="vacancy-response-resume-select"]');
    const selected = form.locator('input[name="resumeId"]:checked, input[type="hidden"][name="resumeId"]');
    if (await select.count() === 1) {
      await select.selectOption({ value: resume });
      if (await select.inputValue() !== resume) return review('Выбранное резюме не подтверждено.');
    } else if (await selected.count() !== 1 || await selected.inputValue() !== resume) {
      return review('Не удалось однозначно выбрать резюме HH.');
    }
    const field = form.locator('textarea[data-qa="vacancy-response-popup-form-letter-input"], textarea[name="letter"]');
    const submit = form.locator('button[data-qa="vacancy-response-submit-popup"], button[data-qa="vacancy-response-submit"]');
    if (await field.count() !== 1 || await form.locator('textarea').count() !== 1 ||
      await submit.count() !== 1 || !await submit.isEnabled()) {
      return review('Поля письма или кнопка подтверждения изменились.');
    }
    await field.fill(letter);
    const success = page.getByText(/^(Отклик отправлен|Вы откликнулись|Резюме доставлено)$/).first();
    if (!sameVacancy(page, vacancy) || await success.isVisible()) return review('Не удалось проверить состояние отклика.');
    clicked = true;
    await submit.click();
    await success.waitFor({ state: 'visible', timeout: 9_000 });
    if (!sameVacancy(page, vacancy)) throw new Error('Unexpected redirect after submit');
    return { state: 'applied', reason: 'HH подтвердил отправку отклика.' };
  } catch {
    return clicked
      ? { state: 'unknown', reason: 'HH не подтвердил результат. Проверь отклик вручную.' }
      : review('Форму HH не удалось проверить. Открой вакансию вручную.');
  }
}

function sameVacancy(page, initial) {
  const target = new URL(page.url());
  return target.origin === initial.origin && (target.pathname === initial.pathname ||
    (target.pathname === '/applicant/vacancy_response' && target.searchParams.get('vacancyId') === initial.pathname.split('/').at(-1)));
}
