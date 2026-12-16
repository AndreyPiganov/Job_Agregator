import { hhOrigin, resumesPath } from './hh.js';

const log = (...args) => console.log(`[${new Date().toISOString()}] [resumes]`, ...args);

/** Ссылки на карточки резюме на hh.ru (как в verifyAccount). */
const resumeLinks = 'a[href^="/resume/"], a[href^="https://hh.ru/resume/"], a[href^="/applicant/resumes/"]';

/** Нормализует любую ссылку карточки/резюме в публичный `https://hh.ru/resume/<id>`. */
function resumeUrl(value) {
  try {
    const url = new URL(value, hhOrigin);
    const id = /^(?:\/resume|\/applicant\/resumes)\/([a-z0-9_-]{8,100})(?:\/.*)?$/i.exec(url.pathname)?.[1];
    return id ? { id, href: `https://hh.ru/resume/${id}` } : null;
  } catch {
    return null;
  }
}

/**
 * Парсит список резюме со страницы профиля hh.ru.
 * Идём по ссылкам на карточки (`a[href^="/resume/"]`), потому что селектор
 * `[data-qa="resume"]` может матчить только отрендеренные карточки, а hh
 * подгружает их лениво. Для каждой ссылки поднимаемся к ближайшей карточке
 * `[data-qa="resume"]` и берём id/title/описание/счётчики.
 */
export async function scrapeResumes(page) {
  const links = page.locator(resumeLinks);
  const count = await links.count();
  if (!count) {
    log('no resume links found');
    return [];
  }

  log(`found ${count} resume links`);

  const seen = new Set();
  const resumes = [];
  for (let index = 0; index < count; index += 1) {
    const link = links.nth(index);
    const href = await link.getAttribute('href');
    if (!href) continue;
    const target = resumeUrl(href);
    if (!target || seen.has(target.id)) continue;
    seen.add(target.id);

    const card = link.locator('xpath=ancestor::*[@data-qa="resume"][1]');
    const titleAttr = card.count() ? await card.getAttribute('data-qa-title') : null;

    const title = await card.locator('[data-qa="resume-title"] [data-qa="cell-text-content"]').first().textContent().catch(() => null);
    const description = await card.locator('[data-qa="title-description"] [data-qa="cell-text-content"]').first().textContent().catch(() => null);

    const views = await countValue(card, '[data-qa="count-new-views"]');
    const invitations = await countValue(card, '[data-qa="new-invitations"]');

    resumes.push({
      id: target.id,
      title: (title?.trim() || titleAttr?.trim() || '').slice(0, 200) || null,
      description: (description?.trim() || '').slice(0, 400) || null,
      views,
      invitations,
      url: target.href,
    });
  }

  log(`scraped ${resumes.length} resumes (from ${count} links)`);
  return resumes;
}

/** Счётчик из блока статистики (`[class*="count--"]`), null если блока нет. */
async function countValue(card, selector) {
  const block = card.locator(selector).first();
  if (!(await block.count())) return null;
  const text = await block.locator('[class*="count--"]').first().textContent().catch(() => null);
  const match = text ? /(\d+)/.exec(text) : null;
  return match ? Number(match[1]) : null;
}

/**
 * Открывает страницу резюме и парсит карточки.
 * Прокручивает страницу до конца, чтобы hh подгрузил все карточки лениво.
 * Используется маршрутом `/resumes` поверх сохранённого `storage_state`.
 */
export async function scrapeResumesList(page, origin) {
  await page.goto(origin + resumesPath, { waitUntil: 'domcontentloaded' });
  await page
    .locator(resumeLinks)
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => undefined);
  await autoScroll(page);
  return await scrapeResumes(page);
}

/** Прокручивает до конца, пока число карточек не перестанет расти (ленивая загрузка). */
async function autoScroll(page, { maxRounds = 20, wait = 1_500 } = {}) {
  let previous = await page.locator(resumeLinks).count();
  log(`autoScroll: starting with ${previous} resume links`);
  for (let round = 0; round < maxRounds; round += 1) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(wait);
    const current = await page.locator(resumeLinks).count();
    if (current <= previous) {
      log(`autoScroll: stable at ${current} links after ${round} rounds`);
      break;
    }
    log(`autoScroll: round ${round}, links ${previous} -> ${current}`);
    previous = current;
  }
}