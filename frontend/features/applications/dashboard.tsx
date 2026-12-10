'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, SessionExpired } from './api';
import { VacancyCatalog, type CatalogVacancy } from './catalog';
import { ResumesPanel } from './resumes';
import { formats, stages, type Vacancy, type Workspace } from './types';
import { AccountSettings } from './account-settings';
import { ApplicationRules, ConnectionCard } from './settings';

const views = {
  vacancies: 'Вакансии',
  applications: 'Отклики',
  messages: 'Переписка',
  resumes: 'Резюме',
  platforms: 'Площадки',
  settings: 'Настройки',
};
type View = keyof typeof views;
const vacancyTabs = { feed: 'Общая лента', matched: 'Под резюме', saved: 'Мои вакансии' };
const applicationTabs = { all: 'Все', drafts: 'Черновики', queue: 'В работе', sent: 'Отправленные', review: 'На проверку' };
const platformTabs = { sources: 'Подключения', rules: 'Правила откликов' };
const applicationGroups: Record<Exclude<keyof typeof applicationTabs, 'all'>, string[]> = {
  drafts: ['draft'],
  queue: ['queued', 'approved', 'sending'],
  sent: ['applied'],
  review: ['review', 'unknown', 'failed'],
};
const applicationStates = new Set(Object.values(applicationGroups).flat());
const descriptions: Record<View, string> = {
  vacancies: 'Найди вакансии в общей ленте или вернись к уже добавленным.',
  applications: 'Следи за черновиками, отправкой и тем, что требует твоего внимания.',
  messages: 'Открывай диалоги с работодателями и подключай уведомления о приглашениях.',
  resumes: 'Импортируй опыт и навыки и выбери резюме для оценки вакансий.',
  platforms: 'Управляй подключениями и правилами отправки откликов.',
  settings: 'Управляй своим аккаунтом и уведомлениями.',
};

