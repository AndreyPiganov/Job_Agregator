'use client';

import { applicationCounts, CompanyMark, useSelectedResume } from './spectrum';
import { useEffect, useState } from 'react';
import { Icon } from './visuals';
import { Landscape } from './landscape';
import { api } from './api';
import { stages, type Vacancy, type Workspace } from './types';
import { originalUrl, type CatalogVacancy } from './catalog';

type Meeting = { id: string; title: string; date: string; time: string };
function dateKey(day: Date) {
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
}

export function useMeetings(active: boolean) {
  const [key, setKey] = useState('');
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setKey('');
    setMeetings([]);
    setError('');
    if (active) void api<{ user_id: string }>('session/me').then(({ user_id }) => {
      if (!current) return;
      if (!user_id) throw new Error();
      const name = 'ja-interviews-' + user_id;
      const saved = JSON.parse(localStorage.getItem(name) ?? '[]');
      if (!Array.isArray(saved) || !saved.every((row) => row &&
        [row.id, row.date, row.time, row.title].every((v) => typeof v === 'string'))) throw new Error();
      setMeetings(saved);
      setKey(name);
    }).catch(() => { if (current) setError('Не удалось открыть календарь. Проверь доступ к хранилищу браузера.'); });
    return () => { current = false; };
  }, [active]);
  function save(list: Meeting[]) {
    if (!key) return false;
    try {
      const sorted = [...list].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      localStorage.setItem(key, JSON.stringify(sorted));
      setMeetings(sorted);
      setError('');
      return true;
    } catch {
      setError('Не удалось сохранить встречи в этом браузере.');
      return false;
    }
  }
  return { meetings, save, available: Boolean(key), error };
}

function WeeklyActivity({ vacancies, now }: { vacancies: Vacancy[]; now: Date }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i);
    return { key: dateKey(day), label: day.toLocaleDateString('ru-RU', { day:'numeric', month:'short' }), count: 0 };
  });
  for (const row of vacancies) {
    if (row.state !== 'applied') continue;
    const key = dateKey(new Date(row.updated_at));
    const point = days.find(day => day.key === key);
    if (point) point.count++;
  }
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const peak = Math.max(1, ...days.map(day => day.count));
  const points = days.map((day, i) => ({ x: 12 + i * 60, y: 70 - day.count * 62 / peak }));
  const curve = points.map(({ x, y }, i) => i
    ? 'C' + (x - 30) + ' ' + points[i-1].y + ' ' + (x - 30) + ' ' + y + ' ' + x + ' ' + y
    : 'M' + x + ' ' + y).join(' ');
  return <section className="card activity">
    <div className="actions spread"><h2>Отклики за неделю</h2><small>{days[0].label} — {days[6].label}</small></div>
    <div><strong>{total}</strong> отправлено <small>по дате обновления</small></div>
    <svg viewBox="0 0 384 80" role="img" aria-label={days.map(day => day.label + ' — ' + day.count).join(', ')}>
      <defs><linearGradient id="activity-fill" x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".24"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/>
      </linearGradient></defs>
      <path d="M10 8H374 M10 39H374 M10 70H374" stroke="var(--line)" strokeDasharray="2 4"/>
      {total > 0 && <path d={curve + 'V78H12Z'} fill="url(#activity-fill)"/>}
      <path d={curve} stroke="currentColor" strokeWidth="2" fill="none"/>
      {points.map(({x,y}, i) => <circle key={x} cx={x} cy={y} r="3.5" stroke="currentColor" strokeWidth="1.6" fill="var(--panel)">
        <title>{days[i].label} · {days[i].count}</title>
      </circle>)}
    </svg>
    <div className="day-labels">{days.map(day => <span key={day.key}>{day.label}</span>)}</div>
  </section>;
}

