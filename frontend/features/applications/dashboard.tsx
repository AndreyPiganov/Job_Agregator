'use client';

import { Identity, SearchSummary } from './spectrum';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Brand, Icon, ThemeSwitch } from './visuals';
import { Overview, Market, Calendar, useMeetings } from './overview';
import { PersonalData, useProfileName } from './personal-data';
import { Pagination } from './pagination';
import { ExportApplications } from './account-settings';
import { api, SessionExpired } from './api';
import { VacancyCatalog, type CatalogVacancy } from './catalog';
import { VacancyBadges, VacancyDescription } from './vacancy-view';
import { ResumesPanel } from './resumes';
import { formats, stages, type Vacancy, type Workspace } from './types';
import { AccountSettings } from './account-settings';
import { OtherPlatforms, telegramCallback } from './platforms';
import { ApplicationRules, ConnectionCard, HabrConnectionCard } from './settings';

const views = {
  today: 'Сегодня',
  vacancies: 'Вакансии',
  applications: 'Отклики',
  messages: 'Переписка',
  interviews: 'Собеседования',
  resumes: 'Резюме',
  platforms: 'Площадки',
  market: 'Рынок',
  settings: 'Настройки',
};
type View = keyof typeof views;
const vacancyTabs = { feed: 'Общая лента', matched: 'Под резюме', saved: 'Мои вакансии', ai: 'ИИ-рекомендации' };
const applicationTabs = { all: 'Все', drafts: 'Черновики', queue: 'В работе', sent: 'Отправлено', review: 'На проверку' };
const platformTabs = { sources: 'Подключения', rules: 'Правила откликов' };
const applicationGroups: Record<Exclude<keyof typeof applicationTabs, 'all'>, string[]> = {
  drafts: ['draft'],
  queue: ['queued', 'approved', 'sending'],
  sent: ['applied'],
  review: ['review', 'unknown', 'failed'],
};
const applicationStates = new Set(Object.values(applicationGroups).flat());
const statusIcons = { all: 'platforms', drafts: 'resumes', queue: 'clock', sent: 'applications', review: 'attention' } as const;

function inGroup(item: Vacancy, group: keyof typeof applicationTabs) {
  return group === 'all' ? applicationStates.has(item.state) : applicationGroups[group].includes(item.state);
}

function ApplicationTabs({ rows, active, change }: {
  rows: Vacancy[]; active: keyof typeof applicationTabs; change: (tab: keyof typeof applicationTabs) => void;
}) {
  return <div className="card metrics application-tabs" role="group" aria-label="Статусы откликов">
    {(Object.keys(applicationTabs) as (keyof typeof applicationTabs)[]).map(key =>
      <button key={key} className="metric" type="button" aria-pressed={active === key} onClick={() => change(key)}>
        <span className={'tile ' + statusIcons[key]}><Icon name={statusIcons[key]} size={17}/></span>
        <span>{applicationTabs[key]}<strong>{rows.filter(row => inGroup(row, key)).length}</strong></span>
      </button>)}
  </div>;
}

function RulesSummary({ settings, edit }: { settings: Workspace['settings']; edit: () => void }) {
  return <aside className="card editor stack rules-summary">
    <h2 className="actions"><span className="tile"><Icon name="filters"/></span>Правила откликов</h2>
    <dl>
      <div><dt>Режим</dt><dd>{settings.mode === 'draft' ? 'Черновики' : settings.mode === 'auto' ? 'Автоматически' : 'С подтверждением'}</dd></div>
      <div><dt>Совпадение</dt><dd>от {settings.minimum_match}%</dd></div>
      <div><dt>Зарплата</dt><dd>{settings.minimum_salary_rub ? 'от ' + settings.minimum_salary_rub.toLocaleString('ru-RU') + ' ₽' : 'Любая'}</dd></div>
      <div><dt>Лимит в день</dt><dd>{settings.daily_limit}</dd></div>
    </dl>
    <button type="button" className="secondary" onClick={edit}>Изменить правила <Icon name="right" size={16}/></button>
  </aside>;
}