export function Dashboard() {
  const [workspace, setWorkspace] = useState<Workspace | null | undefined>();
  const [view, setView] = useState<View>('vacancies');
  const [vacancyTab, setVacancyTab] = useState<keyof typeof vacancyTabs>('feed');
  const [applicationTab, setApplicationTab] = useState<keyof typeof applicationTabs>('all');
  const [platformTab, setPlatformTab] = useState<keyof typeof platformTabs>('sources');
  const [search, setSearch] = useState('');
  const [minimumScore, setMinimumScore] = useState(0);
  const [sort, setSort] = useState('newest');
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const [selected, setSelected] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Vacancy>();
  const [catalogVacancy, setCatalogVacancy] = useState<CatalogVacancy>();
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

  useEffect(() => {
    function syncView() {
      const section = window.location.hash.slice(1);
      setView(Object.hasOwn(views, section) ? section as View : 'vacancies');
      setAdding(false);
      setEditing(undefined);
      setCatalogVacancy(undefined);
      setMessage('');
    }
    syncView();
    window.addEventListener('hashchange', syncView);
    return () => window.removeEventListener('hashchange', syncView);
  }, []);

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

  const showCatalog = view === 'vacancies' && vacancyTab === 'feed';
  const showWorkspace = view === 'applications' || (view === 'vacancies' && !showCatalog);
  const term = search.trim().toLocaleLowerCase('ru-RU');
  const visible = workspace.vacancies.filter((item) => {
    if (view === 'applications') {
      const inGroup = applicationTab === 'all'
        ? applicationStates.has(item.state)
        : applicationGroups[applicationTab].includes(item.state);
      if (!inGroup) return false;
    }
    if (view === 'vacancies' && vacancyTab === 'matched' && item.score === undefined) return false;
    return item.title.toLocaleLowerCase('ru-RU').includes(term) && (item.score ?? 0) >= minimumScore;
  }).sort((left, right) => {
    const newest = right.updated_at.localeCompare(left.updated_at);
    if (sort === 'match') return (right.score ?? -1) - (left.score ?? -1) || newest;
    return sort === 'oldest' ? -newest : newest;
  });
  const vacancy = visible.find((item) => item.id === selected) ?? visible[0];
  const ready = workspace.connections.live_enabled && workspace.connections.hh_connected && workspace.settings.mode !== 'draft';
  const panel = { workspace, busy, act, reload };

  function closeForm() {
    setAdding(false);
    setEditing(undefined);
    setCatalogVacancy(undefined);
  }

  function startVacancy(row?: CatalogVacancy) {
    setVacancyTab('saved');
    setSearch('');
    setMinimumScore(0);
    setEditing(undefined);
    setCatalogVacancy(row);
    setAdding(true);
  }

  function logout() {
    void act(async () => {
      await api('session/logout', 'POST');
      setWorkspace(null);
      closeForm();
    });
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act(async () => {
      const saved = await api<Vacancy>('applications/vacancies', 'POST', {
        url: form.get('url'), title: form.get('title'), description: form.get('description'),
        work_format: form.get('format'), salary_max_rub: Number(form.get('salary') || 0),
      });
      setSelected(saved.id);
      closeForm();
      await reload();
    });
  }

  return <div className="shell">
    <aside className="sidebar">
      <Brand />
      <nav aria-label="Разделы панели">
        {(Object.keys(views) as View[]).map((id) =>
          <a key={id} href={'#' + id}
            aria-current={view === id ? 'page' : undefined}
            onClick={() => { setSearch(''); setMinimumScore(0); }}>
            {views[id]}
          </a>)}
      </nav>
      <div className="sidebar-footer">
        <span className="status-dot" data-active={ready} />{ready ? 'Отправка включена' : 'Отправка выключена'}
        <button className="plain" type="button" onClick={logout}>Выйти</button>
      </div>
    </aside>
    <main>
      <header className="page-header">
        <div><h1>{views[view]}</h1>
          <p>{descriptions[view]}</p></div>
        <div className="actions">
          {(view === 'vacancies' || view === 'applications') &&
            <button className="secondary" type="button" disabled={busy}
              onClick={() => showCatalog ? setCatalogRefresh((value) => value + 1) : void act(reload)}>Обновить</button>}
          {view === 'vacancies' && <button type="button" onClick={() => adding ? closeForm() : startVacancy()}>
            {adding ? 'Закрыть форму' : 'Добавить вакансию'}
          </button>}
        </div>
      </header>
      {message && <p className="notice" role="alert">{message}</p>}
      {view === 'vacancies' && <SectionOptions options={vacancyTabs} active={vacancyTab} label="Виды вакансий"
        change={(tab) => { setVacancyTab(tab); closeForm(); }} />}
      {view === 'applications' && <SectionOptions options={applicationTabs} active={applicationTab} label="Статусы откликов"
        change={(tab) => { setApplicationTab(tab); closeForm(); }} />}
      {view === 'platforms' && <>
        <SectionOptions options={platformTabs} active={platformTab} label="Настройки площадок" change={setPlatformTab} />
        {platformTab === 'rules' ? <div className="narrow"><ApplicationRules {...panel} /></div>
          : <div className="narrow stack">
            <ConnectionCard {...panel} provider="hh" />
            <section className="card editor stack">
              <div className="actions spread"><h2>Работа России</h2><span className="pill">Источник ленты</span></div>
              <p>Если источник включён в парсере, его вакансии появятся в общей ленте. Отклик доступен на сайте площадки.</p>
            </section>
          </div>}
      </>}
      {view === 'messages' && <div className="narrow stack">
        <section className="card editor stack">
          <h2>Диалоги на hh.ru</h2>
          <p>Сообщения и анкеты доступны в личном кабинете HeadHunter. Синхронизация диалогов пока не подключена.</p>
          <div className="actions"><a className="button-link" href="https://hh.ru/applicant/negotiations"
            target="_blank" rel="noreferrer">Открыть переписку на hh.ru</a></div>
        </section>
        <section className="card editor stack">
          <h2>Приглашения</h2>
          <p>Приглашения из подключённой почты HH можно получать в Telegram.</p>
          <div className="actions"><a href="#settings">Уведомления в Telegram</a></div>
        </section>
      </div>}
      {view === 'resumes' && <ResumesPanel workspace={workspace} busy={busy} act={act} updateWorkspace={setWorkspace} />}
      {view === 'settings' && <AccountSettings {...panel} logout={logout} updateWorkspace={setWorkspace} />}
      {showCatalog && <VacancyCatalog savedLinks={workspace.vacancies.map((row) => row.url)}
        prepare={startVacancy} refresh={catalogRefresh} />}
      {showWorkspace && <>
        {adding && <VacancyForm key={editing?.id ?? catalogVacancy?.id ?? 'new'} vacancy={editing}
          catalogVacancy={catalogVacancy} save={add} busy={busy} />}
        <div className="card filter-bar">
          <label>Название вакансии<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>Совпадение<select value={minimumScore} onChange={(event) => setMinimumScore(Number(event.target.value))}>
            <option value={0}>Любое</option><option value={70}>От 70%</option>
            <option value={85}>От 85%</option><option value={95}>От 95%</option>
          </select></label>
          <label>Сортировка<select value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="newest">Сначала новые</option><option value="oldest">Сначала старые</option>
            <option value="match">По совпадению</option>
          </select></label>
        </div>
        <div className="workspace">
          <div className="card list" aria-label={views[view]}>
            {visible.length === 0 && <p className="empty">{term || minimumScore
              ? 'Нет результатов с такими фильтрами.'
              : view === 'vacancies' && vacancyTab === 'matched'
                ? 'Здесь появятся добавленные вакансии, для которых рассчитано совпадение с резюме.'
                : 'Список пока пуст.'}</p>}
            {visible.map((row) => <button key={row.id} type="button" className="list-item"
              aria-pressed={vacancy?.id === row.id} onClick={() => setSelected(row.id)}>
              <span className="list-title">{row.title}</span>
              <span className="list-meta">{stages[row.state] ?? row.state}
                {row.score !== undefined && <> · {row.score}/100</>}</span>
            </button>)}
          </div>
          {vacancy && <VacancyDetails key={vacancy.id + vacancy.updated_at} row={vacancy} ready={ready}
            busy={busy} act={act} reload={reload} edit={() => { setCatalogVacancy(undefined); setEditing(vacancy); setAdding(true); }} />}
        </div>
      </>}
    </main>
  </div>;
}

