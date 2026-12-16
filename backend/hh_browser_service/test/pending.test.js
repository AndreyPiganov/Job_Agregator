import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PendingConnections, acceptsAccount } from '../src/credentials.js';

test('only the owner can consume a pending connection, exactly once', () => {
  const store = new PendingConnections();
  const session = { browser: new EventEmitter() };
  store.add('id', 'owner', session);
  assert.equal(store.take('id', 'other'), undefined);
  assert.equal(store.take('id', 'owner'), session);
  assert.equal(store.take('id', 'owner'), undefined);
  assert.equal(store.size, 0);
});

test('expired or disconnected handles are released', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const store = new PendingConnections(10);
  const browser = new EventEmitter();
  browser.close = t.mock.fn(async () => {});
  store.add('id', 'owner', { browser });
  t.mock.timers.tick(10);
  assert.equal(store.size, 0);
  assert.equal(browser.close.mock.callCount(), 1);
  store.add('next', 'owner', { browser });
  browser.emit('disconnected');
  assert.equal(store.size, 0);
});

test('empty resumes require independent account evidence on a successful, unblocked page', () => {
  const page = { url: 'https://hh.ru/applicant/resumes', ok: true, resumeCount: 0 };
  assert.equal(acceptsAccount(page), false);
  assert.equal(acceptsAccount({ ...page, signedIn: true }), true);
  assert.equal(acceptsAccount({ ...page, resumeCount: 1 }), true);
  for (const change of [{ ok: false }, { blocked: true }, { url: 'https://hh.ru/login' }, { url: 'https://example.org/applicant/resumes' }])
    assert.equal(acceptsAccount({ ...page, signedIn: true, ...change }), false);
});
