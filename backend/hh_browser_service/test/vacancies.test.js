import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { scrapeVacancyDetails } from '../src/vacancies.js';

function fixture(description) {
  const document = {
    querySelector(selector) {
      if (selector === '[data-qa="vacancy-description"]') return description;
      if (selector.includes('[class*="description"]')) return { innerText: 'Опыт работы' };
      return null;
    },
  };
  return {
    goto: async () => {},
    url: () => 'https://hh.ru/vacancy/123',
    locator: () => ({ filter: () => ({ count: async () => 0 }) }),
    evaluate: fn => runInNewContext('(' + fn.toString() + ')()', { document }),
  };
}

test('reads the description text instead of metadata or HTML', async () => {
  const page = fixture({ innerText: '  Обязанности  ', innerHTML: '<p>Обязанности</p>' });
  assert.equal((await scrapeVacancyDetails(page, '123')).description, 'Обязанности');
});

test('missing description stays empty', async () => {
  assert.equal((await scrapeVacancyDetails(fixture(null), '123')).description, '');
});

test('public browser failures distinguish CAPTCHA, access denial and rate limit', async () => {
  for (const [status, visible, reason] of [[403, 1, 'captcha'], [403, 0, 'access_denied'], [429, 0, 'rate_limited'], [503, 0, 'upstream_http']]) {
    const page = fixture(null);
    page.goto = async () => ({ status: () => status, ok: () => false });
    page.locator = () => ({ filter: () => ({ count: async () => visible }) });
    await assert.rejects(scrapeVacancyDetails(page, '123'), { publicReason: reason, status });
  }
});
