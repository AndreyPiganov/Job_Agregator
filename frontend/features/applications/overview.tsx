'use client';

import { useEffect, useState } from 'react';
import { Icon } from './visuals';
import { Landscape } from './landscape';
import { api } from './api';
import { stages, type Vacancy, type Workspace } from './types';
import type { CatalogVacancy } from './catalog';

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

export function Overview({ workspace, ready, meetings, openRules, openVacancies, openRow, openDay, openGroup }: {
  workspace: Workspace; ready: boolean; meetings: Meeting[];
  openDay: (day: string) => void; openGroup: (group: 'saved' | 'drafts' | 'sent' | 'review') => void;
  openRules: () => void; openVacancies: () => void; openRow: (row: Vacancy) => void;
}) {
  const { vacancies, connections, settings } = workspace;
  const now = new Date();
  const next = meetings.find((m) => new Date(m.date + 'T' + m.time) >= now);
  const attention = vacancies.filter((v) => ['review', 'failed', 'unknown'].includes(v.state));
  const recent = [...vacancies].sort((a,b) => b.updated_at.localeCompare(a.updated_at));
  const items = attention.length ? attention : recent;
  const stats = [
    ['bookmark', 'Мои вакансии', vacancies.length, 'saved'],
    ['resumes', 'Черновики', vacancies.filter((v) => v.state === 'draft').length, 'drafts'],
    ['applications', 'Отправлено', vacancies.filter((v) => v.state === 'applied').length, 'sent'],
    ['clock', 'На проверку', attention.length, 'review'],
  ] as const;
  return <div className="overview">
    <section className="hero">
      <Landscape />
      <div>
        <span className="hero-status"><i data-active={ready}/>{ready ? settings.mode === 'auto' ? 'Автоотклики включены' : 'Отправка по подтверждению' : 'Отправка выключена'}</span>
        <h2>Поиск работы</h2>
        <p>{settings.resume_id ? 'Резюме для анализа выбрано' : 'Выбери резюме для оценки вакансий'}</p>
        <div className="actions"><a href="#vacancies" onClick={openVacancies}><Icon name="vacancies" size={17}/>Найти вакансии</a>
          <a href="#platforms" onClick={openRules}>Правила откликов<Icon name="right" size={16}/></a></div>
      </div>
    </section>
    <div className="metrics">{stats.map(([icon, title, total, target]) =>
      <a key={title} className="card metric" href={target === 'saved' ? '#vacancies' : '#applications'} onClick={() => openGroup(target)}>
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
            <Icon name="briefcase"/><span>{v.title}</span><span>{stages[v.state]}</span><Icon name="right" size={16}/></a>)
            : <p>Добавь вакансию из ленты или по ссылке с HH, чтобы подготовить первый отклик.</p>}
        </section>
      </div>
      <div className="stack">
        <section className="card block">
          <div className="spread actions"><h2>Собеседования</h2><a href="#interviews" aria-label="Открыть календарь"><Icon name="interviews"/></a></div>
          <div className="week">{Array.from({ length: 7 }, (_, i) => {
            const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
            return <a key={i} href="#interviews" onClick={() => openDay(dateKey(day))} data-event={meetings.some((m) => m.date === dateKey(day))}>
              {day.toLocaleDateString('ru-RU', { weekday: 'short' })}<strong>{day.getDate()}</strong></a>;
          })}</div>
          <p>{next ? new Date(next.date + 'T' + next.time).toLocaleString('ru-RU', {day:'numeric', month:'long', hour:'2-digit', minute:'2-digit'}) + ' · ' + next.title : 'Ближайших встреч пока нет'}</p>
          <a className="text-link" href="#interviews">Открыть календарь <Icon name="arrow" size={16}/></a>
        </section>
        <section className="card block">
          <div className="actions spread"><h2>Резюме</h2><a href="#resumes" aria-label="Открыть резюме"><Icon name="right"/></a></div>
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
  return <div className="stack">
    <section className="card editor stack">
      <div className="actions spread">
        <div className="actions"><button aria-label="Предыдущий месяц" className="icon-btn" onClick={() => setSelected(dateKey(month(-1)))}><Icon name="left"/></button>
          <h2 className="date">{day.toLocaleDateString('ru-RU',{ month: 'long', year: 'numeric' })}</h2>
          <button aria-label="Следующий месяц" className="icon-btn" onClick={() => setSelected(dateKey(month(1)))}><Icon name="right"/></button></div>
        <div className="actions"><button className="secondary" onClick={() => setSelected(today)}>Сегодня</button>
          <button disabled={!available} onClick={() => setEditor({ id: '', date: selected, time: '12:00', title: '' })}><Icon name="plus"/>Добавить встречу</button></div>
      </div>
      <div className="month">{['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map((d) => <span key={d}>{d}</span>)}
        {Array.from({ length: month(1,0).getDate() }, (_,i) => {
          const date = dateKey(month(0,i+1));
          return <button key={date} style={i ? undefined : {gridColumnStart: offset+1}} aria-pressed={date === selected}
            data-event={meetings.some((m) => m.date === date)} onClick={() => setSelected(date)}>{i+1}</button>;
        })}</div>
      {error && <p role="alert">{error}</p>}
      {editor && <form key={editor.id} className="stack notice" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const entry = { id: editor.id || crypto.randomUUID(), title: String(data.get('title')).trim(),
          date: String(data.get('date')), time: String(data.get('time')) };
        if (entry.title && save([...meetings.filter((m) => m.id !== entry.id), entry])) {
          setEditor(undefined);
          setSelected(entry.date);
        }
      }}>
        <label>Компания и этап<input name="title" defaultValue={editor.title} required pattern=".*\S.*" maxLength={150} /></label>
        <div className="fields"><label>Дата<input type="date" name="date" defaultValue={editor.date} required/></label>
          <label>Время<input name="time" type="time" defaultValue={editor.time} required/></label></div>
        <div className="actions"><button>Сохранить</button><button type="button" className="secondary" onClick={() => setEditor(undefined)}>Отмена</button></div>
      </form>}
      <h3>{day.toLocaleDateString('ru-RU',{day:'numeric',month:'long'})}</h3>
      {!meetings.some((m) => m.date === selected) && <p>На этот день встреч нет.</p>}
      {meetings.filter((m) => m.date === selected).map((m) => <div key={m.id} className="actions spread">
        <strong>{m.time} · {m.title}</strong><div className="actions"><button className="secondary" onClick={() => setEditor(m)}>Изменить</button>
          <button className="plain" onClick={() => { if (window.confirm('Удалить встречу?') && save(meetings.filter((item) => item.id !== m.id))) setEditor(undefined); }}>Удалить</button></div>
      </div>)}
    </section>
  </div>;
}

