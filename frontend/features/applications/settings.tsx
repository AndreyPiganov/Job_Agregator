'use client';

import { FormEvent, useEffect, useState } from 'react';
import { api } from './api';
import { stages, type Resume, type Workspace } from './types';

type Props = {
  workspace: Workspace; busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>; reload: () => Promise<void>;
};
type Provider = 'hh' | 'telegram';
type Pairing = { code: string; url: string; expires_in: number };
const trackOptions = { node: 'Node.js / NestJS', go: 'Go', devops: 'DevOps' };

export function ApplicationRules({ workspace, busy, act, reload }: Props) {
  const { settings, connections } = workspace;
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [resumeLoadError, setResumeLoadError] = useState('');
  const [saved, setSaved] = useState(false);
  const liveReady = connections.live_enabled && connections.hh_connected;

  useEffect(() => {
    let active = true;
    void api<Resume[]>('resumes')
      .then((items) => { if (active) setResumes(items); })
      .catch((error: Error) => { if (active) setResumeLoadError(error.message); });
    return () => { active = false; };
  }, []);

  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const mode = data.get('mode')?.toString() || 'draft';
    if (mode === 'auto' && settings.mode !== 'auto' && !window.confirm('Включить автоматические отклики на HH?')) return;
    void act(async () => {
      await api('applications/settings', 'PUT', {
        tracks: data.getAll('tracks'), remote_only: data.get('remote') === 'on',
        minimum_salary_rub: Number(data.get('salary')), minimum_match: Number(data.get('score')),
        daily_limit: Number(data.get('limit')), mode,
        resume_id: data.get('resume') || undefined, hh_resume_id: data.get('hh-resume') || undefined,
      });
      await reload();
      setSaved(true);
    });
  }

  return <section className="card editor stack">
    <h2>Правила откликов</h2>
    <form className="stack" onSubmit={saveSettings} onChange={() => setSaved(false)}>
      <fieldset><legend>Направления</legend>
        {Object.entries(trackOptions).map(([id, name]) =>
          <label key={id} className="checkbox"><input type="checkbox" name="tracks" value={id}
            defaultChecked={settings.tracks.includes(id)} />{name}</label>)}
      </fieldset>
      <div className="fields">
        <label>Минимальная зарплата, ₽<input type="number" min={0} max={10_000_000} name="salary"
          defaultValue={settings.minimum_salary_rub} required /></label>
        <label>Порог мэтча<input type="number" min={85} max={100} name="score" defaultValue={settings.minimum_match} required /></label>
      </div>
      <label className="checkbox"><input type="checkbox" name="remote" defaultChecked={settings.remote_only} />Только удалённо</label>
      <div className="fields">
        <label>Откликов в день<input type="number" min={1} max={20} name="limit" defaultValue={settings.daily_limit} required /></label>
        <label>Режим<select name="mode" defaultValue={settings.mode}>
          <option value="draft">Черновики без отправки</option>
          <option value="manual" disabled={!liveReady}>Отправка по подтверждению</option>
          <option value="auto" disabled={!liveReady}>Автоотклики</option>
        </select></label>
      </div>
      <label>Резюме для анализа<select name="resume" defaultValue={settings.resume_id}>
        <option value="">Не выбрано</option>
        {settings.resume_id && !resumes.some((item) => item.id === settings.resume_id) &&
          <option value={settings.resume_id}>Текущее резюме</option>}
        {resumes.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      {resumeLoadError && <p role="alert">{resumeLoadError}</p>}
      <a href="#resumes">Управлять резюме</a>
      <label>Резюме для отправки на HH<select name="hh-resume" key={settings.hh_resume_id + connections.hh_resume_ids.join(',')}
        defaultValue={settings.hh_resume_id}>
        <option value="">Не выбрано</option>
        {connections.hh_resume_ids.map((id) => <option key={id} value={id}>{id}</option>)}
      </select></label>
      <div className="actions">
        <button disabled={busy}>Сохранить настройки</button>
        {saved && <span role="status">Сохранено</span>}
      </div>
    </form>
  </section>;
}

