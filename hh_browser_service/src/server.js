import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { applyOnHh, inHhBrowser, resumeIdPattern, verifyAccount } from './hh.js';

const token = process.env.HH_BROWSER_TOKEN;
if (!token || token.length < 24) throw new Error('Set a random HH_BROWSER_TOKEN of at least 24 characters');
const digest = (value) => createHash('sha256').update(value).digest();
const signature = digest(`Bearer ${token}`);
let active = 0;

const server = createServer(async (req, res) => {
  const respond = (code, data) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  if (req.method === 'GET' && req.url === '/health') return respond(200, { status: 'ok' });
  if (req.method !== 'POST' || !['/apply', '/verify'].includes(req.url)) return respond(404, { error: 'Not found' });
  if (!timingSafeEqual(digest(req.headers.authorization ?? ''), signature)) return respond(401, { error: 'Unauthorized' });
  if (active >= 2) return respond(503, { error: 'Browser busy' });
  if (req.url === '/apply' && process.env.HH_LIVE_SUBMISSIONS !== 'true') {
    return respond(200, { state: 'review', reason: 'Отправка отключена на сервере.' });
  }

  active++;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 320_000) return respond(413, { error: 'Request too large' });
      chunks.push(chunk);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data.storage_state !== 'string') return respond(400, { error: 'Invalid session' });
    if (req.url === '/verify') {
      const ids = await inHhBrowser(data.storage_state, verifyAccount);
      return respond(200, { resume_ids: ids });
    }
    if (!/^[1-9]\d{0,14}$/.test(data.vacancy_id) || !resumeIdPattern.test(data.resume_id) ||
      typeof data.cover_letter !== 'string' || !data.cover_letter.trim() || data.cover_letter.length > 3000) {
      return respond(400, { error: 'Invalid application' });
    }
    return respond(200, await inHhBrowser(data.storage_state, (page) => applyOnHh(page, data)));
  } catch {
    return respond(502, { error: 'Browser operation failed' });
  } finally {
    active--;
  }
});

server.requestTimeout = 12_000;
server.listen(3080, '0.0.0.0');
