'use client';

import { CompanyMark, Tags } from './spectrum';
import { VacancyBadges, VacancyDescription } from './vacancy-view';
import { useEffect, useRef, useState } from 'react';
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
  salary_gross?: boolean;
  work_format?: string;
  experience?: string;
  employment?: string;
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
const filterKeys = Object.keys(defaults) as (keyof typeof defaults)[];
const periods = { '': 'Всё время', day: 'За сутки', '3_days': 'За 3 дня', week: 'За неделю' };

// Show only technologies explicitly mentioned in the listing.
const technologies = /(?<![\p{L}\d])(?:Node\.js|TypeScript|JavaScript|PostgreSQL|Kafka|Docker|Kubernetes|Python|Go(?:lang)?|Java|C\+\+|C#|PHP|React|Vue(?:\.js)?|Redis|SQL|Git|REST API|Linux|NestJS|Figma|Excel)(?![\p{L}\d])/giu;

function vacancyTags(row: CatalogVacancy) {
  const matches = (row.title + ' ' + row.description).match(technologies) ?? [];
  return Array.from(new Map(matches.map(tag => [tag.toLowerCase(), tag])).values());
}

function VacancyPreview({ row, saved, prepare, close }: {
  row: CatalogVacancy; saved: ReadonlySet<string | undefined>; prepare: () => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const backdrop = useRef(false);
  const url = originalUrl(row.link);
  const id = hhId(url);
  const salary = salaryLabel(row);
  const company = row.company?.name || sourceName(url);

  useEffect(() => { dialog.current?.showModal(); }, []);

  return <dialog ref={dialog} className="resume-dialog vacancy-preview" aria-labelledby="vacancy-heading"
    onClose={close}
    onPointerDown={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      backdrop.current = event.target === event.currentTarget && event.button === 0 &&
        (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
    }}
    onClick={event => {
      if (backdrop.current && event.target === event.currentTarget) event.currentTarget.close();
      backdrop.current = false;
    }}>
    <header className="actions spread">
      <span>Вакансия</span>
      <button className="icon-btn" type="button" aria-label="Закрыть вакансию" onClick={() => dialog.current?.close()}>
        <Icon name="close"/>
      </button>
    </header>
    <div className="resume-paper">
      <h2 id="vacancy-heading">{row.title}</h2>
      {salary && <div className="vacancy-salary"><strong>{salary}</strong>
        {typeof row.salary_gross === 'boolean' && <small>{row.salary_gross ? 'до вычета налогов' : 'на руки'}</small>}
      </div>}
      <div className="company"><CompanyMark name={company}/>{company}<small>· {sourceName(url)}</small></div>
      <VacancyBadges row={row}/>
      <Tags values={vacancyTags(row)}/>
      <h3>Описание вакансии</h3>
      <VacancyDescription description={row.description}/>
    </div>
    <footer>
      <div className="actions spread">
        {url ? <a className="text-link" href={url.href} target="_blank" rel="noopener noreferrer">
          Открыть на {sourceName(url)} <Icon name="open" size={15}/>
        </a> : <small>Ссылка на источник недоступна</small>}
        {id && (saved.has(id) ? <span className="positive">В моих вакансиях</span> :
          <button type="button" onClick={prepare}>Подготовить отклик</button>)}
      </div>
    </footer>
  </dialog>;
}

function salaryError({ min_salary, max_salary }: typeof defaults) {
  if ([min_salary, max_salary].some(value => !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 999999999)) {
    return 'Укажи целую сумму от 0 до 999 999 999.';
  }
  if (min_salary && max_salary && Number(min_salary) > Number(max_salary)) {
    return 'Зарплата «от» больше зарплаты «до».';
  }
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
  const [preview, setPreview] = useState<CatalogVacancy>();
  const pending = useRef<number | undefined>(undefined);
  const { page } = filter;
  const salaryWarning = salaryError(draft);
  useEffect(() => () => window.clearTimeout(pending.current), []);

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

  const saved = new Set(savedLinks.map(link => hhId(originalUrl(link))));
  const rows = result?.vacancies ?? [];
  const total = result?.page_info?.total;
  const pages = Math.min(10000, total === undefined
    ? page + Number(rows.length === result?.page_info?.items_per_page)
    : Math.ceil(total / Number(filter.items_per_page)));
  const activeFilters = filterKeys.filter(key =>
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
  function change(patch: Partial<typeof defaults>, delay = false) {
    window.clearTimeout(pending.current);
    const next = { ...draft, ...patch };
    setDraft(next);
    function apply() {
      const values = salaryError(next) ? { ...next, min_salary: '', max_salary: '' } : next;
      setFilter(current => {
        if (!error && current.page === 1 && filterKeys.every(key => current[key] === values[key])) {
          return current;
        }
        return { ...values, page: 1 };
      });
    }
    if (delay) pending.current = window.setTimeout(apply, 350);
    else apply();
  }
  function reset() { change(defaults); }
  function move(page: number) {
    setFilter({ ...filter, page });
    window.scrollTo(0, 0);
  }
  return <section aria-label="Общая лента">
    <form className="catalog" role="search" onSubmit={(event) => {
      event.preventDefault();
      change({});
      setExpanded(false);
      window.scrollTo(0, 0);
    }}>
      <div className="catalog-search">
        <div className="searchbox"><Icon name="vacancies" size={21}/><input aria-label="Поиск вакансий" type="search" value={draft.q}
          maxLength={200} onChange={(e) => change({ q: e.target.value }, true)} placeholder="Поиск вакансий" /></div>
        <button>Найти</button>
        <button className="secondary mobile-filter" type="button" aria-label="Фильтры" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Icon name="filters"/></button>
      </div>
      <aside className="card filters stack" data-open={expanded}>
        <div className="actions spread"><h2><Icon name="filters"/>Фильтры</h2><button className="plain" type="button" onClick={reset}>Сбросить</button></div>
        <fieldset className="facet">
          <legend>Площадка</legend>
          <div className="facet-options">{Object.entries(options.source).map(([value,name]) =>
            <button type="button" className="secondary" key={value} aria-pressed={draft.source === value}
              onClick={() => change({ source: value })}>{value ? name : 'Все'}</button>)}</div>
        </fieldset>
        <label>Где искать<select value={draft.scope} onChange={(e) => change({ scope: e.target.value })}>
          <option value="">В названии и компании</option><option value="title,company_name,description">Везде</option><option value="title">В названии</option>
          <option value="company_name">В компании</option><option value="description">В описании</option></select></label>
        <label>Исключить слова<input value={draft.exclude} maxLength={200} placeholder="Через запятую" onChange={e => change({ exclude: e.target.value }, true)}/></label>
        <label>Города<input value={draft.city} maxLength={200} placeholder="Москва, Казань" onChange={(e) => change({ city: e.target.value }, true)}/></label>
        <div><div className="actions spread"><strong>Зарплата</strong>
          <select className="compact" aria-label="Валюта" value={draft.currency} onChange={(e) => change({ currency: e.target.value })}>
            {['RUB','USD','EUR','KZT','BYN'].map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="fields">{(['min_salary','max_salary'] as const).map((name,i) =>
            <input key={name} type="number" min={0} max={999999999} aria-label={i ? 'Зарплата до' : 'Зарплата от'} placeholder={i ? 'До' : 'От'}
              value={draft[name]} onChange={(e) => change({ [name]: e.target.value }, true)}/>)}</div>
          {salaryWarning && <small className="salary-error" role="alert">{salaryWarning} Фильтр по сумме отключён.</small>}
        </div>
        <label className="checkbox salary-toggle"><input type="checkbox" checked={!!draft.with_salary}
          onChange={e => change({ with_salary: e.target.checked ? 'true' : '' })}/>Только с зарплатой</label>
        {(['work_format', 'experience', 'employment'] as const).map((key,i) => <fieldset className="facet" key={key}>
          <legend>{['Формат работы', 'Опыт работы', 'Занятость'][i]}</legend>
          <div className="facet-options">{Object.entries(options[key]).map(([value,name]) =>
            <button type="button" className="secondary" key={value} aria-pressed={draft[key] === value}
              onClick={() => change({ [key]: value })}>{name}</button>)}</div>
        </fieldset>)}
        <small>Формат, опыт и занятость определяем по тексту вакансии.</small>
        <div><strong>Дата публикации</strong><div className="periods">{Object.entries(periods).map(([v,label]) =>
          <button key={v} type="button" aria-pressed={draft.period === v} onClick={() => change({ period: v })}>{label}</button>)}</div></div>
        <button className="mobile-filter" type="button" onClick={() => {
          setExpanded(false);
          window.scrollTo(0, 0);
        }}>К вакансиям <Icon name="arrow" size={16}/></button>
      </aside>
    </form>
    <div className="feed">
      {tabs}
      <div className="actions spread">
        <strong aria-live="polite">{loading ? 'Поиск…' : error || total === undefined ? 'Вакансии' : 'Найдено · ' + total.toLocaleString('ru-RU')}</strong>
        <div className="actions">
        <select className="compact" aria-label="Вакансий на странице" value={draft.items_per_page} onChange={event => change({ items_per_page: event.target.value })}>{[12,24,48].map(n => <option key={n} value={n}>По {n}</option>)}</select>
        <select className="compact" aria-label="Сортировка" value={draft.sort} onChange={event => change({ sort: event.target.value })}>
          <option value="date_desc">Сначала новые</option><option value="date_asc">Сначала старые</option>
          <option value="salary_desc">Сначала выше · {draft.currency}</option><option value="salary_asc">Сначала ниже · {draft.currency}</option>
        </select>
        </div>
      </div>
      {activeFilters.length > 0 && <div className="active-search actions">
        {activeFilters.map(key => <button key={key} type="button" className="secondary" onClick={() => change({ [key]: defaults[key] })}>{label(key)} <Icon name="close" size={14}/></button>)}
      </div>}
      {loading && !rows.length ? <p role="status" className="empty">Загружаем вакансии…</p> : error ? <p className="notice" role="alert">{error}</p>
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
            return <article className="card editor stack job" key={row.id} inert={loading}>
              <div className="actions spread job-top">
                <span className="company"><CompanyMark name={company}/>{company}
                  <small>· {sourceName(url)}</small></span>
                {id && (saved.has(id) ? <span className="positive">В моих вакансиях</span> :
                  <button className="icon-btn" type="button" title="Подготовить отклик"
                    aria-label={'Подготовить отклик · ' + row.title} onClick={() => prepare(row)}><Icon name="bookmark" size={19}/></button>)}
              </div>
              <div className="actions spread job-head"><h2>{row.title}</h2>{salary && <strong className="pay">{salary}</strong>}</div>
              <VacancyBadges row={row}/>
              <div className="job-info">
                <Tags values={vacancyTags(row).slice(0, 5)}/>
                <button type="button" className="job-open" aria-haspopup="dialog"
                  aria-label={'Подробнее · ' + row.title} onClick={() => setPreview(row)}>
                  Подробнее <Icon name="arrow" size={16}/>
                </button>
              </div>
            </article>;
          })}
      {!error && <Pagination label="Страницы ленты" page={page} pages={pages} move={move} disabled={loading}/>}
    </div>
    {preview && <VacancyPreview row={preview} saved={saved}
      prepare={() => prepare(preview)} close={() => setPreview(undefined)}/>}
  </section>;
}