export function Overview({ workspace, ready, meetings, openRules, openVacancies, openRow, openDay, openGroup }: {
  workspace: Workspace; ready: boolean; meetings: Meeting[];
  openDay: (day: string) => void; openGroup: (group: 'saved' | 'drafts' | 'sent' | 'review') => void;
  openRules: () => void; openVacancies: () => void; openRow: (row: Vacancy) => void;
}) {
  const { vacancies, connections, settings } = workspace;
  const now = new Date();
  const upcoming = meetings.filter(m => new Date(m.date + 'T' + m.time) >= now).slice(0, 2);
  const resume = useSelectedResume(workspace);
  const attention = vacancies.filter((v) => ['review', 'failed', 'unknown'].includes(v.state));
  const recent = [...vacancies].sort((a,b) => b.updated_at.localeCompare(a.updated_at));
  const items = attention.length ? attention : recent;
  const stats = [
    ['bookmark', 'Мои вакансии', vacancies.length, 'saved'],
    ...applicationCounts(vacancies),
  ] as const;
  return <div className="overview">
    <div className="overview-grid highlights">
      <section className="hero">
        <Landscape />
        <div>
          <span className="hero-status"><i data-active={ready}/>{ready ? settings.mode === 'auto' ? 'Автоотклики включены' : 'Отправка по подтверждению' : 'Отправка выключена'}</span>
          <h2>{resume?.title || 'Поиск работы'}</h2>
          <p>{resume ? 'Выбранное резюме' : 'Выбери резюме для оценки вакансий'}</p>
          <div className="actions"><a href="#vacancies" onClick={openVacancies}><Icon name="vacancies" size={17}/>Найти вакансии</a>
            <a href="#platforms" onClick={openRules}>Правила откликов<Icon name="right" size={16}/></a></div>
        </div>
      </section>
      <WeeklyActivity vacancies={vacancies} now={now}/>
    </div>
    <div className="metrics card">{stats.map(([icon, title, total, target]) =>
      <a key={title} className="metric" href={target === 'saved' ? '#vacancies' : '#applications'} onClick={() => openGroup(target)}>
        <span className={'tile ' + icon}><Icon name={icon} size={21}/></span>
        <span>{title}<strong>{total}</strong></span>
      </a>)}</div>
    <div className="overview-grid">
      <div className="stack">
        <section className="card block">
          <div className="spread actions"><h2>Мои площадки</h2><a href="#platforms">Управлять <Icon name="right" size={15}/></a></div>
          <a className="line" href="#platforms"><span className="hh-logo">hh</span>
            <span>HeadHunter<small>{connections.hh_connected ? 'Резюме на HH — ' + connections.hh_resume_ids.length : 'Отклики и импорт резюме'}</small></span>
            <span className={connections.hh_connected ? 'positive' : ''}>{connections.hh_connected ? 'Подключено' : 'Подключить'}</span><Icon name="right" size={17}/></a>
          <a className="line" href="#settings"><span className="tg-logo"><Icon name="applications" size={18}/></span>
            <span>Telegram<small>Уведомления об откликах</small></span>
            <span className={connections.telegram_connected ? 'positive' : ''}>{connections.telegram_connected ? 'Подключено' : 'Подключить'}</span><Icon name="right" size={17}/></a>
        </section>
        <section className="card block">
          <div className="actions spread"><h2>{attention.length ? 'Требуют внимания' : 'Последние вакансии'}</h2><a href="#vacancies" onClick={openVacancies}>К ленте <Icon name="right" size={15}/></a></div>
          {items.length ? items.slice(0, 4).map((v) => <a className="line" href="#vacancies" key={v.id} onClick={() => openRow(v)}>
            <CompanyMark name={v.title}/><span>{v.title}</span><span>{stages[v.state]}</span><Icon name="right" size={16}/></a>)
            : <p>Добавь вакансию из ленты или по ссылке с HH, чтобы подготовить первый отклик.</p>}
        </section>
      </div>
      <div className="stack">
        <section className="card block">
          <div className="spread actions"><h2>Собеседования</h2><a href="#interviews" aria-label="Открыть календарь">Календарь <Icon name="right" size={15}/></a></div>
          <div className="week">{Array.from({ length: 7 }, (_, i) => {
            const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7 + i);
            return <a key={i} aria-current={dateKey(now) === dateKey(day) ? 'date' : undefined} href="#interviews" onClick={() => openDay(dateKey(day))} data-event={meetings.some((m) => m.date === dateKey(day))}>
              {day.toLocaleDateString('ru-RU', { weekday: 'short' })}<strong>{day.getDate()}</strong></a>;
          })}</div>
          {upcoming.length ? upcoming.map(meeting => <a className="meeting" key={meeting.id}
            href="#interviews" onClick={() => openDay(meeting.date)}>
            <span>{meeting.time}<small>{meeting.date === dateKey(now) ? 'Сегодня' :
              new Date(meeting.date + 'T' + meeting.time).toLocaleDateString('ru-RU', { day:'numeric', month:'short' })}</small></span>
            <span>{meeting.title}</span><Icon name="right" size={15}/>
          </a>) : <p>Ближайших встреч пока нет</p>}
        </section>
        <section className="card block">
          <div className="actions spread"><h2>Резюме</h2><a href="#resumes" aria-label="Открыть резюме">Все резюме <Icon name="right" size={15}/></a></div>
          <a className="line resume-line" href="#resumes"><span className="tile resumes"><Icon name="resumes"/></span>
            <span>{workspace.resumes?.find((r) => r.id === settings.hh_resume_id)?.title || 'Резюме для откликов'}
            <small>{settings.hh_resume_id ? 'Выбрано для HH' : 'Выбрать резюме'}</small></span></a>
        </section>
      </div>
    </div>
  </div>;
}

