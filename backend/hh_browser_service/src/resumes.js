import { hhDomain, hhOrigin, resumesPath } from './hh.js';

const links = 'a[href^="/resume/"], a[href*=".hh.ru/resume/"], a[href^="https://hh.ru/resume/"], a[href^="/applicant/resumes/"], a[href*=".hh.ru/applicant/resumes/"], a[href^="https://hh.ru/applicant/resumes/"]';
const empty = '[data-qa="resumes-empty"], [data-qa="resume-list-empty"]';
const challenge = 'input[name*="captcha"], iframe[src*="captcha"], [data-qa*="captcha"], input[type="password"]';

function onHh(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && hhDomain.test(url.hostname);
}

function resumeId(href) {
  try {
    const url = new URL(href, hhOrigin);
    if (!onHh(url)) return;
    return /^\/(?:resume|applicant\/resumes)\/([a-z0-9_-]{8,100})(?:\/edit(?:\/.*)?)?\/?$/i.exec(url.pathname)?.[1];
  } catch {
    return undefined;
  }
}

async function checkPage(page, path) {
  const url = new URL(page.url());
  const actual = url.pathname.replace(/\/$/, '');
  const matches = actual === path || (path === resumesPath && actual === '/applicant/profile/me');
  if (!onHh(url) || !matches ||
      await page.locator(challenge).filter({ visible: true }).count()) {
    throw new Error('HH resume page unavailable');
  }
}

// Read the DOM once. A missing optional field must not cost a locator timeout.
export async function scrapeResumes(page) {
  const rows = await page.locator(links).evaluateAll((anchors) => {
    const clean = (text) => text?.replace(/\s+/g, ' ').trim() || null;
    return anchors.map((anchor) => {
      const card = anchor.closest('[data-qa="resume"], [data-qa="resume-card"], [data-qa="resume-item"], article');
      const heading = card?.querySelector('[data-qa="resume-title"], h2, h3');
      const count = (selector) => {
        const node = card?.querySelector(selector);
        const text = (node?.querySelector('[class*="count--"]') ?? node)?.textContent;
        const digits = text?.replace(/[\s\u00a0\u202f]/g, '').match(/\d+/)?.[0];
        return digits ? Number(digits) : null;
      };
      return {
        href: anchor.getAttribute('href'),
        title: clean(heading?.textContent) || clean(card?.getAttribute('data-qa-title')) ||
          clean(anchor.querySelector('[data-qa="cell-text-content"]')?.textContent) || clean(anchor.textContent),
        description: clean(card?.querySelector('[data-qa="title-description"]')?.textContent),
        views: count('[data-qa="count-new-views"]'),
        invitations: count('[data-qa="new-invitations"]'),
        priority: (card ? 2 : 0) + (heading?.contains(anchor) || anchor.contains(heading ?? null) ? 1 : 0),
      };
    });
  });
  const result = new Map();
  for (const { href, title, description, views, invitations, priority } of rows) {
    const id = resumeId(href);
    if (!id || (result.get(id)?.priority ?? -1) >= priority) continue;
    result.set(id, { priority, value: {
      id, title: title?.slice(0, 200) || null, description: description?.slice(0, 400) || null,
      views, invitations, url: hhOrigin + '/resume/' + id,
    } });
  }
  return [...result.values()].map(({ value }) => value);
}

// Runs in the page. Return only professional sections, never the whole profile.
function professionalSections() {
  const clean = (text) => (text ?? '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ')
    .split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
  const sections = [
    ['Опыт работы', /^(?:опыт работы|опыт профессиональной деятельности|work experience)(?:\s|[—–:·-]|$)/i,
      ['resume-block-experience', 'resume-block-experience-item', 'resume-experience', 'resume-experience-item', 'experience-item', 'work-experience']],
    ['Навыки', /^(?:ключевые навыки|профессиональные навыки|навыки|skills)$/i,
      ['skills-element', 'resume-block-skills', 'resume-skills', 'resume-skill']],
    ['О себе', /^(?:обо мне|о себе|about me)$/i,
      ['resume-block-about', 'resume-block-additional-info', 'resume-about', 'resume-about-me']],
    ['Образование', /^(?:образование|высшее образование|education)(?:\s|$)/i,
      ['resume-block-education', 'resume-education', 'resume-education-item']],
  ];
  const exclude = 'nav, footer, aside, script, style, form, button, [role="button"], [hidden], [aria-hidden="true"], [data-qa*="contact"], [data-qa*="phone"], [data-qa*="email"]';
  const textOf = (node) => {
    const clone = node.cloneNode(true);
    clone.querySelectorAll(exclude).forEach((el) => el.remove());
    clone.querySelectorAll('div, p, li, br, h1, h2, h3, h4, section, article, tr').forEach((el) => el.after('\n'));
    return clean(clone.textContent);
  };
  const labels = [...document.querySelectorAll('h1,h2,h3,h4,[role="heading"],[data-qa*="title"],legend,strong,span,div,p')]
    .filter((node) => node.childElementCount < 5 && !node.closest(exclude) &&
      node.textContent.length < 105 && node.getClientRects().length);
  const boundary = /^(?:контакты|контактные данные|личные данные|гражданство|знание языков|языки|портфолио|рекомендации|желаемая должность|дополнительная информация|сертификаты|курсы|похожие резюме|настройки видимости|предложенные вакансии|история откликов|повышение квалификации)(?:\s|$)/i;
  const headings = labels.filter((node) => {
    const label = clean(node.innerText);
    return boundary.test(label) || sections.some(([, pattern]) => pattern.test(label));
  });
  const result = {};
  for (const [title, pattern, keys] of sections) {
    const content = (s) => clean(s).split('\n').filter((line) =>
      !pattern.test(line) && !/^(?:изменить|добавить|редактировать|показать ещё|развернуть|свернуть|удалить|скрыть|добавить место работы)$/i.test(line)
    ).join('\n').trim();
    for (const key of keys) {
      const blocks = [...document.querySelectorAll('[data-qa="' + key + '"]')].filter((n) => !n.closest(exclude));
      const text = [...new Set(blocks.map(textOf).map(content).filter(Boolean))].join('\n');
      if (text) { result[title] = text; break; }
    }
    if (result[title]) continue;
    // In the applicant view headings can be plain text inside nested wrappers.
    const heading = headings.find((node) => pattern.test(clean(node.innerText)) &&
      !headings.some((h) => h !== node && node.contains(h) && pattern.test(clean(h.innerText))));
    if (!heading) continue;
    // The total duration next to a label is not an employment history.
    let block = heading.closest('h1,h2,h3,h4,[role="heading"]') ?? heading;
    for (let depth = 0; depth < 7 && block && !block.matches('main,body,html'); depth++, block = block.parentElement) {
      const parts = [];
      for (let sibling = block.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
        if (headings.some((h) => sibling.contains(h)) || sibling.matches('footer, aside, nav, [data-qa*="contact"]')) break;
        if (sibling.matches(exclude) || !sibling.getClientRects().length) continue;
        const text = content(textOf(sibling));
        if (title === 'Опыт работы' && /^[—–·:\s-]*(?:\d+\s*(?:год(?:а)?|лет|мес(?:яц(?:а|ев)?)?\.?|years?|months?)\s*)+$/i.test(text)) continue;
        if (text) parts.push(text);
      }
      if (parts.length && !block.parentElement?.matches('body,html')) { result[title] = parts.join('\n'); break; }
      if (block.matches('section, article') || headings.some((h) => block.contains(h) && !h.contains(heading) && !heading.contains(h))) break;
    }
  }
  return result;
}

