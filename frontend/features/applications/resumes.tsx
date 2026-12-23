'use client';

import { Tags } from './spectrum';
import { Fragment, useEffect, useRef, useState } from 'react';
import { experienceSummary, importedHistory, localHistory, skillNames, splitResume, tenure, type History, type ResumePayload, structuredHistory, monthCountLabel } from './experience';
import { PersonalData } from './personal-data';
import { Icon } from './visuals';
import { api, SessionExpired } from './api';
import { ResumeEditor, SkillTags } from './resume-editor';
import type { HhResume, Resume, ResumeDetails, Workspace } from './types';

type Props = {
  workspace: Workspace;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>;
  updateWorkspace: (workspace: Workspace) => void;
};

type Entry = { kind: 'local'; item: Resume } | { kind: 'hh'; item: HhResume };
type Panel = { mode: 'view' | 'edit'; entry: Entry } | { mode: 'new' | 'import'; entry?: never };

const privateVisibility = 3;

function hasExperience(resume: HhResume) {
  if (resume.details) return !!resume.details.companies?.length;
  return /^Опыт работы\r?\n\S/.test(resume.description);
}

function updatedAt(value: Resume['updated_at']) {
  if (!value) return '';
  const date = typeof value === 'string' ? new Date(value) : new Date(Number(value.seconds) * 1000);
  return Number.isNaN(date.valueOf()) ? '' : 'Обновлено ' + date.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
  });
}

function ResumeCard({ entry, selected, open }: { entry: Entry; selected: boolean; open: () => void }) {
  const local = entry.kind === 'local';
  const experience = entry.item.details ? monthCountLabel(entry.item.total_experience_months ?? 0) : local
    ? experienceSummary(entry.item.about ?? '', entry.item.work_experiences)
    : experienceSummary(entry.item.description ?? '');
  const skills = entry.item.details?.skills ?? (local ? entry.item.skills?.map(skill => skill.name) : []);
  return <button className="card resume-card" type="button" onClick={open} aria-haspopup="dialog">
    <span className="resume-heading">
      <span className="tile"><Icon name="resumes" size={23}/></span>
      <span><strong>{entry.item.title}</strong>
        <small>{local ? updatedAt(entry.item.updated_at) || 'JobAggregator' : 'Только просмотр'}</small>
      </span>
    </span>
    <span className="resume-meta">
      {selected && <span className="positive"><Icon name="check" size={14}/>{local ? 'Для анализа' : 'Для откликов на HH'}</span>}
      {local ? !selected && <span>Можно редактировать</span> : <>
        <span><Icon name="eye" size={16}/>Новые просмотры · {entry.item.views}</span>
        <span>Приглашения · {entry.item.invitations}</span>
        {!hasExperience(entry.item) && <span>Опыт не загружен</span>}
      </>}
      {experience && <span>{experience}</span>}
    </span>
    <Tags values={(skills ?? []).slice(0, 4)}/>
    <span className="resume-bottom">{local ? 'Моё резюме' : 'HeadHunter'}
      <span>Открыть <Icon name="arrow" size={16}/></span>
    </span>
  </button>;
}

function Experience({ history }: { history: History }) {
  return <>
    <h3 className="experience-title">Опыт работы <span>{history.total}</span></h3>
    {history.companies.map((company, index) => <section className="employer" key={index}>
      <header>
        <span className="tile"><Icon name="briefcase" size={19}/></span>
        <div><h4>{company.name}</h4><span>{tenure(company.roles)}</span></div>
      </header>
      {company.roles.map((job, i) => <div key={i} className="career-step">
        <h5>{job.position}</h5>
        <div className="career-period">
          <span>{job.period}</span>
          {company.roles.length > 1 && <span>{tenure([job])}</span>}
        </div>
        {job.description && <p className="preserve">{job.description}</p>}
      </div>)}
    </section>)}
  </>;
}

function ResumeText({ text, skills = [], details }: { text: string; skills?: string[]; details?: ResumeDetails }) {
  if (details) {
    const history = structuredHistory(details);
    const names = [...new Set([...(details.skills ?? []), ...skills])];
    return <>
      {history && <Experience history={history}/>}
      {!!names.length && <><h3>Навыки</h3><SkillTags names={names}/></>}
      {text && <><h3>О себе</h3><p className="preserve">{text}</p></>}
      {details.education && <><h3>Образование</h3><p className="preserve">{details.education}</p></>}
    </>;
  }
  const chunks = splitResume(text);
  const skillIndex = chunks.findIndex((chunk, i) => i % 2 && chunk === 'Навыки');
  const names = skillNames([...skills, ...chunks.filter((_, i) => i % 2 === 0 && chunks[i-1] === 'Навыки')].join('\n'));
  const tags = names.length ? <><h3>Навыки</h3><SkillTags names={names}/></> : null;
  return <>{chunks.map((chunk, index) => {
    if (!chunk.trim()) return null;
    if (index === 0) return <p className="preserve" key={index}>{chunk.trim()}</p>;
    if (index % 2 === 0) return null;
    if (chunk === 'Навыки') return index === skillIndex ? <Fragment key={index}>{tags}</Fragment> : null;
    const body = chunks[index + 1]?.trimEnd();
    const history = chunk === 'Опыт работы' && body && importedHistory(body);
    if (history) return <Experience key={index} history={history}/>;
    return <Fragment key={index}>
      <h3>{chunk}</h3>
      {body && <p className="preserve">{body}</p>}
    </Fragment>;
  })}{skillIndex < 0 && tags}</>;
}

