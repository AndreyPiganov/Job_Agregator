'use client';

import { type FormEvent, useState } from 'react';
import { Identity } from './spectrum';
import { Icon } from './visuals';
import { api } from './api';
import { TelegramLogin } from './platforms';
import { ConnectionCard } from './settings';
import { stages, type Workspace, type WorkspacePanelProps } from './types';

const notifications = [
  { id: 'draft', title: 'Готовые черновики', description: 'Когда для вакансии подготовлено сопроводительное письмо.' },
  { id: 'applied', title: 'Отправленные отклики', description: 'Когда отправка отклика подтверждена.' },
  { id: 'attention', title: 'Вопросы и ошибки отклика', description: 'Когда нужна ручная проверка или результат отправки не подтверждён.' },
  { id: 'invitation', title: 'Приглашения на HH', description: 'Когда приглашение поступило в подключённую почту HeadHunter.' },
];

export function AccountSettings({ name, workspace, busy, act, reload, updateWorkspace, logout }: WorkspacePanelProps & {
  name: string; updateWorkspace: (workspace: Workspace) => void; logout: () => void;
}) {
  const disabledEvents = workspace.telegram_preferences?.disabled_events ?? [];
  const [disabled, setDisabled] = useState(disabledEvents);
  const [saved, setSaved] = useState(false);
  const [identity, setIdentity] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const changed = notifications.some(({ id }) => disabled.includes(id) !== disabledEvents.includes(id));

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act(async () => {
      const state = await api<Workspace>('applications/notifications', 'PUT', { disabled_events: disabled });
      updateWorkspace(state);
      setDisabled(state.telegram_preferences?.disabled_events ?? []);
      setSaved(true);
    });
  }

  function copyId() {
    void act(async () => {
      const principal = await api<{ user_id: string }>('session/me');
      setIdentity(principal.user_id);
      try {
        await navigator.clipboard.writeText(principal.user_id);
        setCopyStatus('ID скопирован.');
      } catch {
        setCopyStatus('Выдели ID и скопируй его вручную.');
      }
    });
  }

  const muted = notifications.every(item => disabled.includes(item.id));
  function toggleAll() {
    setDisabled(current => [
      ...current.filter(value => !notifications.some(item => item.id === value)),
      ...(muted ? [] : notifications.map(item => item.id)),
    ]);
    setSaved(false);
  }

  return <div className="section-grid account-layout">
    <div className="stack">
      <TelegramLogin {...{ workspace, busy, act, reload }}/>
      {!workspace.connections.telegram_connected && workspace.connections.telegram_bot_available &&
        <details className="card editor"><summary>Подключить через бота Telegram</summary>
          <ConnectionCard {...{ workspace, busy, act, reload }} provider="telegram"/>
        </details>}
      <section className="card editor stack">
        <div className="actions spread">
          <h2>Уведомления в Telegram</h2>
          <button type="button" className="plain" disabled={busy} onClick={toggleAll}>{muted ? 'Включить все' : 'Выключить все'}</button>
        </div>
        {!workspace.connections.telegram_connected && <p>Выбери события заранее. Уведомления начнут приходить после привязки Telegram.</p>}
        <form className="stack" onSubmit={save}>
          {['Отклики', 'Переписка и встречи'].map((group, index) => <fieldset key={group} className="notification-fields">
            <legend>{group}</legend>
            {notifications.filter(item => (item.id === 'invitation') === (index === 1)).map(({ id, title, description }) => <label className="notification-option" key={id}>
              <span>{title}<small>{description}</small></span>
              <input type="checkbox" checked={!disabled.includes(id)} disabled={busy}
                onChange={(event) => {
                  const on = event.target.checked;
                  setDisabled((current) => on ? current.filter((value) => value !== id) : [...current, id]);
                  setSaved(false);
                }} />
            </label>)}
          </fieldset>)}
          <div className="actions">
            <button type="submit" disabled={busy || !changed}>Сохранить уведомления</button>
            {saved && <span role="status">Настройки сохранены</span>}
          </div>
        </form>
      </section>
      {workspace.connections.telegram_connected && <ConnectionCard {...{ workspace, busy, act, reload }} provider="telegram"/>}
    </div>
    <div className="stack">
      <section className="card editor stack">
        <div className="actions spread"><Identity name={name} subtitle="Мой аккаунт"/>
          <span className="pill">{workspace.connections.ai_available ? 'ИИ подключён' : 'Без ИИ'}</span>
        </div>
        <p>Вход по почте или телефону и паролю.</p>
        <div className="actions spread">
          <a href="#resumes">Личные данные и контакты <Icon name="right" size={16}/></a>
          <span className="list-meta">{workspace.connections.telegram_connected ? 'Telegram привязан' : 'Telegram не привязан'}</span>
        </div>
        <div className="stack account-actions">
          <button type="button" className="plain" disabled={busy} onClick={copyId}><Icon name="copy" size={17}/>Скопировать ID аккаунта</button>
          <button type="button" className="plain" disabled={busy} onClick={logout}><Icon name="logout" size={17}/>Выйти из аккаунта</button>
        </div>
        {identity && <code>{identity}</code>}
        {copyStatus && <p role="status">{copyStatus}</p>}
      </section>
      <section className="card editor stack">
        <h2>Интеграции</h2>
        <details><summary>Выгрузка для CRM и таблиц</summary><p>В CSV попадут отклики из последних 100 карточек панели, включая черновики.</p>
        <ExportApplications workspace={workspace} /></details>
      </section>
    </div>
  </div>;
}

function csvField(value: string | number) {
  const text = String(value).replace(/[\r\n]+/g, ' ');
  const safe = /^[=+\-@\t\r\n]/.test(text.trimStart()) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function ExportApplications({ workspace }: { workspace: Workspace }) {
  const [exportStatus, setExportStatus] = useState('');
  const rows = workspace.vacancies.filter(({ state }) => !['new', 'analyzing'].includes(state));
  function exportRows() {
    const data = rows.map((row) => [row.title, row.url, stages[row.state] ?? row.state, row.score ?? '', row.updated_at]);
    const header = ['Вакансия', 'Ссылка', 'Статус', 'Совпадение', 'Обновлено'];
    const csv = [header, ...data].map((row) => row.map(csvField).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'job-aggregator-applications.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus('Файл подготовлен.');
  }

  return <div className="actions">
    <button type="button" className="secondary" onClick={exportRows} disabled={!rows.length} title="Все отклики из рабочего списка">
      <Icon name="download" size={16}/>Выгрузить CSV</button>
    {exportStatus && <span role="status">{exportStatus}</span>}
  </div>;
}
