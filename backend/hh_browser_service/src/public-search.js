import { hhOrigin } from './hh.js';
import { checkPage, scrapeVacancyDetails } from './vacancies.js';

export function searchURL({ query, area, roles = [], page = 0, fresh }) {
  const url = new URL('/search/vacancy', hhOrigin);
  const p = url.searchParams;
  if (query) p.set('text', query);
  if (area) p.set('area', area);
  for (const id of roles ?? []) p.append('professional_role', id);
  p.set('page', String(page));
  p.set('items_on_page', '100');
  p.set('order_by', 'publication_time');
  if (fresh) p.set('search_period', '1');
  return url.href;
}

export function project(state) {
  const result = state.vacancySearchResult;
  const groups = state.professionalRoleTree?.items ?? [];
  const areas = new Set(Object.keys(state.searchClusters?.area?.groups ?? {}));
  const cards = result.vacancies.map(v => {
    const path = (v.area?.path ?? '').split('.').filter(Boolean);
    if (path[0]) areas.add(path[0]);
    const pay = v.compensation?.mode === 'MONTH' ? v.compensation : {};
    return {
      id: String(v.vacancyId), title: v.name, company: v.company?.name, city: v.area?.name,
      changed: v.lastChangeTime?.['@timestamp'] ?? v.publicationTime?.['@timestamp'],
      published: v.publicationTime?.['@timestamp'], roles: (v.professionalRoleIds ?? []).flatMap(r => r.professionalRoleId).map(String),
      from: pay.from, to: pay.to, currency: pay.currencyCode, gross: pay.gross,
    };
  });
  return {
    cards, areas: [...areas].filter(a => /^\d+$/.test(a)),
    groups: groups.map(g => ({ name: g.text, ids: g.items.map(i => String(i.id)) })),
    total: result.totalResults, limit: state.vacancySearchDictionaries?.maxSearchResult ?? 2000,
    next: result.paging?.next?.disabled === false,
  };
}

export async function publicSearch(page, data) {
  if (data.ids) {
    const details = [];
    for (const id of data.ids) {
      if (details.length) await page.waitForTimeout(5000);
      try {
        const item = await scrapeVacancyDetails(page, id);
        // Old detail push (kept commented for rollback):
        // details.push({ id, description: item?.description?.slice(0, 10000) ?? '' });
        details.push({
          id,
          ...(item?.archived ? { archived: true } : {}),
          description: item?.description?.slice(0, 10000) ?? '',
        });
      } catch (error) {
        if (error?.publicReason !== 'access_denied' || error.status !== 403 || error.retryAfter) throw error;
        details.push({ id, restricted: true, description: '' });
      }
    }
    return { details };
  }
  const response = await page.goto(searchURL(data), { waitUntil: 'domcontentloaded', timeout: 20000 });
  await checkPage(page, '/search/vacancy', response);
  if (!response?.ok()) throw new Error('HH search page unavailable');
  const raw = await page.locator('template#HH-Lux-InitialState').evaluate(t => t.content.textContent);
  return project(JSON.parse(raw));
}