export function Calendar({ meetings, available, save, error, initialDay }: ReturnType<typeof useMeetings> & { initialDay: string }) {
  const today = dateKey(new Date());
  const [selected, setSelected] = useState(initialDay || today);
  const [editor, setEditor] = useState<Meeting>();
  const day = new Date(selected + 'T12:00');
  const month = (delta: number, date = 1) => new Date(day.getFullYear(), day.getMonth() + delta, date);
  const offset = (month(0).getDay() + 6) % 7;
  const agenda = meetings.filter(meeting => meeting.date === selected);
  const now = new Date();
  const upcoming = meetings.filter(meeting => meeting.date !== selected &&
    new Date(meeting.date + 'T' + meeting.time) >= now).slice(0, 5);
  return <>
    <header className="page-header">
      <h1>Собеседования</h1>
      <button aria-label="Добавить встречу" disabled={!available}
        onClick={() => setEditor({ id: '', date: selected, time: '12:00', title: '' })}>
        <Icon name="plus"/><span>Добавить встречу</span>
      </button>
    </header>
    <div className="section-grid">
      <section className="card editor stack">
        <div className="actions spread">
          <div className="actions"><button aria-label="Предыдущий месяц" className="icon-btn" onClick={() => setSelected(dateKey(month(-1)))}><Icon name="left"/></button>
            <h2 className="date">{day.toLocaleDateString('ru-RU',{ month: 'long', year: 'numeric' })}</h2>
            <button aria-label="Следующий месяц" className="icon-btn" onClick={() => setSelected(dateKey(month(1)))}><Icon name="right"/></button></div>
          <button className="secondary" onClick={() => setSelected(today)}>Сегодня</button>
        </div>
        <div className="month">{['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map((d) => <span key={d}>{d}</span>)}
          {Array.from({ length: month(1,0).getDate() }, (_,i) => {
            const date = dateKey(month(0,i+1));
            return <button key={date} style={i ? undefined : {gridColumnStart: offset+1}} aria-pressed={date === selected}
              data-event={meetings.some((m) => m.date === date)} onClick={() => setSelected(date)}>{i+1}</button>;
          })}</div>
        <small>Встречи сохраняются в этом браузере.</small>
      </section>
      <div className="stack">
        {error && <p className="notice" role="alert">{error}</p>}
        {editor && <form key={editor.id} className="card editor stack" onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const entry = { id: editor.id || crypto.randomUUID(), title: String(data.get('title')).trim(),
            date: String(data.get('date')), time: String(data.get('time')) };
          if (entry.title && save([...meetings.filter((m) => m.id !== entry.id), entry])) {
            setEditor(undefined);
            setSelected(entry.date);
          }
        }}>
          <label>Компания и этап<input autoFocus name="title" defaultValue={editor.title} required pattern=".*\S.*" maxLength={150} /></label>
          <div className="fields"><label>Дата<input type="date" name="date" defaultValue={editor.date} required/></label>
            <label>Время<input name="time" type="time" defaultValue={editor.time} required/></label></div>
          <div className="actions"><button>Сохранить</button><button type="button" className="secondary" onClick={() => setEditor(undefined)}>Отмена</button></div>
        </form>}
        <section className="card editor stack" aria-live="polite">
          <h2>{today === selected && 'Сегодня, '}{day.toLocaleDateString('ru-RU', { day:'numeric', month:'long' })}</h2>
          {!agenda.length && <p>На этот день встреч нет.</p>}
          {agenda.map(m => <div className="agenda-item" key={m.id}>
            <time>{m.time}</time><strong>{m.title}</strong>
            <div className="actions">
              <button className="icon-btn" aria-label={'Изменить встречу ' + m.title} onClick={() => setEditor(m)}><Icon name="edit" size={17}/></button>
              <button className="icon-btn" aria-label={'Удалить встречу ' + m.title} onClick={() => {
                if (window.confirm('Удалить встречу?') && save(meetings.filter(item => item.id !== m.id)) && editor?.id === m.id) setEditor(undefined);
              }}><Icon name="trash" size={17}/></button>
            </div>
          </div>)}
        </section>
        {upcoming.length > 0 && <section className="card editor next-meetings">
          <h2>Ближайшие встречи</h2>
          {upcoming.map(m => <button key={m.id} className="plain agenda-item" onClick={() => setSelected(m.date)}>
            <time dateTime={m.date + 'T' + m.time}>{m.time}
              <small>{new Date(m.date + 'T12:00').toLocaleDateString('ru-RU', { day:'numeric', month:'short' })}</small>
            </time>
            <strong>{m.title}</strong><Icon name="right" size={16}/>
          </button>)}
        </section>}
      </div>
    </div>
  </>;
}