export function ConnectionCard({ workspace, busy, act, reload, provider, children }: Props & {
  provider: Provider;
  children?: React.ReactNode;
}) {
  const { connections } = workspace;
  const telegram = provider === 'telegram';
  const connected = telegram ? connections.telegram_connected : connections.hh_connected;
  const [pending, setPending] = useState<(Pairing & { expiresAt: number })>();
  const [connectionMessage, setConnectionMessage] = useState('');

  useEffect(() => {
    if (!pending) return;
    if (connected) {
      setPending(undefined);
      return;
    }

    let active = true;
    let timeout: ReturnType<typeof setTimeout>;
    const expiresAt = pending.expiresAt;
    async function check() {
      if (!active) return;
      if (Date.now() >= expiresAt) {
        await reload();
        if (active) {
          setPending(undefined);
          setConnectionMessage('Срок привязки истёк. Нажми «Подключить» ещё раз.');
        }
        return;
      }
      if (!busy) await reload();
      if (active) timeout = setTimeout(check, 5000);
    }
    timeout = setTimeout(check, 3000);
    return () => { active = false; clearTimeout(timeout); };
  }, [pending, connected, busy, reload]);

  function changeConnection() {
    void act(async () => {
      setPending(undefined);
      setConnectionMessage('');
      const path = 'applications/connections/' + provider;
      if (connected) {
        await api(path, 'DELETE');
        await reload();
      } else {
        const result = await api<Pairing>(path, 'POST');
        setPending({ ...result, expiresAt: Date.now() + result.expires_in * 1000 });
      }
    });
  }

  return <section className="card editor stack">
    <div className="actions spread">
      <h2>{telegram ? 'Уведомления в Telegram' : 'HeadHunter'}</h2>
      <span className="pill">{connected ? 'Подключено' : 'Не подключено'}</span>
    </div>
    <p>{telegram
      ? 'Подключи бота и выбери, о каких событиях получать уведомления.'
      : 'Подключи аккаунт hh.ru, чтобы выбрать резюме для отправки откликов.'}</p>
    {!telegram && connected && <p>Резюме в подключённом аккаунте: {connections.hh_resume_ids.length}</p>}
    <button className="secondary" type="button" disabled={busy} onClick={changeConnection}>
      {connected ? 'Отключить' : pending ? 'Начать привязку заново' : 'Подключить'}
    </button>
    {!connected && connectionMessage && <p className="notice" role="status">{connectionMessage}</p>}
    {pending && !connected && <div className="notice stack">
      {telegram
        ? <p><a href={pending.url} target="_blank" rel="noreferrer">Открыть бота в Telegram</a> и нажать Start.</p>
        : <div>
          <p>Запусти <code>npm run connect</code> из <code>backend/hh_browser_service</code> и введи код привязки.</p>
          <code className="pairing-code">{pending.code}</code>
          <p>Телефон или почту и код подтверждения введи в окне hh.ru.</p>
        </div>}
      <p role="status">Ожидаем подтверждения подключения.</p>
    </div>}
    {children}
  </section>;
}

const notifications = [
  { id: 'draft', title: 'Готовые черновики', description: 'Когда для вакансии подготовлено сопроводительное письмо.' },
  { id: 'applied', title: 'Отправленные отклики', description: 'Когда отправка отклика подтверждена.' },
  { id: 'attention', title: 'Вопросы и ошибки отклика', description: 'Когда нужна ручная проверка или результат отправки не подтверждён.' },
  { id: 'invitation', title: 'Приглашения на HH', description: 'Когда приглашение поступило в подключённую почту HeadHunter.' },
];

export function AccountSettings({ workspace, busy, act, reload, updateWorkspace, logout }: Props & {
  updateWorkspace: (workspace: Workspace) => void; logout: () => void;
}) {
  const disabledEvents = workspace.telegram_preferences?.disabled_events ?? [];
  const [disabled, setDisabled] = useState(disabledEvents);
  const [saved, setSaved] = useState(false);
  const [identity, setIdentity] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [exportStatus, setExportStatus] = useState('');
  const rows = workspace.vacancies.filter(({ state }) => !['new', 'analyzing'].includes(state));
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

  return <div className="narrow stack">
    <ConnectionCard {...{ workspace, busy, act, reload }} provider="telegram">
      <form className="stack" onSubmit={save}>
        <fieldset className="notification-fields">
          <legend>События</legend>
          {notifications.map(({ id, title, description }) => <label className="notification-option" key={id}>
            <span>{title}<small>{description}</small></span>
            <input type="checkbox" checked={!disabled.includes(id)} disabled={busy}
              onChange={(event) => {
                const on = event.target.checked;
                setDisabled((current) => on ? current.filter((value) => value !== id) : [...current, id]);
                setSaved(false);
              }} />
          </label>)}
        </fieldset>
        <div className="actions">
          <button type="submit" disabled={busy || !changed}>Сохранить уведомления</button>
          {saved && <span role="status">Настройки сохранены</span>}
        </div>
      </form>
    </ConnectionCard>
    <section className="card editor stack">
      <h2>Интеграции</h2>
      <p>Скачай отклики в CSV для Excel, Google Таблиц или импорта в CRM.</p>
      <div className="actions">
        <button type="button" className="secondary" onClick={exportRows} disabled={rows.length === 0}>Выгрузить отклики</button>
        {exportStatus && <span role="status">{exportStatus}</span>}
        {rows.length === 0 && <span className="list-meta">Откликов пока нет</span>}
      </div>
    </section>
    <section className="card editor stack">
      <h2>Аккаунт Job Aggregator</h2>
      <p>Вход по почте или телефону и паролю.</p>
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={copyId}>Скопировать ID аккаунта</button>
        <button type="button" className="plain" disabled={busy} onClick={logout}>Выйти из аккаунта</button>
      </div>
      {identity && <code>{identity}</code>}
      {copyStatus && <p role="status">{copyStatus}</p>}
    </section>
  </div>;
}

function csvField(value: string | number) {
  const text = String(value).replace(/[\r\n]+/g, ' ');
  const safe = /^[=+\-@\t\r\n]/.test(text.trimStart()) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