export function Market() {
  const [rows, setRows] = useState<CatalogVacancy[]>([]);
  const [status, setStatus] = useState('');
  const [filter, setFilter] = useState({ q: '', city: '' });
  useEffect(() => {
    let current = true;
    setStatus('Загружаем данные…');
    void api<{vacancies: CatalogVacancy[]}>('vacancies?' + new URLSearchParams({ ...filter, search_field: 'title', min_salary:'1', currency:'RUB' }))
      .then(({vacancies}) => { if (current) { setRows(vacancies); setStatus(''); } })
      .catch(() => { if (current) setStatus('Не удалось загрузить данные. Повтори поиск.'); });
    return () => { current = false; };
  }, [filter]);
  const values = rows.filter((r) => r.currency === 'RUB').map((r) => r.salary_from || r.salary || r.salary_to || 0).filter(Boolean).sort((a,b) => a-b);
  const median = Math.round(((values[Math.floor(values.length/2)] || 0) + (values[Math.ceil(values.length/2)-1] || 0))/2);
  return <div className="stack">
    <form className="card filter-bar" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilter({q: String(data.get('q')), city: String(data.get('city'))});
    }}>
      <label>Профессия<input name="q" maxLength={200} placeholder="Например, разработчик"/></label>
      <label>Город<input name="city" maxLength={120} placeholder="Все города"/></label><button>Показать</button>
    </form>
    <section className="card editor stack"><h2>Зарплаты в рублях</h2>
      <p>До 24 последних вакансий с зарплатой. Берём нижнюю границу, а если её нет — точную сумму или верхнюю границу. Суммы до и после налогов не пересчитываем.</p>
      {status ? <p role="status">{status}</p> : values.length ?
        <><div className="market-stats">{[['Вакансии', values.length],['Минимум', values[0]], ['Медиана', median], ['Максимум', values.at(-1)]].map(([label, amount]) =>
          <span key={label}>{label}<strong>{amount?.toLocaleString('ru-RU')}</strong></span>)}</div>
          <div className="bars">{values.map((n,i) => <span key={i} style={{height: n / values[values.length-1] * 100 + '%'}} title={n.toLocaleString('ru-RU') + ' ₽'}/>)}</div></>
        : <div className="zero"><Icon name="market" size={32}/><h3>Пока нет данных о зарплатах</h3><p>Попробуй другой запрос или убери город.</p></div>}
    </section>
  </div>;
}
