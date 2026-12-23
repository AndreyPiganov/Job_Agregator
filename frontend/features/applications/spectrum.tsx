'use client';

import { useEffect, useState } from 'react';
import { api } from './api';
import { monthCountLabel } from './experience';
import { Landscape } from './landscape';
import type { Resume, Vacancy, Workspace } from './types';
import { Icon } from './visuals';

export function Identity({ name, subtitle }: { name: string; subtitle: string }) {
  const initials = name.trim().split(/\s+/).filter((_, i, parts) => !i || i === parts.length - 1).map(part => part[0]).join('').toUpperCase();
  return <span className="identity">
    <span className="avatar" aria-hidden="true">{initials || <Icon name="user"/>}</span>
    <span>{name || 'Мой профиль'}<small>{subtitle}</small></span>
  </span>;
}

export function Tags({ values }: { values: string[] }) {
  if (!values.length) return null;
  return <span className="tags">{Array.from(new Set(values)).map(value => <span key={value}>{value}</span>)}</span>;
}

export function useSelectedResume({ settings, resumes }: Workspace) {
  const [local, setLocal] = useState<Resume>();
  const id = settings.resume_id;
  useEffect(() => {
    if (!id) return;
    let active = true;
    void api<Resume[]>('resumes').then(rows => {
      if (active) setLocal(rows.find(row => row.id === id));
    }).catch(() => { if (active) setLocal(undefined); });
    return () => { active = false; };
  }, [id]);
  if (id && local?.id === id) return {
    title: local.title, experience: monthCountLabel(local.total_experience_months ?? 0),
    skills: local.details?.skills ?? local.skills?.map(item => item.name) ?? [],
  };
  const hh = resumes?.find(row => row.id === settings.hh_resume_id);
  if (hh) return {
    title: hh.title, experience: monthCountLabel(hh.total_experience_months ?? 0),
    skills: hh.details?.skills ?? [],
  };
}

export function CompanyMark({ name }: { name: string }) {
  return <span aria-hidden="true" className="company-mark" data-tone={(name.charCodeAt(0) || 0) % 5}>
    {Array.from(name)[0]?.toUpperCase() || <Icon name="briefcase" size={17}/>}
  </span>;
}

export function SearchSummary({ workspace, next, onGroup }: {
  workspace: Workspace; next?: { title: string; date: string; time: string };
  onGroup: (group: 'drafts' | 'sent' | 'review') => void;
}) {
  const resume = useSelectedResume(workspace);
  const counts = applicationCounts(workspace.vacancies);
  return <aside className="search-summary stack" aria-label="Мой поиск">
    <section className="card stack">
      <div><Icon name="resumes" size={22}/><p>{resume ? 'Выбранное резюме' : 'Резюме для анализа'}</p></div>
      {resume ? <>
        <h3>{resume.title}</h3>
        {resume.experience && <span>{resume.experience} опыта</span>}
        <Tags values={resume.skills.slice(0, 4)} />
      </> : <p>Выбери резюме, чтобы оценивать вакансии.</p>}
      <a href="#resumes">Открыть резюме <Icon name="right" size={15}/></a>
    </section>
    <section className="card stack"><h3>Мои отклики</h3>
      {counts.map(([icon, label, count, group]) => <a className="summary-count" key={group}
        href="#applications" onClick={() => onGroup(group)}>
        <span className={'tile ' + icon}><Icon name={icon} size={17}/></span>{label}<strong>{count}</strong>
      </a>)}
    </section>
    {next && <a className="meeting-art" href="#interviews">
      <Landscape />
      {new Date(next.date + 'T' + next.time).toLocaleDateString('ru-RU', { day:'numeric', month:'long' })} в {next.time}
      <small>{next.title}</small>
    </a>}
  </aside>;
}

export function applicationCounts(vacancies: Vacancy[]) {
  return [
    ['resumes', 'Черновики', vacancies.filter(v => v.state === 'draft').length, 'drafts'],
    ['applications', 'Отправлено', vacancies.filter(v => v.state === 'applied').length, 'sent'],
    ['clock', 'На проверку', vacancies.filter(v => ['review','failed','unknown'].includes(v.state)).length, 'review'],
  ] as const;
}
