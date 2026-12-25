import { hhDomain, hhOrigin } from './hh.js';

const searchPath = '/search/vacancy';
const vacancyLinks = 'a[href^="/vacancy/"], a[href*="hh.ru/vacancy/"]';
const challenge = 'input[name*="captcha"], iframe[src*="captcha"], [data-qa*="captcha"]';

function onHh(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && hhDomain.test(url.hostname);
}

export async function checkPage(page, path, response) {
  const url = new URL(page.url());
  const actual = url.pathname.replace(/\/$/, '');
  const status = response?.status?.() ?? 0;
  let reason;
  if (/captcha/i.test(actual) || await page.locator(challenge).filter({ visible: true }).count()) reason = 'captcha';
  else if (/login/i.test(actual)) reason = 'login_redirect';
  else if (status === 429) reason = 'rate_limited';
  else if (!onHh(url) || actual !== path) reason = 'unexpected_redirect';
  else if ([401, 403, 451].includes(status)) reason = 'access_denied';
  else if (response && !response.ok()) reason = 'upstream_http';
  if (reason) {
    const retryAfter = response?.headers?.()['retry-after'];
    throw Object.assign(new Error('HH search page unavailable'), { publicReason: reason, status, retryAfter });
  }
}

// Scrape vacancy list from search results
export async function scrapeVacanciesList(page, options = {}) {
  const { vacancies } = await scrapePages(page, options);
  return vacancies;
}

export async function scrapePublicPage(page, options) {
  return scrapePages(page, { ...options, maxPages: 1 });
}

async function scrapePages(page, { startPage = 0, query = '', area = '', maxPages = 3, pageSize = 20 } = {}) {
  const allVacancies = [];
  
  let hasNext = false;
  for (let pageNum = startPage; pageNum < startPage + maxPages; pageNum++) {
    // Build search URL
    const params = new URLSearchParams();
    if (query) params.set('text', query);
    if (area) params.set('area', area);
    params.set('page', String(pageNum));
    params.set('per_page', String(pageSize));
    
    const searchUrl = `${hhOrigin}${searchPath}?${params.toString()}`;
    
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await checkPage(page, searchPath);
    
    // Wait for vacancy links to appear
    await page.locator(vacancyLinks).first().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
    
    // Extract vacancies from the page
    const vacancies = await page.evaluate((linksSelector) => {
      const results = [];
      const links = document.querySelectorAll(linksSelector);
      
      for (const link of Array.from(links)) {
        const href = link.getAttribute('href');
        if (!href) continue;
        
        // Extract vacancy ID from href
        const match = href.match(/\/vacancy\/([a-z0-9_-]+)/i);
        if (!match) continue;
        
        const vacancyId = match[1];
        const url = new URL(href, 'https://hh.ru');
        
        // Try to find the vacancy card container
        const card = link.closest('[data-qa="serp-item"], [data-qa="vacancy-card"], article, .vacancy-card');
        
        // Extract title
        let title = link.textContent?.trim();
        if (!title && card) {
          const titleEl = card.querySelector('[data-qa="serp-item__title"], h2, h3, [class*="title"]');
          title = titleEl?.textContent?.trim();
        }
        
        // Extract company name
        let companyName = '';
        if (card) {
          const companyEl = card.querySelector('[data-qa="serp-item__company-name"], [data-qa="vacancy-card__company-name"], [class*="company"]');
          companyName = companyEl?.textContent?.trim() || '';
        }
        
        // Extract city/location
        let city = '';
        if (card) {
          const locationEl = card.querySelector('[data-qa="serp-item__location"], [data-qa="vacancy-card__location"], [class*="location"], [class*="city"]');
          city = locationEl?.textContent?.trim() || '';
        }
        
        // Extract salary
        let salaryFrom = null;
        let salaryTo = null;
        let currency = null;
        
        if (card) {
          const salaryEl = card.querySelector('[data-qa="serp-item__salary"], [data-qa="vacancy-card__salary"], [class*="salary"]');
          if (salaryEl) {
            const text = salaryEl.textContent || '';
            // Try to parse salary range like "от 100 000 до 200 000 руб."
            const fromMatch = text.match(/от\s+([\d\s]+)(?:\s*([A-Z]{3}|руб\.?))?/i);
            const toMatch = text.match(/до\s+([\d\s]+)(?:\s*([A-Z]{3}|руб\.?))?/i);
            
            if (fromMatch) {
              salaryFrom = parseInt(fromMatch[1].replace(/\s/g, ''), 10);
              currency = fromMatch[2] === 'руб.' || fromMatch[2] === 'RUB' ? 'RUB' : currency;
            }
            if (toMatch) {
              salaryTo = parseInt(toMatch[1].replace(/\s/g, ''), 10);
              currency = toMatch[2] === 'руб.' || toMatch[2] === 'RUB' ? 'RUB' : currency;
            }
          }
        }
        
        // Extract description preview
        let description = '';
        if (card) {
          const descEl = card.querySelector('[data-qa="serp-item__snippet"], [data-qa="vacancy-card__description"], [class*="snippet"]');
          description = descEl?.textContent?.trim() || '';
        }
        
        results.push({
          id: vacancyId,
          link: `https://hh.ru/vacancy/${vacancyId}`,
          title: title || '',
          company_name: companyName || '',
          city: city || '',
          description: description || '',
          salary_from: salaryFrom,
          salary_to: salaryTo,
          currency: currency,
        });
      }
      
      return results;
    }, vacancyLinks);
    
    allVacancies.push(...vacancies);
    
    // Check if there's a next page
    hasNext = await page.locator('a[data-qa="pager-next"], a[rel="next"]').first().isVisible().catch(() => false);
    if (!hasNext) break;
  }
  
  return { vacancies: allVacancies, hasNext };
}