function LocalDetails({ item }: { item: Resume }) {
  const history = localHistory(item.work_experiences);
  const meta = [item.city, item.salary_amount && [item.salary_amount.toLocaleString('ru-RU'), item.salary_currency].join(' ')].filter(Boolean);
  return <>
    {!!meta.length && <p>{meta.join(' · ')}</p>}
    <ResumeText details={item.details} text={item.about ?? ''} skills={item.skills?.map((s) => s.name)}/>
    {history ? <Experience history={history}/> : !!item.work_experiences?.length && <><h3>Опыт работы</h3>
      {item.work_experiences.map((job) => <div className="job-entry" key={job.id}>
        <strong>{job.position}</strong>
        <p>{[job.company_name, job.city].filter(Boolean).join(' · ')}</p>
        <small>{job.started_at} — {job.ended_at || 'по настоящее время'}</small>
        {job.description && <p className="preserve">{job.description}</p>}
      </div>)}</>}
    {!!item.educations?.length && <><h3>Образование</h3>
      {item.educations.map((edu) => <p key={edu.id}>{[edu.institution_name, edu.faculty, edu.specialization?.name].filter(Boolean).join(' · ')}</p>)}</>}
    {!!item.certificates?.length && <><h3>Сертификаты</h3>
      {item.certificates.map((cert) => <p key={cert.id}>{[cert.title, cert.issuer].filter(Boolean).join(' · ')}</p>)}</>}
    {!item.about && !item.details?.companies?.length && !item.details?.skills?.length && !item.work_experiences?.length && <p>Добавь описание опыта для анализа вакансий.</p>}
  </>;
}

