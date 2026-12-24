'use client';

import { CompanyMark, Tags } from './spectrum';
import { useEffect, useState } from 'react';
import { Icon } from './visuals';
import { Pagination } from './pagination';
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
  page_info: { page: number; items_per_page: number; total?: number };
};

const sourceNames: Record<string, string> = { 'hh.ru': 'HeadHunter', 'geekjob.ru': 'GeekJob', 'career.habr.com': 'Хабр Карьера', 't.me': 'Telegram' };

export function originalUrl(link: string) {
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

const options = {
  source: { '': 'Все площадки', hh: 'HeadHunter', habr: 'Хабр Карьера', geekjob: 'GeekJob' },
  work_format: { '': 'Любой', remote: 'Удалённо', office: 'В офисе', hybrid: 'Гибрид' },
  experience: { '': 'Любой', none: 'Нет опыта', '1_3': '1–3 года', '3_6': '3–6 лет', '6_plus': 'От 6 лет' },
  employment: { '': 'Любая', full: 'Полная', part: 'Частичная', project: 'Проект', intern: 'Стажировка' },
};
const defaults = { items_per_page: '24', source: '', work_format: '', employment: '', experience: '', exclude: '', with_salary: '', q: '', city: '', min_salary: '', max_salary: '', period: '', currency: 'RUB', sort: 'date_desc', scope: '' };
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
    if (scope) for (const field of scope.split(',')) params.append('search_field', field);
    for (const [key, value] of Object.entries(values)) if (!value) params.delete(key);
    void api<CatalogPage>('vacancies?' + params)
      .then((data) => {
        if (!active) return;
        if (page > 1 && !data.vacancies.length) {
          const last = Math.ceil((data.page_info?.total ?? 0) / Number(values.items_per_page));
          setFilter(current => ({ ...current, page: Math.max(1, Math.min(page - 1, last)) }));
        }
        else setResult(data);
      })
      .catch((failure: Error) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, refresh]);

  const saved = new Set(savedLinks.map((link) => hhId(originalUrl(link))));
  const rows = result?.vacancies ?? [];
  const total = result?.page_info?.total;
  const pages = Math.min(10000, total === undefined
    ? page + Number(rows.length === result?.page_info?.items_per_page)
    : Math.ceil(total / Number(filter.items_per_page)));
  const activeFilters = (Object.keys(defaults) as (keyof typeof defaults)[]).filter(key =>
    !['currency', 'items_per_page', 'scope', 'sort'].includes(key) && filter[key] !== defaults[key]);
  const filtered = activeFilters.length > 0 || filter.sort.startsWith('salary');
  function label(key: keyof typeof defaults) {
    if (key in options) return (options[key as keyof typeof options] as Record<string, string>)[filter[key]];
    if (key === 'period') return periods[filter.period as keyof typeof periods];
    if (key === 'min_salary' || key === 'max_salary') return (key === 'min_salary' ? 'от ' : 'до ') + filter[key] + ' ' + filter.currency;
    if (key === 'with_salary') return 'С зарплатой';
    if (key === 'exclude') return 'Без слов «' + filter[key] + '»';
    return filter[key];
  }
  function reset() { setDraft(defaults); setFilter({ ...defaults, page: 1 }); }
  function move(page: number) {
    setFilter({ ...filter, page });
    window.scrollTo(0, 0);
  }
  return <section aria-label="Общая лента">
    <form className="catalog" role="search" onSubmit={(event) => {
      event.preventDefault();
      setFilter({ ...draft, page: 1 });
      setExpanded(false);
      window.scrollTo(0, 0);
    }}>
      <div className="catalog-search">
        <div className="searchbox"><Icon name="vacancies" size={21}/><input aria-label="Поиск вакансий" type="search" value={draft.q}
          maxLength={200} onChange={(e) => setDraft({ ...draft, q: e.target.value })} placeholder="Поиск вакансий" /></div>
        <button>Найти</button>
        <button className="secondary mobile-filter" type="button" aria-label="Фильтры" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Icon name="filters"/></button>
      </div>
      <aside className="card filters stack" data-open={expanded}>
        <div className="actions spread"><h2><Icon name="filters"/>Фильтры</h2><button className="plain" type="button" onClick={reset}>Сбросить</button></div>
        <fieldset className="facet">
          <legend>Площадка</legend>
          <div className="facet-options">{Object.entries(options.source).map(([value,name]) =>
            <button type="button" className="secondary" key={value} aria-pressed={draft.source === value}
              onClick={() => setDraft({ ...draft, source:value })}>{value ? name : 'Все'}</button>)}</div>
        </fieldset>
        <label>Где искать<select value={draft.scope} onChange={(e) => setDraft({ ...draft, scope:e.target.value })}>
          <option value="">В названии и компании</option><option value="title,company_name,description">Везде</option><option value="title">В названии</option>
          <option value="company_name">В компании</option><option value="description">В описании</option></select></label>
        <label>Исключить слова<input value={draft.exclude} maxLength={200} placeholder="Через запятую" onChange={e => setDraft({ ...draft, exclude:e.target.value })}/></label>
        <label>Города<input value={draft.city} maxLength={200} placeholder="Москва, Казань" onChange={(e) => setDraft({ ...draft, city:e.target.value })}/></label>
        <div><div className="actions spread"><strong>Зарплата</strong>
          <select className="compact" aria-label="Валюта" value={draft.currency} onChange={(e) => setDraft({ ...draft, currency:e.target.value })}>
            {['RUB','USD','EUR','KZT','BYN'].map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="fields">{(['min_salary','max_salary'] as const).map((name,i) =>
            <input key={name} type="number" min={0} max={999999999} aria-label={i ? 'Зарплата до' : 'Зарплата от'} placeholder={i ? 'До' : 'От'}
              value={draft[name]} onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}/>)}</div>
        </div>
        <label className="checkbox salary-toggle"><input type="checkbox" checked={!!draft.with_salary}
          onChange={e => setDraft({ ...draft, with_salary:e.target.checked ? 'true' : '' })}/>Только с зарплатой</label>
        {(['work_format', 'experience', 'employment'] as const).map((key,i) => <fieldset className="facet" key={key}>
          <legend>{['Формат работы', 'Опыт работы', 'Занятость'][i]}</legend>
          <div className="facet-options">{Object.entries(options[key]).map(([value,name]) =>
            <button type="button" className="secondary" key={value} aria-pressed={draft[key] === value}
              onClick={() => setDraft({ ...draft, [key]:value })}>{name}</button>)}</div>
        </fieldset>)}
        <small>Формат, опыт и занятость определяем по тексту вакансии.</small>
        <div><strong>Дата публикации</strong><div className="periods">{Object.entries(periods).map(([v,label]) =>
          <button key={v} type="button" aria-pressed={draft.period === v} onClick={() => setDraft({ ...draft, period:v })}>{label}</button>)}</div></div>
        <button className="secondary">Применить фильтры</button>
      </aside>
    </form>
    <div className="feed">
      {tabs}
      <div className="actions spread">
        <strong aria-live="polite">{loading ? 'Поиск…' : error || total === undefined ? 'Вакансии' : 'Найдено · ' + total.toLocaleString('ru-RU')}</strong>
        <div className="actions">
        <select className="compact" aria-label="Вакансий на странице" value={filter.items_per_page} onChange={event => {
          const size = event.target.value;
          setDraft({ ...draft, items_per_page: size });
          setFilter({ ...filter, items_per_page:size, page:1 });
        }}>{[12,24,48].map(n => <option key={n} value={n}>По {n}</option>)}</select>
        <select className="compact" aria-label="Сортировка" value={filter.sort} onChange={(event) => {
          const sort = event.target.value;
          setDraft({ ...draft, sort });
          setFilter({ ...filter, sort, currency: draft.currency, page: 1 });
        }}>
          <option value="date_desc">Сначала новые</option><option value="date_asc">Сначала старые</option>
          <option value="salary_desc">Сначала выше · {draft.currency}</option><option value="salary_asc">Сначала ниже · {draft.currency}</option>
        </select>
        </div>
      </div>
      {activeFilters.length > 0 && <div className="active-search actions">
        {activeFilters.map(key => <button key={key} type="button" className="secondary" onClick={() => {
          setDraft({ ...draft, [key]: defaults[key] });
          setFilter({ ...filter, [key]: defaults[key], page:1 });
        }}>{label(key)} <Icon name="close" size={14}/></button>)}
      </div>}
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
      {!error && <Pagination label="Страницы ленты" page={page} pages={pages} move={move} disabled={loading}/>}
    </div>
  </section>;
}
