import { browserCapacity, createPublicPool } from './public-pool.js';
import { publicSearch } from './public-search.js';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { applyOnHh, inHhBrowser, resumeIdPattern, verifyAccount } from './hh.js';
import { scrapeResumesList } from './resumes.js';
import { scrapeVacanciesList } from './vacancies.js';
import { sessions, startLogin, finishLogin } from './login.js';
import { habrSessions, startHabr, finishHabr } from './habr-login.js';

const token = process.env.HH_BROWSER_TOKEN;
if (!token || token.length < 24) throw new Error('Set a random HH_BROWSER_TOKEN of at least 24 characters');
const digest = (value) => createHash('sha256').update(value).digest();
const signature = digest(`Bearer ${token}`);
const publicPool = createPublicPool(browserCapacity());
let active = 0;

const log = (...args) => console.log(`[${new Date().toISOString()}] [server]`, ...args);

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    log(`${req.method} ${req.url}: UNHANDLED ${error?.message ?? error}`);
    res.destroy();
  });
});

async function handle(req, res) {
  const respond = (code, data) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  if (req.method === 'GET' && req.url === '/health') return respond(200, { status: 'ok', public_search_slots: publicPool.limit });
  if (req.method !== 'POST' || !['/apply', '/verify', '/resumes', '/vacancies', '/connect/start', '/connect/verify', '/habr/connect/start', '/habr/connect/verify'].includes(req.url))
    return respond(404, { error: 'Not found' });
  if (!timingSafeEqual(digest(req.headers.authorization ?? ''), signature))
    return respond(401, { error: 'Unauthorized' });

  // The resume request includes a JSON-encoded browser state inside the JSON body.
  const maxBodyBytes = req.url === '/resumes' ? 2 * 1024 * 1024 : 320_000;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBodyBytes) return respond(413, { error: 'Request too large' });
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return respond(400, { error: 'Invalid JSON' });
  }
  if (!data || typeof data !== 'object') return respond(400, { error: 'Invalid request' });

  if (req.url === '/connect/start' || req.url === '/connect/verify') {
    if (typeof data.user_id !== 'string' || !data.user_id) return respond(400, { error: 'Missing owner' });
    const starting = req.url === '/connect/start';
    if (active + (starting ? sessions.size : 0) >= 2) return respond(503, { error: 'Browser busy' });
    active++;
    try {
      if (starting) {
        if (typeof data.identifier !== 'string' || !data.identifier.trim() || data.identifier.length > 320)
          return respond(400, { error: 'Invalid identifier' });
        const id = randomUUID();
        log(`/connect/start: start login (identifier=${data.identifier.slice(0, 40)}…)`);
        const result = await startLogin(id, data.identifier, data.user_id);
        log(`/connect/start: codeVisible=${result.codeVisible}`);
        if (!result.codeVisible) return respond(422, { error: 'Unconfirmed start' });
        if (res.destroyed) return sessions.discard(id);
        return respond(200, { connect_id: id, code_visible: true });
      }
      if (typeof data.connect_id !== 'string' || typeof data.code !== 'string' || !/^\d{4,8}$/.test(data.code))
        return respond(400, { error: 'Invalid request' });
      const session = sessions.take(data.connect_id, data.user_id);
      if (!session) return respond(404, { error: 'Connection unavailable' });
      return respond(200, await finishLogin(session, data.code));
    } catch (error) {
      log(`/connect/${starting ? 'start' : 'verify'}: ERROR ${error?.message ?? error}`);
      return respond(502, { error: 'Connection failed' });
    } finally {
      active--;
    }
  }


  // --- Habr Карьера: привязка по email + пароль (без кода из СМС) ---
  if (req.url === '/habr/connect/start' || req.url === '/habr/connect/verify') {
    if (typeof data.user_id !== 'string' || !data.user_id) return respond(400, { error: 'Missing owner' });
    const starting = req.url === '/habr/connect/start';
    if (active + (starting ? habrSessions.size : 0) >= 2) return respond(503, { error: 'Browser busy' });
    active++;
    try {
      if (starting) {
        // Этап 1: открыть форму входа Habr и дождаться её готовности.
        const id = randomUUID();
        log(`/habr/connect/start: open login form`);
        const result = await startHabr(id, data.user_id);
        log(`/habr/connect/start: formReady=${result.formReady}`);
        if (!result.formReady) return respond(422, { error: 'Unconfirmed start' });
        if (res.destroyed) return habrSessions.discard(id);
        return respond(200, { connect_id: id, form_ready: true });
      }
      // Этап 2: ввести email и пароль в уже открытую форму.
      if (typeof data.connect_id !== 'string' || typeof data.email !== 'string' || typeof data.password !== 'string')
        return respond(400, { error: 'Invalid request' });
      const session = habrSessions.take(data.connect_id, data.user_id);
      if (!session) return respond(404, { error: 'Connection unavailable' });
      return respond(200, await finishHabr(session, data.email, data.password));
    } catch (error) {
      log(`/habr/connect/${starting ? 'start' : 'verify'}: ERROR ${error?.message ?? error}`);
      return respond(502, { error: 'Connection failed' });
    } finally {
      active--;
    }
  }

  // --- /vacancies (парсинг вакансий) ---
  if (req.url === '/vacancies') {
    const query = typeof data.query === 'string' ? data.query.slice(0, 200) : '';
    const area = typeof data.area === 'string' ? data.area.slice(0, 10) : '';
    const maxPages = Math.min(Math.max(parseInt(data.max_pages, 10) || 3, 1), 10);
    const pageSize = Math.min(Math.max(parseInt(data.per_page, 10) || 20, 1), 50);
    
    const isPublic = data.public_search === true;
    const release = isPublic ? publicPool.acquire() : null;
    if (isPublic ? !release : active >= 2) return respond(503, { error: 'Browser busy' });
    if (!isPublic) active++;
    try {
      if (isPublic) {
        const ids = list => Array.isArray(list) && list.every(id => typeof id === 'string' && /^[0-9]{1,14}$/.test(id));
        if ((data.ids && (!ids(data.ids) || data.ids.length > 10)) ||
            (data.roles && (!ids(data.roles) || data.roles.length > 100)) ||
            (area && !ids([area])) || !Number.isSafeInteger(data.page ?? 0) || (data.page ?? 0) < 0)
          return respond(400, { error: 'Invalid search' });
        const result = await inHhBrowser({ cookies: [], origins: [] }, page =>
          publicSearch(page, { ...data, query, area }));
        return respond(200, result);
      }
      if (!data.storage_state || typeof data.storage_state !== 'string') {
        return respond(400, { error: 'Invalid session' });
      }
      
      const vacancies = await inHhBrowser(data.storage_state, (page) => 
        scrapeVacanciesList(page, { query, area, maxPages, pageSize })
      );
      
      log(`/vacancies: scraped ${vacancies.length} vacancies`);
      return respond(200, { vacancies, complete: true });
    } catch (error) {
      const reason = error?.publicReason ?? (error?.name === 'TimeoutError' ? 'timeout' :
        error?.message === 'HH search page unavailable' ? 'page_unavailable' : 'browser_error');
      const status = error?.status ?? 0;
      log('/vacancies: failed', reason, 'upstreamStatus', status);
      return respond(502, { error: 'Browser operation failed', reason, status, retryAfter: error?.retryAfter });
    } finally {
      if (release) release();
      else active--;
    }
  }

  // --- /apply, /verify (существующие маршруты) ---
  if (active >= 2) return respond(503, { error: 'Browser busy' });
  if (req.url === '/apply' && process.env.HH_LIVE_SUBMISSIONS !== 'true') {
    return respond(200, { state: 'review', reason: 'Отправка отключена на сервере.' });
  }

  active++;
  try {
    if (!data || typeof data.storage_state !== 'string') return respond(400, { error: 'Invalid session' });
    if (req.url === '/verify') {
      const ids = await inHhBrowser(data.storage_state, verifyAccount);
      return respond(200, { resume_ids: ids });
    }
    if (req.url === '/resumes') {
      const resumes = await inHhBrowser(data.storage_state, scrapeResumesList);
      log('/resumes: imported cards', resumes.length);
      return respond(200, { resumes, complete: true });
    }
    if (!/^[1-9]\d{0,14}$/.test(data.vacancy_id) || !resumeIdPattern.test(data.resume_id) ||
      typeof data.cover_letter !== 'string' || !data.cover_letter.trim() || data.cover_letter.length > 3000) {
      return respond(400, { error: 'Invalid application' });
    }
    return respond(200, await inHhBrowser(data.storage_state, (page) => applyOnHh(page, data)));
  } catch (error) {
    if (req.url === '/resumes') {
      const known = ['HH resume page unavailable', 'HH resume list unavailable', 'Incomplete HH resume list'];
      const reason = error?.name === 'TimeoutError' ? 'timeout' : known.find((msg) => msg === error?.message);
      log('/resumes: failed', reason ?? 'browser error');
    }
    return respond(502, { error: 'Browser operation failed' });
  } finally {
    active--;
  }
}

// Vision-OCR распознаёт картинку долго; requestTimeout должен быть больше,
// иначе клиент видит обрыв раньше ответа.
server.requestTimeout = Number(process.env.HH_BROWSER_REQUEST_TIMEOUT_MS ?? 300_000);
server.headersTimeout = server.requestTimeout + 10_000;
server.listen(3080, '0.0.0.0');
