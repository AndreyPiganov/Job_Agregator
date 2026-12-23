// Управление pending-сессиями входа на Habr Карьеру.
// Отличается от hh/login.js тем, что вход идёт по email+пароль (без кода из СМС),
// поэтому этап finish принимает учётные данные, а не код подтверждения.

import { PendingConnections } from './credentials.js';
import { startHabrLogin, finishHabrLogin, verifyHabrAccount } from './habr.js';

export const habrSessions = new PendingConnections();

const log = (...args) => console.log(`[${new Date().toISOString()}] [habr-login]`, ...args);

/**
 * Этап 1: открыть страницу входа Habr и дождаться формы email/пароль.
 * Браузер остаётся открытым, сессия сохраняется по connectId.
 */
export async function startHabr(connectId, owner) {
  const session = await startHabrLogin();
  habrSessions.add(connectId, owner, session);
  log(`session started: ${connectId}`);
  return { formReady: true };
}

/**
 * Этап 2: ввести email и пароль, нажать «Войти»,
 * дождаться подтверждения входа и собрать storage_state.
 */
export async function finishHabr(session, email, password) {
  try {
    const result = await finishHabrLogin(session, email, password);
    log(`login finished: verified=${result.verified}`);
    return result;
  } catch (error) {
    log(`login failed: ${error?.message ?? error}`);
    throw error;
  }
}

/** Проверяет сохранённую сессию Habr: вход подтверждён? */
export async function verifyHabr(state) {
  const { inHabrBrowser } = await import('./habr.js');
  return inHabrBrowser(state, verifyHabrAccount);
}