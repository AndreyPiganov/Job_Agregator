'use client';

import { CompanyMark, Tags } from './spectrum';
import { useEffect, useState } from 'react';
import { Icon } from './visuals';
import { api } from './api';

export type CatalogVacancy = {
  id: string | number;
  title: string;
  description: string;
  link: string;
  city: string;
  company?: { name: string };
  salary?: number;
  salary_from?: number;
  salary_to?: number;
  currency?: string;
};

type CatalogPage = {
  vacancies: CatalogVacancy[];
  page_info: { page: number; items_per_page: number };
};

const sourceNames: Record<string, string> = { 'hh.ru': 'HeadHunter', 'geekjob.ru': 'GeekJob', 'career.habr.com': 'Хабр Карьера', 't.me': 'Telegram' };

function originalUrl(link: string) {
  try {
    const url = new URL(link);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {
    // A catalog entry can contain an invalid external link.
  }
}

function hhId(url?: URL) {
  if (url?.protocol !== 'https:' || url.port || !/^(?:[a-z0-9-]+\.)?hh\.ru$/.test(url.hostname)) return;
  return /^\/vacancy\/([1-9]\d{0,14})\/?$/.exec(url.pathname)?.[1];
}

function sourceName(url?: URL) {
  if (!url) return 'Источник неизвестен';
  const domain = Object.keys(sourceNames).find((key) => url.hostname === key || url.hostname.endsWith('.' + key));
  return domain ? sourceNames[domain] : url.hostname;
}

function salaryLabel(row: CatalogVacancy) {
  const format = (amount: number) => amount.toLocaleString('ru-RU');
  let amount = '';
  if (row.salary_from && row.salary_to) {
    amount = row.salary_from === row.salary_to
      ? format(row.salary_from)
      : format(row.salary_from) + '–' + format(row.salary_to);
  } else if (row.salary_from) {
    amount = 'от ' + format(row.salary_from);
  } else if (row.salary_to) {
    amount = 'до ' + format(row.salary_to);
  } else if (row.salary) {
    amount = format(row.salary);
  }
  return amount && [amount, row.currency === 'RUB' ? '₽' : row.currency].filter(Boolean).join(' ');
}

const defaults = { q: '', city: '', min_salary: '', max_salary: '', period: '', currency: 'RUB', sort: 'date_desc', scope: '' };
const periods = { '': 'Всё время', day: 'За сутки', '3_days': 'За 3 дня', week: 'За неделю' };

// Show only technologies explicitly mentioned in the listing.
const technologies = /(?<![\p{L}\d])(?:Node\.js|TypeScript|JavaScript|PostgreSQL|Kafka|Docker|Kubernetes|Python|Go(?:lang)?|Java|C\+\+|C#|PHP|React|Vue(?:\.js)?|Redis|SQL|Git|REST API|Linux|NestJS|Figma|Excel)(?![\p{L}\d])/giu;

function vacancyTags(row: CatalogVacancy) {
  const matches = (row.title + ' ' + row.description).match(technologies) ?? [];
  return Array.from(new Map(matches.map(tag => [tag.toLowerCase(), tag])).values()).slice(0, 4);
}

export function VacancyCatalog({ savedLinks, prepare, refresh, tabs }: {
  tabs: React.ReactNode;
  savedLinks: string[]; prepare: (row: CatalogVacancy) => void; refresh: number;
}) {
  const [draft, setDraft] = useState(defaults);
  const [filter, setFilter] = useState({ ...defaults, page: 1 });
  const [result, setResult] = useState<CatalogPage>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const { page } = filter;
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const { scope, page, ...values } = filter;
    const params = new URLSearchParams({ ...values, page: String(page) });
    if (scope) params.set('search_field', scope);
    void api<CatalogPage>('vacancies?' + params)
      .then((data) => { if (active) setResult(data); })
      .catch((failure: Error) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, refresh]);

  const saved = new Set(savedLinks.map((link) => hhId(originalUrl(link))));
  const rows = result?.vacancies ?? [];
  const filtered = filter.q || filter.city || filter.min_salary || filter.max_salary || filter.period || filter.sort.startsWith('salary');
  function reset() { setDraft(defaults); setFilter({ ...defaults, page: 1 }); }
  function move(delta: number) {
    setFilter({ ...filter, page: page + delta });
    window.scrollTo(0, 0);
  }
  return <section aria-label="Общая лента">
    <form className="catalog" role="search" onSubmit={(event) => {
      event.preventDefault();
      setFilter({ ...draft, page: 1 });
      setExpanded(false);
    }}>
      <div className="catalog-search">
        <div className="searchbox"><Icon name="vacancies" size={21}/><input aria-label="Поиск вакансий" type="search" value={draft.q}
          maxLength={200} onChange={(e) => setDraft({ ...draft, q: e.target.value })} placeholder="Поиск вакансий" /></div>
        <button>Найти</button>
        <button className="secondary mobile-filter" type="button" aria-label="Фильтры" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Icon name="filters"/></button>
      </div>
      <aside className="card filters stack" data-open={expanded}>
        <div className="actions spread"><h2><Icon name="filters"/>Фильтры</h2><button className="plain" type="button" onClick={reset}>Сбросить</button></div>
        <label>Где искать<select value={draft.scope} onChange={(e) => setDraft({ ...draft, scope:e.target.value })}>
          <option value="">В названии и компании</option><option value="title">В названии</option>
          <option value="company_name">В компании</option><option value="description">В описании</option></select></label>
        <label>Город<input value={draft.city} maxLength={120} placeholder="Все города" onChange={(e) => setDraft({ ...draft, city:e.target.value })}/></label>
        <div><div className="actions spread"><strong>Зарплата</strong>
          <select className="compact" aria-label="Валюта" value={draft.currency} onChange={(e) => setDraft({ ...draft, currency:e.target.value })}>
            {['RUB','USD','EUR','KZT','BYN'].map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="fields">{(['min_salary','max_salary'] as const).map((name,i) =>
            <input key={name} type="number" min={0} max={999999999} aria-label={i ? 'Зарплата до' : 'Зарплата от'} placeholder={i ? 'До' : 'От'}
              value={draft[name]} onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}/>)}</div>
        </div>
        <div><strong>Дата публикации</strong><div className="periods">{Object.entries(periods).map(([v,label]) =>
          <button key={v} type="button" aria-pressed={draft.period === v} onClick={() => setDraft({ ...draft, period:v })}>{label}</button>)}</div></div>
        <button className="secondary">Применить фильтры</button>
      </aside>
    </form>
    <div className="feed">
      {tabs}
      <div className="actions spread">
        <span className="list-meta">{page > 1 ? 'Страница ' + page : 'Вакансии из каталога'}</span>
        <select className="compact" aria-label="Сортировка" value={filter.sort} onChange={(event) => {
          const sort = event.target.value;
          setDraft({ ...draft, sort });
          setFilter({ ...filter, sort, currency: draft.currency, page: 1 });
        }}>
          <option value="date_desc">Сначала новые</option><option value="date_asc">Сначала старые</option>
          <option value="salary_desc">Сначала выше · {draft.currency}</option><option value="salary_asc">Сначала ниже · {draft.currency}</option>
        </select>
      </div>
      {loading ? <p role="status" className="empty">Загружаем вакансии…</p> : error ? <p className="notice" role="alert">{error}</p>
        : !rows.length ? <div className="zero card"><span className="tile"><Icon name="vacancies" size={26}/></span>
          <h2>{page > 1 ? 'Дальше вакансий нет' : filtered ? 'Ничего не найдено' : 'В каталоге пока нет вакансий'}</h2>
          <p>{filtered ? 'Измени запрос или сбрось фильтры.' : 'Можно добавить вакансию по ссылке с HH и подготовить отклик.'}</p>
          {filtered ? <button className="secondary" onClick={reset}>Сбросить фильтры</button> :
            <a className="button-link" href="#platforms">Посмотреть площадки <Icon name="arrow" size={16}/></a>}</div>
          : rows.map((row) => {
            const url = originalUrl(row.link);
            const id = hhId(url);
            const salary = salaryLabel(row);
            const company = row.company?.name || sourceName(url);
            return <article className="card editor stack job" key={row.id}>
              <div className="actions spread">
                <span className="company"><CompanyMark name={company}/>{company}
                  {row.city && <small>· &nbsp;{row.city}</small>}</span>
                {id && (saved.has(id) ? <span className="positive">В моих вакансиях</span> :
                  <button className="icon-btn" type="button" title="Подготовить отклик"
                    aria-label={'Подготовить отклик · ' + row.title} onClick={() => prepare(row)}><Icon name="bookmark" size={19}/></button>)}
              </div>
              <div className="actions spread"><h2>{row.title}</h2>{salary && <strong className="pay">{salary}</strong>}</div>
              {url ? <a className="text-link" href={url.href} target="_blank" rel="noreferrer">{sourceName(url)} <Icon name="open" size={14}/></a>
                : <span className="list-meta">{sourceName(url)}</span>}
              <div className="job-info">
                <Tags values={vacancyTags(row)}/>
                <details>
                  <summary>Подробнее <Icon name="arrow" size={16}/></summary>
                  <p className="preserve">{row.description || 'Описание отсутствует'}</p>
                  <div className="actions">
                    {url && <a className="text-link" href={url.href} target="_blank" rel="noreferrer">Открыть источник <Icon name="open" size={15}/></a>}
                    {id && !saved.has(id) && <button className="secondary" type="button" onClick={() => prepare(row)}>Подготовить отклик</button>}
                  </div>
                </details>
              </div>
            </article>;
          })}
      {(page > 1 || (!error && rows.length === result?.page_info?.items_per_page)) &&
        <div className="actions spread" aria-label="Страницы ленты">
          <button className="secondary" disabled={loading || page === 1} onClick={() => move(-1)}>Назад</button>
          <span>{page}</span>
          <button className="secondary" disabled={loading || Boolean(error) || page === 10000 || rows.length !== result?.page_info?.items_per_page}
            onClick={() => move(1)}>Дальше</button>
        </div>}
    </div>
  </section>;
}
