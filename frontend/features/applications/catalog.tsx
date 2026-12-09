'use client';

import { useEffect, useState } from 'react';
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

const sourceNames: Record<string, string> = { 'hh.ru': 'HeadHunter', 'trudvsem.ru': 'Работа России' };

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

export function VacancyCatalog({ savedLinks, prepare, refresh }: {
  savedLinks: string[];
  prepare: (row: CatalogVacancy) => void;
  refresh: number;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ query: '', page: 1 });
  const [result, setResult] = useState<CatalogPage>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const { query, page } = filter;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ q: query, page: String(page) });
    void api<CatalogPage>('vacancies?' + params)
      .then((data) => { if (active) setResult(data); })
      .catch((failure: Error) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [query, page, refresh]);

  const saved = new Set(savedLinks.map((link) => hhId(originalUrl(link))));
  const rows = result?.vacancies ?? [];
  return <section className="stack" aria-label="Общая лента">
    <form className="card filter-bar" role="search" onSubmit={(event) => {
      event.preventDefault();
      setFilter({ query: search.trim(), page: 1 });
    }}>
      <label>Вакансия или компания
        <input type="search" value={search} maxLength={200} onChange={(event) => setSearch(event.target.value)}
          placeholder="Например, Node.js" />
      </label>
      <button className="secondary">Найти</button>
    </form>
    {loading ? <p className="empty" role="status">Загружаем вакансии…</p>
      : error ? <p className="notice" role="alert">{error}</p>
      : rows.length === 0 ? <p className="card empty">{query
        ? 'По этому запросу на странице ничего не найдено.'
        : 'На этой странице пока нет вакансий из источников.'}</p>
      : <div className="catalog-grid">
        {rows.map((row) => {
          const url = originalUrl(row.link);
          const id = hhId(url);
          const meta = [row.company?.name, row.city, salaryLabel(row)].filter(Boolean);
          return <article className="card editor stack catalog-card" key={row.id}>
            <div className="actions"><span className="pill">{sourceName(url)}</span></div>
            <h2>{row.title}</h2>
            {meta.length > 0 && <p>{meta.join(' · ')}</p>}
            <div className="actions catalog-actions">
              {url && <a href={url.href} target="_blank" rel="noreferrer">Открыть источник</a>}
              {id && (saved.has(id)
                ? <span className="list-meta">Уже в моих вакансиях</span>
                : <button className="secondary" type="button" onClick={() => prepare(row)}>Подготовить отклик</button>)}
            </div>
          </article>;
        })}
      </div>}
    {(page > 1 || (!error && rows.length === result?.page_info?.items_per_page)) &&
      <div className="actions" aria-label="Страницы ленты">
        <button className="secondary" type="button" disabled={loading || page === 1}
          onClick={() => setFilter({ query, page: page - 1 })}>Назад</button>
        <span>Страница {page}</span>
        <button className="secondary" type="button"
          disabled={loading || Boolean(error) || page === 10000 || rows.length !== result?.page_info?.items_per_page}
          onClick={() => setFilter({ query, page: page + 1 })}>Дальше</button>
      </div>}
  </section>;
}