async function readDetails(page, item, deadline) {
  const timeout = Math.min(9000, deadline - Date.now());
  if (timeout <= 0) return 'deadline';
  const response = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout });
  if (!response?.ok()) return 'http_' + (response?.status() ?? 0);
  const until = Math.min(deadline, Date.now() + 4000);
  let sections = {};
  let previousLength = 0;
  do {
    const target = new URL(page.url());
    if (!onHh(target) || resumeId(target.href) !== item.id) return 'redirect';
    if (await page.locator(challenge).filter({ visible: true }).count()) return 'verification';
    sections = await page.evaluate(professionalSections);
    const length = sections['Опыт работы']?.length ?? 0;
    if (length && previousLength === length) break;
    previousLength = length;
    if (Date.now() >= until) break;
    await page.waitForTimeout(350);
  } while (true);
  const text = Object.entries(sections).map(([title, body]) => title + '\n' + body).join('\n\n');
  if (!text) return 'no_sections';
  item.description = text.slice(0, 10_000);
  item.hasDetails = true;
  return sections['Опыт работы'] ? 'experience' : 'other_sections';
}

export async function scrapeResumesList(page) {
  const deadline = Date.now() + 30_000;
  const response = await page.goto(hhOrigin + resumesPath, { waitUntil: 'domcontentloaded' });
  if (!response?.ok()) throw new Error('HH resume list unavailable');
  await checkPage(page, resumesPath);
  const noResumes = page.locator(empty).or(page.getByText(/^(?:у вас (?:пока |ещё )?нет резюме|резюме пока нет)[.!]?$/i));
  await page.locator(links).or(noResumes).filter({ visible: true }).first().waitFor({ timeout: 8000 });
  await checkPage(page, resumesPath);
  if (!(await page.locator(links).count()) && await noResumes.filter({ visible: true }).count()) return [];

  // Accumulate cards across scrolls, including lists with virtualized rows.
  const all = new Map();
  let stable = 0;
  while (stable < 2) {
    if (Date.now() >= deadline) throw new Error('Incomplete HH resume list');
    await checkPage(page, resumesPath);
    const before = all.size;
    const items = await scrapeResumes(page);
    for (const item of items) all.set(item.id, item);
    stable = before === all.size ? stable + 1 : 0;
    if (stable < 2) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(700);
    }
  }
  await checkPage(page, resumesPath);
  const incompleteCard = await page.locator('[data-qa="resume"], [data-qa="resume-card"], [data-qa="resume-item"]')
    .filter({ visible: true }).evaluateAll((cards, selector) => cards.some((card) => !card.querySelector(selector)), links);
  if (!all.size || incompleteCard || await page.locator('[aria-busy="true"][data-qa*="resume"], [data-qa="pager-next"]:not([disabled]):not([aria-disabled="true"])').filter({ visible: true }).count()) {
    throw new Error('Incomplete HH resume list');
  }
  const stats = {};
  let attempted = 0;
  for (const item of all.values()) {
    if (Date.now() >= deadline) break;
    attempted++;
    let status;
    try {
      status = await readDetails(page, item, deadline);
    } catch (error) {
      status = error?.name === 'TimeoutError' ? 'timeout' : 'navigation_error';
    }
    stats[status] = (stats[status] ?? 0) + 1;
    // Do not continue through sign-in, a challenge, an access denial or a rate limit.
    if (['verification', 'redirect', 'http_401', 'http_403', 'http_429', 'deadline'].includes(status)) break;
  }
  console.info('[resumes] details', JSON.stringify({ ...stats, skipped: all.size - attempted }));
  return [...all.values()];
}
