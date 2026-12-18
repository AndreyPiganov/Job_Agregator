import { hhDomain } from './hh.js';

// Pending browser handles cannot survive a restart. Never persist contact details.
export class PendingConnections {
  #entries = new Map();
  constructor(ttl = 600_000) {
    this.ttl = ttl;
  }
  get size() { return this.#entries.size; }

  add(id, owner, browserSession) {
    const expires = Date.now() + this.ttl;
    const timer = setTimeout(() => this.discard(id), this.ttl);
    timer.unref();
    this.#entries.set(id, { owner, expires, timer, browserSession });
    browserSession.browser.once('disconnected', () => this.#remove(id));
  }

  #remove(id) {
    const item = this.#entries.get(id);
    if (!item) return;
    clearTimeout(item.timer);
    this.#entries.delete(id);
    return item.browserSession;
  }

  discard(id) {
    const session = this.#remove(id);
    if (session) void session.browser.close().catch(() => {});
  }

  take(id, owner) {
    const item = this.#entries.get(id);
    if (!item || !owner || item.owner !== owner) return;
    if (Date.now() >= item.expires) return this.discard(id);
    return this.#remove(id);
  }
}

export function acceptsAccount({ ok, url, blocked, signedIn, resumeCount }) {
  if (!ok || blocked || !url) return false;
  const target = new URL(url);
  // HH редиректит hh.ru → spb.hh.ru (региональный поддомен) и на /applicant/resumes
  // может перенаправить на /applicant/profile/me. Поэтому проверяем через hhDomain
  // и не требуем строгого pathname — достаточно presence резюме или признака входа.
  const isHh = target.protocol === 'https:' && !target.port && hhDomain.test(target.hostname);
  return isHh && (resumeCount > 0 || signedIn === true);
}
