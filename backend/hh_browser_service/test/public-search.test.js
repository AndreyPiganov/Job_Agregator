import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project, publicSearch, searchURL } from '../src/public-search.js';

test('skip an isolated restricted vacancy and continue, never ignore a challenge', async () => {
  let url;
  let captcha = false;
  const page = {
    goto: async next => {
      url = next;
      const code = next.endsWith('/1') ? 403 : 404;
      return { status: () => code, ok: () => false };
    },
    url: () => url,
    waitForTimeout: async () => {},
    locator: () => ({ filter: () => ({ count: async () => Number(captcha) }) }),
  };
  const result = await publicSearch(page, { ids: ['1', '2'] });
  assert.deepEqual(result.details, [
    { id: '1', restricted: true, description: '' },
    { id: '2', description: '' },
  ]);
  captcha = true;
  await assert.rejects(publicSearch(page, { ids: ['1'] }), { publicReason: 'captcha' });
});

test('worldwide search accepts an empty Go slice and preserves multiple roles', () => {
  const all = new URL(searchURL({ roles: null }));
  assert.equal(all.searchParams.has('area'), false);
  const p = new URL(searchURL({ area: '40', roles: ['96','156'], fresh: true, page: 2 })).searchParams;
  assert.deepEqual(p.getAll('professional_role'), ['96','156']);
  assert.equal(p.get('area'),'40');
  assert.equal(p.get('search_period'),'1');
  assert.equal(p.get('page'),'2');
});

test('public search exports only selected fields and unions regions with countries', () => {
  const data = project({
    searchClusters: { area: { groups: { 2: {} } } },
    vacancySearchResult: { totalResults: 40, paging: {next:{disabled:false}}, vacancies:[
      {vacancyId: 7, area:{path:'.113.2.'}, lastChangeTime:{'@timestamp':42}, compensation:{mode:'HOUR',from:10}, privateField:'omit'}
    ]},
  });
  assert.deepEqual(data.areas,['2','113']);
  assert.equal(data.cards[0].changed,42);
  assert.equal(data.cards[0].from,undefined);
  assert.equal('privateField' in data.cards[0],false);
  assert.equal(data.next,true);
});
