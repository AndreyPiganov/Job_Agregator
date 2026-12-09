'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { formats, stages, type Vacancy, type Workspace } from './types';
import { SettingsPanel } from './settings';

type View = 'vacancies' | 'drafts' | 'history' | 'settings';
const views: Record<View, string> = { vacancies: 'Вакансии', drafts: 'Черновики', history: 'История', settings: 'Настройки' };
const history = new Set(['queued', 'approved', 'sending', 'applied', 'unknown', 'failed']);
const drafts = new Set(['draft', 'review']);

export async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  if (res.status === 401 && path !== 'session/login' && path !== 'session/register') {
    throw new SessionExpired('Войди в аккаунт');
  }
  if (!res.ok) {
    const message = Array.isArray(data.message) ? data.message.join('. ') : data.message;
    throw new Error(message || 'Операцию не удалось выполнить.');
  }
  return data as T;
}

class SessionExpired extends Error {}

export function Dashboard() {
  const [workspace, setWorkspace] = useState<Workspace | null | undefined>();
  const [view, setView] = useState<View>('vacancies');
  const [selected, setSelected] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Vacancy>();
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const reload = useCallback(async () => {
    try {
      setWorkspace(await api<Workspace>('applications'));
    } catch (error) {
      if (error instanceof SessionExpired) setWorkspace(null);
      else setMessage((error as Error).message);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      if (error instanceof SessionExpired) setWorkspace(null);
      else setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const identifier = String(form.get('identifier') ?? '').trim();
    const password = String(form.get('password') ?? '');
    void act(async () => {
      if (registering) {
        await api('session/register', 'POST', {
          ...(identifier.includes('@') ? { email: identifier } : { phone_number: identifier }),
          password,
          first_name: String(form.get('first_name') ?? '').trim(),
          last_name: String(form.get('last_name') ?? '').trim(),
          enrollment_token: String(form.get('enrollment_token') ?? '').trim() || undefined,
        });
        setRegistering(false);
      } else {
        await api('session/login', 'POST', { identifier, password });
      }
      await reload();
    });
  }

  if (!workspace) {
    return <main className="entry">
      <div className="login card">
        <Brand />
        <h1>{registering ? 'Создать аккаунт' : 'Панель откликов'}</h1>
        {workspace === undefined
          ? <><p role="status">{message || 'Загрузка…'}</p><button className="secondary" onClick={reload}>Обновить</button></>
          : <form key={String(registering)} onSubmit={authenticate} className="stack">
            {registering && <div className="fields">
              <label>Имя<input name="first_name" autoComplete="given-name" maxLength={100} required /></label>
              <label>Фамилия<input name="last_name" autoComplete="family-name" maxLength={100} required /></label>
            </div>}
            <label>Почта или телефон
              <input name="identifier" autoComplete="username" maxLength={320}
                placeholder={registering ? 'name@example.com или +79991234567' : undefined} required />
            </label>
            <label>Пароль
              <input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'}
                minLength={registering ? 12 : undefined} maxLength={72}
                placeholder={registering ? 'Минимум 12 символов' : undefined} required />
            </label>
            {registering && <details>
              <summary>Есть код приглашения?</summary>
              <label>Код приглашения<input name="enrollment_token" type="password" maxLength={512} autoComplete="off" /></label>
            </details>}
            {message && <p role="alert" className="notice">{message}</p>}
            <button disabled={busy} type="submit">{registering
              ? (busy ? 'Создаём аккаунт…' : 'Зарегистрироваться')
              : (busy ? 'Вход…' : 'Войти')}</button>
            <button className="secondary" disabled={busy} type="button" onClick={() => {
              setRegistering(!registering);
              setMessage('');
            }}>{registering ? 'Вернуться ко входу' : 'Создать аккаунт'}</button>
          </form>}
      </div>
    </main>;
  }

  const visible = workspace.vacancies.filter((item) =>
    view === 'history' ? history.has(item.state) : view === 'drafts' ? drafts.has(item.state) : true);
  const vacancy = visible.find((item) => item.id === selected) ?? visible[0];
  const ready = workspace.connections.live_enabled && workspace.connections.hh_connected && workspace.settings.mode !== 'draft';

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(async () => {
      const saved = await api<Vacancy>('applications/vacancies', 'POST', {
        url: form.get('url'), title: form.get('title'), description: form.get('description'),
        work_format: form.get('format'), salary_max_rub: Number(form.get('salary') || 0),
      });
      setSelected(saved.id);
      setAdding(false);
      await reload();
    });
  }

  return <div className="shell">
    <aside className="sidebar">
      <Brand />
      <nav aria-label="Разделы панели">
        {(Object.keys(views) as View[]).map((id) =>
          <button key={id} type="button" className={view === id ? 'selected' : 'plain'}
            aria-current={view === id ? 'page' : undefined}
            onClick={() => { setView(id); setAdding(false); setEditing(undefined); setMessage(''); }}>
            {views[id]}
          </button>)}
      </nav>
      <div className="sidebar-footer">
        <span className="status-dot" data-active={ready} />{ready ? 'Отправка включена' : 'Отправка выключена'}
        <button className="plain" onClick={() => void act(async () => {
          await api('session/logout', 'POST');
          setWorkspace(null);
        })}>Выйти</button>
      </div>
    </aside>
    <main>
      <header className="page-header">
        <div><h1>{views[view]}</h1>
          {view !== 'settings' && <p>{visible.length} в списке</p>}</div>
        <div className="actions">
          <button className="secondary" type="button" disabled={busy} onClick={() => void act(reload)}>Обновить</button>
          {view === 'vacancies' && <button type="button" onClick={() => { setEditing(undefined); setAdding(!adding); }}>
            {adding ? 'Закрыть форму' : 'Добавить вакансию'}
          </button>}
        </div>
      </header>
      {message && <p className="notice" role="alert">{message}</p>}
      {view === 'settings' ? <SettingsPanel workspace={workspace} busy={busy} act={act} reload={reload} /> : <>
        {adding && <VacancyForm key={editing?.id ?? 'new'} vacancy={editing} save={add} busy={busy} />}
        <div className="workspace">
          <div className="card list" aria-label="Вакансии">
            {visible.length === 0 && <p className="empty">{view === 'vacancies' ? 'Добавь первую вакансию HeadHunter.' : 'Список пока пуст.'}</p>}
            {visible.map((row) => <button key={row.id} type="button" className="list-item"
              aria-pressed={vacancy?.id === row.id} onClick={() => setSelected(row.id)}>
              <span className="list-title">{row.title}</span>
              <span className="list-meta">{stages[row.state] ?? row.state}
                {row.score !== undefined && <> · {row.score}/100</>}</span>
            </button>)}
          </div>
          {vacancy && <VacancyDetails key={vacancy.id + vacancy.updated_at} row={vacancy} ready={ready}
            busy={busy} act={act} reload={reload} edit={() => { setEditing(vacancy); setAdding(true); }} />}
        </div>
      </>}
    </main>
  </div>;
}

function Brand() {
  return <div className="brand"><span aria-hidden="true">JA</span> Job Aggregator</div>;
}

function VacancyForm({ vacancy, busy, save }: { vacancy?: Vacancy; busy: boolean; save: (event: FormEvent<HTMLFormElement>) => void }) {
  return <form className="card editor stack" onSubmit={save}>
    <h2>Вакансия HeadHunter</h2>
    <label>Ссылка на HH<input name="url" type="url" defaultValue={vacancy?.url} readOnly={Boolean(vacancy)}
      required placeholder="https://hh.ru/vacancy/123456789" /></label>
    <label>Название<input name="title" maxLength={240} defaultValue={vacancy?.title} /></label>
    <label>Описание и требования<textarea name="description" rows={4} maxLength={20_000} defaultValue={vacancy?.description} /></label>
    <div className="fields">
      <label>Верхняя граница зарплаты, ₽<input name="salary" type="number" min={0} max={10_000_000}
        defaultValue={vacancy?.salary_max_rub || undefined} /></label>
      <label>Формат<select name="format" defaultValue={vacancy?.work_format ?? 'unknown'}>
        {Object.entries(formats).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
    </div>
    <button disabled={busy}>Сохранить</button>
  </form>;
}

function VacancyDetails({ row, ready, busy, act, reload, edit }: {
  row: Vacancy; ready: boolean; busy: boolean; act: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>; edit: () => void;
}) {
  const [letter, setLetter] = useState(row.cover_letter);
  const editable = ['new', 'draft', 'review', 'failed'].includes(row.state);
  const prefix = 'applications/vacancies/' + row.id;
  const updateLetter = (submit: boolean) => {
    if (submit && !window.confirm('Поставить этот отклик с письмом в очередь отправки на HeadHunter?')) return;
    void act(async () => {
      await api(prefix + (submit ? '/submit' : '/letter'), submit ? 'POST' : 'PUT', { cover_letter: letter });
      await reload();
    });
  };
  return <article className="card detail stack">
    <div className="actions spread"><span className="pill">{stages[row.state] ?? row.state}</span>
      {row.score !== undefined && <span className="match">{row.score}<small>/100</small></span>}</div>
    <h2>{row.title}</h2>
    <p>{[formats[row.work_format], row.salary_max_rub && `до ${row.salary_max_rub.toLocaleString('ru-RU')} ₽`].filter(Boolean).join(' · ')}</p>
    <a href={row.url} target="_blank" rel="noreferrer">Открыть на HeadHunter</a>
    {row.reason && <p className="notice">{row.reason}</p>}
    {row.gaps.length > 0 && <div><h3>Пробелы</h3><ul>{row.gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul></div>}
    {row.description && <details><summary>Описание вакансии</summary><p className="preserve">{row.description}</p></details>}
    <label>Сопроводительное<textarea rows={8} maxLength={3000} readOnly={!editable} value={letter}
      onChange={(event) => setLetter(event.target.value)} /></label>
    {editable && <div className="actions">
      <button className="secondary" disabled={busy} onClick={() => void act(async () => {
        await api(prefix + '/draft', 'POST');
        await reload();
      })}>Проанализировать</button>
      <button className="secondary" disabled={busy || !letter.trim()} onClick={() => updateLetter(false)}>Сохранить письмо</button>
      {ready && <button disabled={busy || !letter.trim()} onClick={() => updateLetter(true)}>Отправить отклик</button>}
      <button className="plain" onClick={edit}>Изменить карточку</button>
    </div>}
  </article>;
}