// Scrape single vacancy details
export async function scrapeVacancyDetails(page, vacancyId) {
  const vacancyUrl = `${hhOrigin}/vacancy/${vacancyId}`;
  
  const response = await page.goto(vacancyUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  if ([404, 410].includes(response?.status())) return null;
  await checkPage(page, `/vacancy/${vacancyId}`, response);
  
  const details = await page.evaluate(() => {
    // Extract title
    const titleEl = document.querySelector('[data-qa="vacancy-title"], h1, [class*="vacancy-title"]');
    const title = titleEl?.textContent?.trim() || '';
    
    // Extract company name
    const companyEl = document.querySelector('[data-qa="vacancy-company-name"], [data-qa="employer-name"], a[href*="/employer/"]');
    const companyName = companyEl?.textContent?.trim() || '';
    
    // Extract city/location
    const locationEl = document.querySelector('[data-qa="vacancy-location"], [class*="location"], [class*="city"]');
    const city = locationEl?.textContent?.trim() || '';
    
    // Extract salary
    let salaryFrom = null;
    let salaryTo = null;
    let currency = null;
    
    const salaryEl = document.querySelector('[data-qa="vacancy-salary"], [class*="salary"]');
    if (salaryEl) {
      const text = salaryEl.textContent || '';
      const fromMatch = text.match(/от\s+([\d\s]+)(?:\s*([A-Z]{3}|руб\.?))?/i);
      const toMatch = text.match(/до\s+([\d\s]+)(?:\s*([A-Z]{3}|руб\.?))?/i);
      
      if (fromMatch) {
        salaryFrom = parseInt(fromMatch[1].replace(/\s/g, ''), 10);
        currency = fromMatch[2] === 'руб.' || fromMatch[2] === 'RUB' ? 'RUB' : currency;
      }
      if (toMatch) {
        salaryTo = parseInt(toMatch[1].replace(/\s/g, ''), 10);
        currency = toMatch[2] === 'руб.' || toMatch[2] === 'RUB' ? 'RUB' : currency;
      }
    }
    
    const archived = Boolean(
      document.querySelector('[data-qa="vacancy-archive-message"], [data-qa="vacancy-title-archived-text"], [data-qa="vacancy-archive-description"]'),
    );

    // Old description extraction (kept commented for rollback):
    // const descEl = document.querySelector('[data-qa="vacancy-description"]') ?? document.querySelector('.vacancy-description');
    // const description = descEl?.innerText?.trim() || descEl?.textContent?.trim() || '';
    const descEl = document.querySelector('[data-qa="vacancy-description"]') ?? document.querySelector('.vacancy-description');
    let description = descEl?.innerText?.trim() || descEl?.textContent?.trim() || '';
    if (!description && !archived) {
      for (const script of document.querySelectorAll?.('script[type="application/ld+json"]') ?? []) {
        try {
          const parsed = JSON.parse(script.textContent || '');
          const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed];
          const job = items.find((entry) => entry && (entry['@type'] === 'JobPosting' || (Array.isArray(entry['@type']) && entry['@type'].includes('JobPosting'))));
          if (typeof job?.description === 'string' && job.description.trim()) {
            description = job.description.trim();
            break;
          }
        } catch {
          // Ignore malformed JSON-LD blocks.
        }
      }
    }
    
    return {
      archived,
      title,
      company_name: companyName,
      city,
      salary_from: salaryFrom,
      salary_to: salaryTo,
      currency,
      description,
    };
  });

  return {
    id: vacancyId,
    link: `https://hh.ru/vacancy/${vacancyId}`,
    ...details,
  };
}