export function ResumesPanel({ workspace, busy, act, updateWorkspace }: Props) {
  const [resumes, setResumes] = useState<Resume[]>();
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [panel, setPanel] = useState<Panel>();
  const [notice, setNotice] = useState('');
  const [dialogError, setDialogError] = useState('');
  const backdrop = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const { resume_id: activeId, hh_resume_id: hhId } = workspace.settings;
  const hhCount = workspace.connections.hh_resume_ids.length;
  const local = panel?.entry?.kind === 'local' ? panel.entry.item : undefined;
  const hh = panel?.entry?.kind === 'hh' ? panel.entry.item : undefined;

  useEffect(() => {
    let active = true;
    setLoadError('');
    void api<Resume[]>('resumes')
      .then((items) => { if (active) setResumes(items); })
      .catch((error: Error) => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    if (!panel) { modal.close(); return; }
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    modal.querySelector<HTMLElement>('input, h2')?.focus({ preventScroll: true });
  }, [panel]);

  function open(next?: Panel) {
    setDialogError('');
    setNotice('');
    setPanel(next);
  }

  function run(action: () => Promise<void>) {
    setDialogError('');
    void act(async () => {
      try { await action(); }
      catch (error) {
        if (error instanceof SessionExpired) throw error;
        setDialogError((error as Error).message);
      }
    });
  }

  function save(title: string, payload: ResumePayload) {
    run(async () => {
      // Only a local entry can supply the ID for a text update. HH always creates a new copy.
      const saved = local
        ? await api<Resume>('resumes/' + local.id + '/text', 'PATCH', { title, ...payload })
        : await api<Resume>('resumes', 'POST', { title, ...payload, visibility: privateVisibility });
      setResumes((items) => [saved, ...(items ?? []).filter((item) => item.id !== saved.id)]);
      setRefresh((value) => value + 1);
      open({ mode: 'view', entry: { kind: 'local', item: saved } });
      setNotice(hh ? 'Копия сохранена в «Моих резюме».' : 'Резюме сохранено.');
    });
  }

  function selectResume(id: string) {
    run(async () => {
      updateWorkspace(await api<Workspace>('applications/resume', 'PUT', { resume_id: id }));
      setNotice('Резюме выбрано для анализа.');
    });
  }

  return <div className="stack resume-page">
    <header className="actions spread">
      <h1>Резюме</h1>
      <div className="resume-tools actions">
        <button className="secondary" type="button" disabled={busy} onClick={() => open({ mode:'import' })}><Icon name="resumes" size={16}/>Импорт из файла</button>
        <button type="button" disabled={busy} onClick={() => open({ mode:'new' })}><Icon name="plus" size={17}/>Создать резюме</button>
      </div>
    </header>
    <PersonalData ai={Boolean(workspace.connections.ai_available)}/>
    <section className="resume-list" aria-label="Мои резюме">
      <div className="actions spread">
        <h2>Мои резюме {resumes && <small>{resumes.length}</small>}</h2>
      </div>
      {loadError ? <div className="notice stack">
        <p role="alert">{loadError}</p><button className="secondary" onClick={() => setRefresh((value) => value + 1)}>Повторить</button>
      </div> : !resumes ? <p role="status">Загружаем резюме…</p>
        : resumes.length === 0 ? <p className="resume-hint">Здесь появятся твои резюме и редактируемые копии с HH.</p>
          : resumes.map((item) => <ResumeCard key={item.id} entry={{ kind:'local', item }} selected={item.id === activeId}
            open={() => open({ mode:'view', entry:{ kind:'local', item } })}/>)}
    </section>
    <section className="resume-list" aria-label="Резюме на HeadHunter">
      <div className="actions spread">
        <h2><span className="hh-logo">hh</span> Резюме на HH {workspace.connections.hh_connected && <small>{hhCount}</small>}</h2>
        {workspace.connections.hh_connected && <button className="secondary" type="button" disabled={busy}
          onClick={() => void act(async () => {
            setNotice('');
            await api('applications/resync-hh', 'POST');
            const next = await api<Workspace>('applications');
            updateWorkspace(next);
            const cards = next.resumes ?? [];
            setNotice('Опыт работы сохранён в ' + cards.filter(hasExperience).length + ' из ' + cards.length + ' резюме HH.');
          })}><Icon name="refresh" size={16}/>Обновить с HH</button>}
      </div>
      {!panel && notice && <p role="status">{notice}</p>}
      {!workspace.connections.hh_connected
        ? <p>Подключи hh.ru в разделе «Площадки», чтобы увидеть свои резюме.</p>
        : <>
          {hhCount === 0 && <p>Резюме пока нет. После создания резюме на HH нажми «Обновить с HH».</p>}
          {hhCount > (workspace.resumes?.length ?? 0) && <p className="notice">Не все карточки загрузились. Повтори обновление с HH.</p>}
          {workspace.resumes?.map((item) => <ResumeCard key={item.id} entry={{ kind:'hh', item }} selected={item.id === hhId}
            open={() => open({ mode:'view', entry:{ kind:'hh', item } })}/>)}
        </>}
      <a className="text-link" href="#platforms">Площадки и правила откликов <Icon name="right" size={16}/></a>
    </section>
    <dialog ref={dialog} className="resume-dialog" aria-labelledby="resume-heading"
      onPointerDown={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        backdrop.current = event.target === event.currentTarget && event.button === 0 &&
          (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
      }}
      onClick={(event) => {
        if (backdrop.current && event.target === event.currentTarget && !busy && panel?.mode === 'view') open();
        backdrop.current = false;
      }}
      onCancel={(event) => { event.preventDefault(); if (!busy) open(); }}>
      {panel && <>
        <header className="actions spread">
          <span className="actions">{hh && panel.mode === 'view'
            ? <><span className="hh-logo">hh</span>HeadHunter · Только просмотр</>
            : <><Icon name="resumes"/>Мои резюме</>}</span>
          <button className="icon-btn" type="button" aria-label="Закрыть" disabled={busy} onClick={() => open()}><Icon name="close"/></button>
        </header>
        {panel.mode === 'view' ? <>
          <article className="resume-paper">
            <h2 id="resume-heading" tabIndex={-1}>{panel.entry.item.title}</h2>
            {hh && <>
              <div className="resume-meta">
                <span><Icon name="eye" size={16}/>Новые просмотры · {hh.views}</span>
                <span><Icon name="messages" size={16}/>Приглашения · {hh.invitations}</span>
              </div>
              {!hasExperience(hh) && <p className="notice">В сохранённом тексте нет раздела «Опыт работы».</p>}
              <ResumeText details={hh.details} text={hh.description ?? ''} />
            </>}
            {local && <LocalDetails item={local}/>}
          </article>
          <footer>
            {notice && <p role="status" className="positive">{notice}</p>}
            {dialogError && <p role="alert">{dialogError}</p>}
            <div className="actions spread">
              {hh?.url && <a className="text-link" href={hh.url} target="_blank" rel="noreferrer">Открыть на hh.ru <Icon name="open" size={16}/></a>}
              {local && (local.id === activeId ? <span className="pill">Выбрано для анализа</span> :
                <button className="secondary" disabled={busy || (!local.about?.trim() && !local.details?.companies?.length && !local.details?.skills?.length && !local.work_experiences?.length)}
                  onClick={() => selectResume(local.id)}>Использовать для анализа</button>)}
              <button disabled={busy} onClick={() => open({ mode:'edit', entry: panel.entry })}>
                {hh ? <><Icon name="plus" size={17}/>Создать копию для анализа</> : 'Редактировать'}
              </button>
            </div>
          </footer>
        </> : <ResumeEditor resume={local} fromHh={hh} importing={panel.mode === 'import'} busy={busy} save={save}
          saveError={dialogError} cancel={() => open(panel.entry ? { mode:'view', entry:panel.entry } : undefined)} />}
      </>}
    </dialog>
  </div>;
}