export function Dashboard() {
  const [workspace, setWorkspace] = useState<Workspace | null | undefined>();
  const [view, setView] = useState<View>('today');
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
  const [showPassword, setShowPassword] = useState(false);
  const [menu, setMenu] = useState(false);
  const profileName = useProfileName(Boolean(workspace));
  const calendar = useMeetings(Boolean(workspace));
  const [calendarDay, setCalendarDay] = useState('');
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [parsing, setParsing] = useState(false);

  const reload = useCallback(async () => {
    try {
      setWorkspace(await api<Workspace>('applications'));
    } catch (error) {
      if (error instanceof SessionExpired) setWorkspace(null);
      else setMessage((error as Error).message);
    }
  }, []);

  const parseVacancies = useCallback(async () => {
    setParsing(true);
    setMessage('');
    try {
      // Start async parsing
      const startResult = await api<{ taskId: string; status: string }>('vacancies/parse', 'POST', {});
      setMessage('Парсинг запущен...');
      
      while (true) {
        const task = await api<{
          status: string;
          pages?: number;
          queued?: number;
          pendingDetails?: number;
          skippedVacancies?: number;
          error?: string;
        }>(`vacancies/parse/${startResult.taskId}`, 'GET');
        
        if (task.status === 'completed') {
          setMessage(`Поиск завершён. Добавлено в очередь ${task.queued ?? 0}. Всего ожидают загрузки описания — ${task.pendingDetails ?? 0}.`);
          await reload();
          break;
        } else if (task.status === 'failed') {
          setMessage(`Ошибка парсинга: ${task.error ?? 'неизвестная ошибка'}`);
          break;
        }
        setMessage(`Страниц обработано — ${task.pages ?? 0} · Передано на загрузку — ${task.queued ?? 0}`);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    } catch (error) {
      if (error instanceof SessionExpired) setWorkspace(null);
      else setMessage((error as Error).message);
    } finally {
      setParsing(false);
    }
  }, [reload]);

  useEffect(() => {
    function syncView() {
      const section = window.location.hash.slice(1);
      setView(Object.hasOwn(views, section) ? section as View : 'today');
      setMenu(false);
      if (section !== 'interviews') setCalendarDay('');
      if (section !== 'platforms') setPlatformTab('sources');
      setSearch('');
      setMinimumScore(0);
      window.scrollTo(0, 0);
      setAdding(false);
      setEditing(undefined);
      setCatalogVacancy(undefined);
      setMessage('');
    }
    const callback = telegramCallback();
    syncView();
    if (callback) {
      void callback.catch((error:Error) => setMessage(error.message)).finally(reload);
    } else {
      void reload();
    }
    window.addEventListener('hashchange', syncView);
    return () => window.removeEventListener('hashchange', syncView);
  }, [reload]);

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
      <div className="entry-tools"><ThemeSwitch /></div>
      <section className="login-side">
        <Brand />
        <div className="login card">
          <h1>{registering ? 'Создать аккаунт' : 'Вход в кабинет'}</h1>
          {workspace === undefined
            ? <><p role="status">{message || 'Загрузка…'}</p><button className="secondary" onClick={reload}>Обновить</button></>
            : <form key={String(registering)} onSubmit={authenticate} className="stack">
              {registering && <div className="fields">
                <label>Имя<input name="first_name" autoComplete="given-name" maxLength={100} required /></label>
                <label>Фамилия<input name="last_name" autoComplete="family-name" maxLength={100} required /></label>
              </div>}
              <label>Почта или телефон
                <input name="identifier" autoComplete="username" maxLength={320}
                  placeholder="name@example.com" required />
              </label>
              <label>Пароль
                <span className="password"><input name="password" type={showPassword ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'}
                  minLength={registering ? 12 : undefined} maxLength={72}
                  placeholder={registering ? 'Минимум 12 символов' : 'Введи пароль'} required />
                  <button className="icon-btn" type="button" aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                    onClick={() => setShowPassword(!showPassword)}><Icon name={showPassword ? 'hide' : 'eye'} /></button></span>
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
                setShowPassword(false); setRegistering(!registering);
                setMessage('');
              }}>{registering ? 'Вернуться ко входу' : 'Создать аккаунт'}</button>
            </form>}
        </div>
      </section>
    </main>;
  }

  const showCatalog = view === 'vacancies' && vacancyTab === 'feed';
  const showWorkspace = view === 'applications' || (view === 'vacancies' && !showCatalog && vacancyTab !== 'ai');
  const term = search.trim().toLocaleLowerCase('ru-RU');
  const visible = workspace.vacancies.filter((item) => {
    if (view === 'applications' && !inGroup(item, applicationTab)) return false;
    if (view === 'vacancies' && vacancyTab === 'matched' && item.score === undefined) return false;
    return item.title.toLocaleLowerCase('ru-RU').includes(term) && (item.score ?? 0) >= minimumScore;
  }).sort((left, right) => {
    const newest = right.updated_at.localeCompare(left.updated_at);
    if (sort === 'match') return (right.score ?? -1) - (left.score ?? -1) || newest;
    return sort === 'oldest' ? -newest : newest;
  });
  const pageSize = view === 'applications' ? 6 : 10;
  const selectedIndex = Math.max(0, visible.findIndex((item) => item.id === selected));
  const listPage = Math.floor(selectedIndex / pageSize) + 1;
  const shown = visible.slice((listPage - 1) * pageSize, listPage * pageSize);
  const vacancy = visible[selectedIndex];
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
      setShowPassword(false);
      setMenu(false);
      window.location.hash = 'today';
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

  const vacancyOptions = <SectionOptions options={vacancyTabs} active={vacancyTab} label="Виды вакансий"
    change={(tab) => { setVacancyTab(tab); setSelected(''); closeForm(); }} />;

  return <div className="shell">
    <div className="mobile-bar"><button type="button" aria-expanded={menu} className="icon-btn"
      aria-label="Меню" onClick={() => setMenu(!menu)}><Icon name={menu ? 'close' : 'menu'} /></button><Brand /><ThemeSwitch /></div>
    {menu && <button className="veil" aria-label="Закрыть меню" onClick={() => setMenu(false)} />}
    <aside className="sidebar" data-open={menu} onKeyDown={(e) => { if (e.key === 'Escape') setMenu(false); }}>
      <Brand />
      <nav aria-label="Разделы панели">
        {(Object.keys(views) as View[]).map((id) =>
          <div key={id}>
            {id === 'today' && <small>Главное</small>}
            {id === 'resumes' && <small>Мой поиск</small>}
            <a href={'#' + id} aria-current={view === id ? 'page' : undefined}
              onClick={() => {
                setMenu(false);
                setSearch(''); setMinimumScore(0);
                if (id === 'vacancies') { setVacancyTab('feed'); closeForm(); }
                if (id === 'applications') setApplicationTab('all');
                if (id === 'platforms') setPlatformTab('sources');
              }}>
              <Icon name={id} size={20} />{views[id]}
              {id === 'applications' && workspace.vacancies.some((row) => applicationGroups.review.includes(row.state)) &&
                <b>{workspace.vacancies.filter((row) => applicationGroups.review.includes(row.state)).length}</b>}
            </a>
          </div>)}
      </nav>
      <div className="theme-row"><ThemeSwitch labeled /></div>
      <div className="sidebar-footer">
        <a href="#settings" aria-label="Мой профиль"><Identity name={profileName} subtitle="Мой профиль"/></a>
        <button className="icon-btn" type="button" title="Выйти" aria-label="Выйти" onClick={logout}><Icon name="logout" /></button>
      </div>
    </aside>
    <main className={'page view-' + view}>
      {view !== 'resumes' && view !== 'interviews' && <header className="page-header">
        <div><h1>{views[view]}</h1>
          {view === 'today' && <p className="date">{new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}</p>}</div>
        <div className="actions">
          {view === 'applications' && <ExportApplications workspace={workspace} />}
          {(view === 'vacancies' || view === 'applications' || view === 'today') &&
            <button className="secondary refresh-list" type="button" aria-label="Обновить" disabled={busy}
              onClick={() => showCatalog ? setCatalogRefresh((value) => value + 1) : void act(reload)}><Icon name="refresh" size={16}/><span>Обновить</span></button>}
          {view === 'vacancies' && <>
            <button className="secondary" type="button" disabled={parsing} onClick={() => void parseVacancies()}>
              <Icon name="refresh" size={16}/>{parsing ? 'Парсинг...' : 'Запустить парсинг'}
            </button>
            <button className="secondary" type="button" onClick={() => adding ? closeForm() : startVacancy()}>
              <Icon name={adding ? 'close' : 'plus'} size={17}/>{adding ? 'Закрыть форму' : 'Добавить вакансию'}
            </button>
          </>}
        </div>
      </header>}
      {message && <p className="notice" role="alert">{message}</p>}
      {view === 'today' && <Overview workspace={workspace} ready={ready} meetings={calendar.meetings}
        openDay={setCalendarDay} openGroup={(group) => {
          if (group === 'saved') setVacancyTab(group);
          else setApplicationTab(group);
        }}
        openRules={() => setPlatformTab('rules')} openVacancies={() => setVacancyTab('feed')}
        openRow={(row) => { setSelected(row.id); setApplicationTab('all'); setVacancyTab('saved'); }} />}
      {view === 'interviews' && <Calendar {...calendar} initialDay={calendarDay} />}
      {view === 'market' && <Market />}
      {view === 'vacancies' && !showCatalog && vacancyOptions}
      {view === 'applications' && <ApplicationTabs rows={workspace.vacancies} active={applicationTab}
        change={(tab) => { setApplicationTab(tab); setSelected(''); closeForm(); }} />}
      {view === 'platforms' && <>
        {platformTab === 'rules' ? <div className="rules-editor">
          <SectionOptions options={platformTabs} active={platformTab} label="Настройки площадок" change={setPlatformTab} />
          <ApplicationRules {...panel} />
        </div> : <div className="section-grid">
          <section className="card editor source-list">
            <h2>Подключения</h2>
            <ConnectionCard {...panel} provider="hh" />
            <div className="habr-source"><HabrConnectionCard {...panel} /></div>
            <OtherPlatforms />
          </section>
          <RulesSummary settings={workspace.settings} edit={() => setPlatformTab('rules')} />
        </div>}
      </>}
      {view === 'messages' && <div className={workspace.connections.ai_available ? 'section-grid channels-only' : 'section-grid channels'}>
        {!workspace.connections.ai_available && <PersonalData ai={false} messages/>}
        <section className="card editor stack">
          <h2 className="hh-title"><span className="hh-logo">hh</span> Диалоги на hh.ru</h2>
          <p>Сообщения и анкеты доступны в личном кабинете HeadHunter. Синхронизация диалогов пока не подключена.</p>
          <div className="actions"><a className="button-link" href="https://hh.ru/applicant/negotiations"
            target="_blank" rel="noreferrer">Открыть переписку <Icon name="open" size={16}/></a></div>
        </section>
        <section className="card editor stack">
          <h2 className="hh-title"><span className="tg-logo"><Icon name="applications"/></span>Приглашения</h2>
          <p>Приглашения из подключённой почты HH можно получать в Telegram.</p>
          <div className="actions"><a href="#settings">Настроить уведомления <Icon name="right" size={16}/></a></div>
        </section>
      </div>}
      {view === 'resumes' && <ResumesPanel workspace={workspace} busy={busy} act={act} updateWorkspace={setWorkspace} />}
      {view === 'settings' && <AccountSettings name={profileName} {...panel} logout={logout} updateWorkspace={setWorkspace} />}
      {view === 'vacancies' && vacancyTab === 'ai' && <section className="card zero">
        <span className="tile"><Icon name="target" size={24}/></span>
        <h2>ИИ-рекомендации <span className="pill">Скоро</span></h2>
        <p>Здесь появится подборка вакансий по твоему опыту, навыкам и зарплатным ожиданиям.</p>
        <button type="button" className="secondary" onClick={() => setVacancyTab('feed')}>Смотреть общую ленту</button>
      </section>}
      {showCatalog && <div className="catalog-layout">
        <VacancyCatalog savedLinks={workspace.vacancies.map((row) => row.url)}
          tabs={vacancyOptions} prepare={startVacancy} refresh={catalogRefresh} />
        <SearchSummary workspace={workspace} onGroup={setApplicationTab}
          next={calendar.meetings.find(m => new Date(m.date + 'T' + m.time) >= new Date())} />
      </div>}
      {showWorkspace && <>
        {adding && <VacancyForm key={editing?.id ?? catalogVacancy?.id ?? 'new'} vacancy={editing}
          catalogVacancy={catalogVacancy} save={add} busy={busy} />}
        <div className={view === 'applications' ? 'filter-bar application-filters' : 'card filter-bar'}>
          <label><span>Название вакансии</span>{view === 'applications' && <Icon name="vacancies"/>}<input type="search" placeholder={view === 'applications' ? 'Название вакансии' : undefined} value={search} onChange={(event) => { setSelected(''); setSearch(event.target.value); }} /></label>
          <label><span>Совпадение</span><select value={minimumScore} onChange={(event) => { setSelected(''); setMinimumScore(Number(event.target.value)); }}>
            <option value={0}>{view === 'applications' ? 'Любое совпадение' : 'Любое'}</option><option value={70}>От 70%</option>
            <option value={85}>От 85%</option><option value={95}>От 95%</option>
          </select></label>
          <label><span>Сортировка</span><select value={sort} onChange={(event) => { setSelected(''); setSort(event.target.value); }}>
            <option value="newest">Сначала новые</option><option value="oldest">Сначала старые</option>
            <option value="match">По совпадению</option>
          </select></label>
        </div>
        {!visible.length && !term && !minimumScore && !adding ? <section className="card zero">
          <Icon name={view === 'applications' ? 'applications' : 'bookmark'} size={32}/>
          <h2>{view === 'applications' ? 'В этой группе нет откликов' : vacancyTab === 'matched' ? 'Пока нет оценок' : 'Здесь будут твои вакансии'}</h2>
          <p>{vacancyTab === 'matched' && view === 'vacancies' ? 'Открой сохранённую вакансию и нажми «Проанализировать».' : 'Выбери вакансию в ленте или добавь её по ссылке с HH.'}</p>
          <a className="button-link" href="#vacancies" onClick={() => setVacancyTab('feed')}>Смотреть вакансии</a>
        </section> : <div className="workspace">
          <div className="card list" aria-label={views[view]}>
            {visible.length === 0 && <p className="empty">{term || minimumScore
              ? 'Нет результатов с такими фильтрами.'
              : view === 'vacancies' && vacancyTab === 'matched'
                ? 'Здесь появятся добавленные вакансии, для которых рассчитано совпадение с резюме.'
                : 'Список пока пуст.'}</p>}
            {shown.map((row) => <button key={row.id} type="button" className="list-item"
              aria-pressed={vacancy?.id === row.id} onClick={() => setSelected(row.id)}>
              <span className="list-title"><span>{row.title}</span>
                {view === 'applications' && <time dateTime={row.updated_at}>{new Date(row.updated_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</time>}
              </span>
              <span className="list-meta"><span className="stage" data-state={row.state}>{stages[row.state] ?? row.state}</span>
                {row.score !== undefined && (view === 'applications' ? <span>{row.score}%</span> : <> · {row.score}/100</>)}</span>
            </button>)}
            <Pagination page={listPage} pages={Math.ceil(visible.length / pageSize)} label="Страницы списка"
              move={n => setSelected(visible[(n - 1) * pageSize].id)}/>
          </div>
          {vacancy && <VacancyDetails key={vacancy.id + vacancy.updated_at} row={vacancy} ready={ready} sourceBelow={view === 'vacancies'}
            busy={busy} act={act} reload={reload} edit={() => { setCatalogVacancy(undefined); setEditing(vacancy); setAdding(true); }} />}
        </div>}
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
      <label>Формат<select name="format" defaultValue={vacancy?.work_format ?? catalogVacancy?.work_format ?? 'unknown'}>
        {Object.entries(formats).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
    </div>
    <button disabled={busy}>Сохранить</button>
  </form>;
}

function VacancyDetails({ row, ready, busy, act, reload, edit, sourceBelow }: {
  sourceBelow: boolean;
  row: Vacancy; ready: boolean; busy: boolean; act: (action: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>; edit: () => void;
}) {
  const source = <a href={row.url} target="_blank" rel="noreferrer">Открыть на hh.ru <Icon name="open" size={15}/></a>;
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
    <div className="letter-heading">
      <span className="hh-logo">hh</span>
      <div><h2>{row.title}</h2>
        <div className="actions">
          <VacancyBadges row={{ work_format: row.work_format }} />
          {row.salary_max_rub > 0 && <p>{'до ' + row.salary_max_rub.toLocaleString('ru-RU') + ' ₽'}</p>}
        </div>
      </div>
      {row.score !== undefined && <span className="score-ring" aria-label={'Совпадение ' + row.score + '%'}
        style={{ backgroundImage: 'conic-gradient(var(--green) ' + row.score + '%, var(--soft) 0)' }}><strong>{row.score}%</strong></span>}
    </div>
    <div className="actions spread">
      <span className="pill stage" data-state={row.state}>{stages[row.state] ?? row.state}</span>
      {!sourceBelow && source}
    </div>
    {row.reason && <p className="notice">{row.reason}</p>}
    {row.gaps.length > 0 && <div><h3>Пробелы</h3><ul>{row.gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul></div>}
    {row.description && <details><summary>Описание вакансии</summary><div className="saved-vacancy-desc"><VacancyDescription description={row.description}/></div></details>}
    <div className="actions spread">
      <label htmlFor="cover-letter">Сопроводительное письмо</label>
      {editable && <button className="plain" onClick={edit}>Изменить карточку <Icon name="edit" size={15}/></button>}
    </div>
    <textarea id="cover-letter" rows={7} maxLength={3000} readOnly={!editable} value={letter}
      onChange={(event) => setLetter(event.target.value)} />
    {editable && <div className="actions">
      <button className={ready ? 'secondary' : undefined} disabled={busy || !letter.trim()} onClick={() => updateLetter(false)}>Сохранить письмо</button>
      <button className="secondary" disabled={busy} onClick={() => void act(async () => {
        await api(prefix + '/draft', 'POST');
        await reload();
      })}>Проанализировать</button>
      {ready && <button disabled={busy || !letter.trim()} onClick={() => updateLetter(true)}>Отправить отклик</button>}
    </div>}
    {sourceBelow && <footer>{source}</footer>}
  </article>;
}
