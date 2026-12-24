'use client';

import { useEffect, useState } from 'react';

const paths = {
  attention: 'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0M12 7v6m0 3v.1',
  copy: 'M9 8h10q2 0 2 2v9q0 2-2 2H10q-2 0-2-2V10q0-2 1-2ZM15 5V4q0-1-2-1H5q-2 0-2 2v8q0 2 2 2',
  edit: 'M4 16 17 3l4 4L8 20l-5 1ZM14 6l4 4',
  trash: 'M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7',
  today: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1Z',
  vacancies: 'M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 1 0 0 15ZM16 16l5 5',
  applications: 'm3 10 18-7-7 18-3-8-8-3Zm8 3L21 3',
  messages: 'M21 11.6a8.9 8.9 0 0 1-9 8.6 10 10 0 0 1-4.1-.9L3 21l1.5-4.8A8 8 0 0 1 3 11.6a9 8.6 0 0 1 18 0ZM8 10h8m-8 4h5',
  interviews: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M8 15h1m4 0h2',
  resumes: 'M5 3a1 1 0 0 1 1-1h8l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1Zm9-1v6h5M9 12h6m-6 4h6',
  platforms: 'm12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  market: 'M3 18 10 11l4 4 7-9m-6 0h6v6',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM10 2h4l.7 2.7 2.1 1.2 2.7-.7 2 3.6-2 2.1v2.2l2 2.1-2 3.6-2.7-.7-2.1 1.2L14 22h-4l-.7-2.7-2.1-1.2-2.7.7-2-3.6 2-2.1v-2.2l-2-2.1 2-3.6 2.7.7 2.1-1.2Z',
  logout:'M10 4H5v16h5m-1-8h12m-5-5 5 5-5 5',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  moon:'M21 14A9 9 0 0 1 10 3a9.2 9.2 0 1 0 11 11Z',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
  menu:'M3 6h18M3 12h18M3 18h18',
  plus:'M5 12h14M12 5v14',
  close:'m6 6 12 12M6 18 18 6',
  left:'m15 6-6 6 6 6', right:'m9 6 6 6-6 6', arrow:'M4 12h16m-6-6 6 6-6 6',
  refresh:'M20 5v5h-5M4 19v-5h5m10.5-5a8 8 0 0 0-15-1m0 7a8 8 0 0 0 15 1',
  filters:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4h4v4H7zM13 10h4v4h-4zM7 16h4v4H7z',
  check:'m4 12 5 5L20 6',
  bookmark:'M6 3h12v18l-6-4-6 4Z',
  briefcase:'M4 7h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2Zm4 0V4h8v3M2 12q10 3 20 0m-10 0v3',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  target:'M21 12a9 9 0 1 1-9-9m4 9a4 4 0 1 1-4-4m0 4 8-8m-4-1v5h5',
  pin:'M19 10q0 5-7 12-7-7-7-12a7 7 0 0 1 14 0ZM14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  open:'M10 5H4v15h15v-6m-9 0L21 3h-7m7 0v7',
  eye:'M2 12q10-15 20 0-10 15-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  hide:'M3 3l18 18M6 6Q3 8 2 12q6 9 14 6M10 5q7-2 12 7l-2 3',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  spark:'m10 5 2.4 6 5.6 2-5.6 2.2L10 21l-2.3-5.8L2 13l5.7-2L10 5Zm9-3v6m-3-3h6',
};

export function Icon({ name, size = 19 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Brand() {
  return <div className="brand"><svg aria-hidden="true" viewBox="0 0 36 36" width="36" height="36">
    <rect width="36" height="36" rx="11" fill="#6659ef"/>
    <path d="M6 18 29 7 20 30l-4-10Z" fill="#fff"/><path d="M16 20 29 7 13 19v7Z" fill="#bcb7ff"/>
    </svg><span>Job<span>Aggregator</span></span></div>;
}

export function ThemeSwitch({ labeled = false }: { labeled?: boolean }) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setDark(document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark' : media.matches);
    sync();
    media.addEventListener('change', sync);
    window.addEventListener('ja-theme', sync);
    return () => {
      media.removeEventListener('change', sync);
      window.removeEventListener('ja-theme', sync);
    };
  }, []);
  const label = dark ? 'Включить светлую тему' : 'Включить тёмную тему';
  return <button type="button" className="icon-btn" title={label} aria-label={label} onClick={() => {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    window.dispatchEvent(new Event('ja-theme'));
    try { localStorage.setItem('ja-theme', theme); } catch { /* Storage is optional. */ }
  }}><Icon name={dark ? 'sun' : 'moon'} />{labeled && (dark ? 'Светлая тема' : 'Тёмная тема')}</button>;
}
