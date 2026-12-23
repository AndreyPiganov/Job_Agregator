import { Icon } from './visuals';

export function Pagination({ page, pages, move, disabled, label }: {
  page: number; pages: number; move: (page: number) => void; disabled?: boolean; label: string;
}) {
  if (pages <= 1) return null;
  const start = Math.max(1, Math.min(page - 1, pages - 2));
  const buttons = Array.from(new Set([1, start, start + 1, start + 2, pages])).filter(n => n <= pages);
  return <nav className="pagination" aria-label={label}>
    <button className="secondary" disabled={disabled || page <= 1} aria-label="Предыдущая страница" onClick={() => move(page - 1)}><Icon name="left" size={16}/></button>
    {buttons.map((n, i) => <span key={n}>
      {i > 0 && n - buttons[i - 1] > 1 && <span aria-hidden="true">…</span>}
      <button className={n === page ? '' : 'secondary'} aria-current={n === page ? 'page' : undefined}
        aria-label={'Страница ' + n} disabled={disabled} onClick={() => move(n)}>{n}</button>
    </span>)}
    <button className="secondary" disabled={disabled || page >= pages} aria-label="Следующая страница" onClick={() => move(page + 1)}><Icon name="right" size={16}/></button>
  </nav>;
}
