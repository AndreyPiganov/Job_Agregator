import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { scrapeResumesList } from '../src/resumes.js';

const listUrl = 'https://hh.ru/applicant/resumes';
const first = 'https://hh.ru/resume/test-id-one';

test('HH resume import (offline browser fixtures)', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  let list;
  let details;
  const visited = [];
  await page.route('**/*', (route) => {
    const url = route.request().url();
    visited.push(url);
    const html = (body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    if (url === 'https://spb.hh.ru/applicant/profile/me') return html(
      '<article data-qa="resume-card"><a href="https://spb.hh.ru/resume/test-id-one">Backend</a></article>');
    if (url === listUrl) return typeof list === 'string' ? html(list) : route.fulfill(list);
    if (url === first && details) return html(details);
    if (url.endsWith('/resume/missing-01')) return route.fulfill({ status: 404 });
    if (url === first) return html('<div data-qa="resume-block-experience">Node.js developer<br><div>Развернуть</div></div>' +
      '<span data-qa="skills-element">SQL</span><div data-qa="resume-block-education">University</div>' +
      '<div data-qa="resume-contacts">Private phone</div>');
    if (url.endsWith('/resume/test-id-two')) return route.fulfill({ status: 403 });
    return route.abort();
  });

  await t.test('canonical links, lazy cards, duplicate actions, optional fields and private data', async () => {
    list = '<a href="/resume/test-id-one/edit">Edit</a>' +
      '<article data-qa="resume"><h2 data-qa="resume-title"><a href="/resume/test-id-one?from=list"> Backend </a></h2>' +
      '<div data-qa="count-new-views"><span class="count--n">1 234</span></div>' +
      '<div data-qa="new-invitations">5</div></article>' +
      '<a href="https://hh.ru.fake/resume/external">External</a>' +
      '<a href="/resume/test-id-one/similar">Similar</a>' +
      '<script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend", ' +
      '\'<a href="/applicant/resumes/test-id-two/edit">DevOps</a>\'),200)</script>';
    const rows = await scrapeResumesList(page);
    assert.deepEqual(visited, [listUrl, first, 'https://hh.ru/resume/test-id-two']);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      id: 'test-id-one', title: 'Backend', description: 'Опыт работы\nNode.js developer\n\nНавыки\nSQL\n\nОбразование\nUniversity',
      hasDetails: true, views: 1234, invitations: 5, url: first,
    });
    assert.equal(rows[1].title, 'DevOps');
    assert.equal(rows[1].views, null);
  });
  await t.test('allows an HH regional redirect to the owner profile', async () => {
    // Playwright routes only the first URL in an HTTP redirect chain.
    // Substitute the destination before navigation to keep all requests offline.
    const regionalPage = {
      goto: (url, opts) => page.goto(url === listUrl ? 'https://spb.hh.ru/applicant/profile/me' : url, opts),
      url: () => page.url(), locator: page.locator.bind(page), getByText: page.getByText.bind(page),
      evaluate: page.evaluate.bind(page), waitForTimeout: page.waitForTimeout.bind(page),
    };
    const rows = await scrapeResumesList(regionalPage);
    assert.deepEqual(rows.map((item) => item.url), [first]);
  });
  await t.test('reads delayed professional sections after a missing resume and ignores contacts', async () => {
    list = '<a href="/resume/missing-01">Missing</a><a href="/resume/test-id-one">Backend</a>';
    details = '<div data-qa="resume-block-header">Private name</div><div id="body"></div>' +
      '<script>setTimeout(()=>document.getElementById("body").innerHTML=`' +
      '<section><div><h2><span>Опыт работы</span><span> — 3 года</span></h2><button>Изменить</button></div>' +
      '<article><h3>Company A</h3><p>Разработчик</p><p>2024–2026</p></article>' +
      '<article><h3>Company B</h3><p>Стажёр</p></article></section>' +
      '<section><h2>Ключевые навыки</h2><div>NestJS</div></section>' +
      '<section><h2>Контакты</h2><p>Private phone</p></section>`,1750)</script>';
    const rows = await scrapeResumesList(page);
    assert.equal(rows[1].hasDetails, true);
    assert.match(rows[1].description, /Опыт работы.*Company A.*Разработчик.*2024–2026.*Company B.*Стажёр.*Навыки.*NestJS/s);
    assert.doesNotMatch(rows[1].description, /Private|Изменить|Контакты/);
    details = undefined;
  });
  await t.test('stops detail requests on denial and never treats a summary as experience', async () => {
    list = '<a href="/resume/test-id-two">DevOps</a>' +
      '<article><a href="/resume/test-id-one">Backend</a><p data-qa="title-description">Обновлено вчера</p></article>';
    const start = visited.length;
    const rows = await scrapeResumesList(page);
    assert.deepEqual(visited.slice(start), [listUrl, 'https://hh.ru/resume/test-id-two']);
    assert.equal(rows[1].description, 'Обновлено вчера');
    assert.ok(!rows[1].hasDetails);
  });
  await t.test('only an explicit empty state clears the list', async () => {
    list = '<div data-qa="resumes-empty">Нет резюме</div>';
    assert.deepEqual(await scrapeResumesList(page), []);
    for (const response of [{ status: 403 }, { status: 429 }, '<input type="password">', '<input name="captcha">']) {
      list = response;
      await assert.rejects(scrapeResumesList(page), /unavailable/);
    }
  });
});
