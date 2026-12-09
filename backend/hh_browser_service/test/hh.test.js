import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { applyOnHh, sanitizeStorage, verifyAccount, waitForHhLogin } from '../src/hh.js';

test('storage state keeps HH data only', () => {
  const parsed = sanitizeStorage({
    cookies: [{ domain: '.hh.ru' }, { domain: 'other.example' }, { domain: 'hh.ru.example' }],
    origins: [{ origin: 'https://hh.ru' }, { origin: 'http://hh.ru' }, { origin: 'https://example.com' }],
  });
  assert.deepEqual(parsed, { cookies: [{ domain: '.hh.ru' }], origins: [{ origin: 'https://hh.ru' }] });
});

test('interactive pairing waits until the signed-in resume page appears', async (t) => {
  let signedIn = false;
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/applicant/resumes' && signedIn) return res.end('<a href="/resume/test-resume">Resume</a>');
    if (req.url === '/applicant/resumes') {
      res.writeHead(302, { location: '/login' });
      return res.end();
    }
    return res.end('Waiting for the user to finish signing in');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  let completed = false;
  const pairing = waitForHhLogin(page, { origin, timeout: 5000 }).then((ids) => {
    completed = true;
    return ids;
  });
  await page.waitForURL(origin + '/login');
  assert.equal(completed, false);
  signedIn = true;
  await page.goto(origin + '/applicant/resumes');
  assert.deepEqual(await pairing, ['test-resume']);
});

test('browser confirms success, pauses on a challenge, and never retries ambiguous delivery', async (t) => {
  let submissions = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (url.pathname === '/applicant/resumes') return res.end('<a href="/resume/test-resume">Resume</a>');
    if (req.method === 'POST') {
      submissions++;
      res.end(url.searchParams.get('vacancyId') === '11' ? '<p>Отклик отправлен</p>' : '<p>Пожалуйста, подождите</p>');
      return;
    }
    if (url.pathname === '/vacancy/13') {
      res.statusCode = 403;
      return res.end('<input name="captcha" />');
    }
    if (url.pathname.startsWith('/vacancy/')) {
      const id = url.pathname.split('/').at(-1);
      return res.end(`<a data-qa="vacancy-response-link-top" href="/applicant/vacancy_response?vacancyId=${id}">Откликнуться</a>`);
    }
    const question = url.searchParams.get('vacancyId') === '14' ? '<input name="question" />' : '';
    return res.end(`<form data-qa="vacancy-response-form" method="POST">
      <select name="resumeId"><option value="different-resume">Other</option><option value="test-resume">Resume</option></select>
      <textarea name="letter"></textarea>${question}
      <button data-qa="vacancy-response-submit">Отправить</button>
    </form>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(2500);
  assert.deepEqual(await verifyAccount(page, origin), ['test-resume']);
  const send = (id) => applyOnHh(page, { vacancy_id: id, resume_id: 'test-resume', cover_letter: 'Тестовое письмо' }, origin);
  assert.equal((await send('11')).state, 'applied');
  assert.equal((await send('12')).state, 'unknown');
  assert.equal((await send('13')).pause, true);
  assert.equal((await send('14')).state, 'review');
  assert.equal(submissions, 2);
});