const salaryRanges = [
  { min: 0, label: 'до 100' }, { min: 100000, label: '100 – 149' },
  { min: 150000, label: '150 – 199' }, { min: 200000, label: '200 – 249' },
  { min: 250000, label: '250 – 299' }, { min: 300000, label: 'от 300' },
];

function SalaryOverview({ rows }: { rows: CatalogVacancy[] }) {
  const sample = rows.filter(row => row.currency === 'RUB').slice(0, 24)
    .map(row => ({ row, amount: row.salary_from || row.salary || row.salary_to || 0 }))
    .filter(item => item.amount > 0).sort((a, b) => a.amount - b.amount);
  if (!sample.length) return <section className="card zero">
    <Icon name="market" size={32}/><h2>Пока нет данных о зарплатах</h2><p>Попробуй другой запрос или убери город.</p>
  </section>;

  const middle = Math.floor(sample.length / 2);
  const median = Math.round((sample[middle].amount + sample[Math.floor((sample.length - 1) / 2)].amount) / 2);
  const bars = salaryRanges.map(({ min, label }, index) => {
    const max = salaryRanges[index + 1]?.min ?? Infinity;
    return { label, highlighted: median >= min && median < max,
      count: sample.filter(({ amount }) => amount >= min && amount < max).length };
  });
  const peak = Math.max(...bars.map(bar => bar.count));
  const rubles = (value: number) => value.toLocaleString('ru-RU') + ' ₽';
  return <>
    <div className="card market-stats">
      <span>Вакансии<strong>{sample.length}</strong></span>
      <span>Минимум<strong>{rubles(sample[0].amount)}</strong></span>
      <span className="median">Медиана<strong>{rubles(median)}</strong></span>
      <span>Максимум<strong>{rubles(sample[sample.length - 1].amount)}</strong></span>
    </div>
    <div className="section-grid">
      <section className="card editor salary-chart">
        <h2>Распределение зарплат</h2>
        <div className="actions spread"><small>Зарплата, тыс. ₽</small><small>Вакансии</small></div>
        {bars.map(bar => <div key={bar.label} className="salary-bar" data-highlight={bar.highlighted}>
          <span>{bar.label}</span>
          <span className="bar-track"><span style={{ width: (100 * bar.count / peak) + '%' }}/></span>
          <strong>{bar.count}</strong>
        </div>)}
        <small>Диапазон медианы — {bars.find(bar => bar.highlighted)?.label} тыс. ₽</small>
      </section>
      <section className="card editor salary-sample">
        <h2>Вакансии в выборке</h2>
        {sample.slice(-5).reverse().map(({ row, amount }) => {
          const url = originalUrl(row.link);
          const prefix = row.salary_from ? 'от ' : row.salary ? '' : 'до ';
          return <div key={row.id}>
            <span>{url ? <a href={url.href} target="_blank" rel="noreferrer">{row.title}</a> : row.title}
              {row.city && <small>{row.city}</small>}</span>
            <strong>{prefix}{rubles(amount)}</strong>
          </div>;
        })}
        <a href="#vacancies">Смотреть вакансии <Icon name="right" size={16}/></a>
      </section>
    </div>
    <small>До 24 последних вакансий с зарплатой. Берём нижнюю границу, а если её нет — точную сумму или верхнюю границу. Налоги не пересчитываем.</small>
  </>;
}

export function Market() {
  const [rows, setRows] = useState<CatalogVacancy[]>([]);
  const [status, setStatus] = useState('');
  const [filter, setFilter] = useState({ q: '', city: '' });
  useEffect(() => {
    let current = true;
    setStatus('Загружаем данные…');
    void api<{vacancies: CatalogVacancy[]}>('vacancies?' + new URLSearchParams({ ...filter, search_field: 'title', items_per_page: '24', sort: 'date_desc', min_salary:'1', currency:'RUB' }))
      .then(({vacancies}) => { if (current) { setRows(vacancies); setStatus(''); } })
      .catch(() => { if (current) setStatus('Не удалось загрузить данные. Повтори поиск.'); });
    return () => { current = false; };
  }, [filter]);
  return <div className="stack">
    <form className="card filter-bar" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilter({q: String(data.get('q')), city: String(data.get('city'))});
    }}>
      <label><Icon name="vacancies"/><input name="q" aria-label="Профессия" maxLength={200} placeholder="Профессия"/></label>
      <label><Icon name="pin"/><input name="city" aria-label="Город" maxLength={120} placeholder="Город"/></label>
      <button>Показать</button>
    </form>
    {status ? <p role="status">{status}</p> : <SalaryOverview rows={rows}/>}
  </div>;
}