function SectionOptions<Key extends string>({ options, active, label, change }: {
  options: Record<Key, string>; active: Key; label: string; change: (key: Key) => void;
}) {
  return <div className="section-options" role="group" aria-label={label}>
    {(Object.keys(options) as Key[]).map((key) =>
      <button key={key} type="button" aria-pressed={active === key} onClick={() => change(key)}>{options[key]}</button>)}
  </div>;
}

function Brand() {
  return <div className="brand"><span aria-hidden="true">JA</span> Job Aggregator</div>;
}

function VacancyForm({ vacancy, catalogVacancy, busy, save }: {
  vacancy?: Vacancy; catalogVacancy?: CatalogVacancy; busy: boolean; save: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const catalogSalary = catalogVacancy?.currency === 'RUB' ? catalogVacancy.salary_to ?? catalogVacancy.salary : undefined;
  return <form className="card editor stack" onSubmit={save}>
    <h2>Вакансия HeadHunter</h2>
    <label>Ссылка на HH<input name="url" type="url" defaultValue={vacancy?.url ?? catalogVacancy?.link} readOnly={Boolean(vacancy)}
      required placeholder="https://hh.ru/vacancy/123456789" /></label>
    <label>Название<input name="title" maxLength={240} defaultValue={vacancy?.title ?? catalogVacancy?.title.slice(0, 240)} /></label>
    <label>Описание и требования<textarea name="description" rows={4} maxLength={20_000}
      defaultValue={vacancy?.description ?? catalogVacancy?.description.slice(0, 20_000)} /></label>
    <div className="fields">
      <label>Верхняя граница зарплаты, ₽<input name="salary" type="number" min={0} max={10_000_000}
        defaultValue={vacancy?.salary_max_rub || (catalogSalary && catalogSalary <= 10_000_000 ? Math.floor(catalogSalary) : undefined)} /></label>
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
