import { Icon } from './visuals';
import { api } from './api';
import type { WorkspacePanelProps } from './types';

const stateKey = 'telegram-oidc-state';
const endpoint = 'applications/telegram/login';

export function telegramCallback() {
  const params = new URLSearchParams(location.search);
  const state = params.get('state');
  if (!state || (!params.has('code') && !params.has('error')) || !sessionStorage.getItem(stateKey)) return;
  const expected = sessionStorage.getItem(stateKey);
  history.replaceState(history.state, '', '/#platforms');
  if (state !== expected) return Promise.reject(new Error('Не удалось подтвердить запрос Telegram.'));
  sessionStorage.removeItem(stateKey);
  const code = params.get('code');
  if (!code) return Promise.reject(new Error('Вход через Telegram отменён.'));
  return api(endpoint, 'POST', { state, code });
}

export function OtherPlatforms({ workspace, busy, act }: WorkspacePanelProps) {
  const connected = workspace.connections.telegram_connected;
  const { telegram_oidc_available: oauth, telegram_bot_available: bot } = workspace.connections;
  function connect() {
    void act(async () => {
      const result = await api<{url:string}>(endpoint, 'POST', {});
      const target = new URL(result.url);
      const state = target.searchParams.get('state');
      if (target.origin !== 'https://oauth.telegram.org' || !state) throw new Error('Не удалось начать вход через Telegram.');
      sessionStorage.setItem(stateKey, state);
      location.assign(target.href);
    });
  }
  return <>
    <section className="card editor stack">
      <div className="actions spread">
        <h2 className="platform-name"><span className="tg-logo"><Icon name="applications" size={19}/></span>Telegram</h2>
        <span className="pill">{connected ? 'Подключено' : 'Не подключено'}</span>
      </div>
      <p>Получай уведомления об откликах и приглашениях в Telegram.</p>
      <div className="actions">
        {!connected && <button type="button" disabled={busy || !oauth} onClick={connect}>Войти через Telegram <Icon name="open" size={16}/></button>}
        {(connected || bot) && <a href="#settings">{connected ? 'Управлять уведомлениями' : 'Подключить через бота'}</a>}
      </div>
      {!connected && !oauth && <small>Вход через Telegram пока не настроен.</small>}
    </section>
    <section className="card editor stack">
      <div className="actions spread">
        <h2 className="platform-name"><span className="platform-logo habr-mark" aria-hidden="true">Х</span>Хабр Карьера</h2>
        <span className="pill">Внешняя площадка</span>
      </div>
      <p>Поиск IT-вакансий и профиль специалиста. Вход по логину и паролю доступен на сайте Хабра.</p>
      <div className="actions"><a className="button-link secondary" href="https://career.habr.com/" target="_blank" rel="noreferrer">Перейти на Хабр Карьеру <Icon name="open" size={16}/></a></div>
    </section>
    <section className="card editor stack">
      <div className="actions spread">
        <h2 className="platform-name"><span className="platform-logo geek-mark" aria-hidden="true">GJ</span>GeekJob</h2>
        <span className="pill">Внешняя площадка</span>
      </div>
      <p>Вакансии в IT и digital. Подключение аккаунта пока недоступно.</p>
      <div className="actions"><a className="button-link secondary" href="https://geekjob.ru/" target="_blank" rel="noreferrer">Открыть GeekJob <Icon name="open" size={16}/></a></div>
    </section>
  </>;
}
