'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { api } from './api';
import { readResume, resumeTextLimit } from './resume-import';
import type { Resume, Workspace } from './types';

type Props = {
  workspace: Workspace;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>;
  updateWorkspace: (workspace: Workspace) => void;
};

const privateVisibility = 3;

function editPayload(resume: Resume) {
  return {
    city: resume.city,
    visibility: resume.visibility,
    search_status: resume.search_status,
    business_trip_readiness: resume.business_trip_readiness,
    salary_amount: resume.salary_amount,
    salary_currency: resume.salary_currency,
    employment_types: resume.employment_types,
    work_schedules: resume.work_schedules,
    work_formats: resume.work_formats,
    education_ids: resume.educations.map(({ id }) => id),
    work_experience_ids: resume.work_experiences.map(({ id }) => id),
    skill_ids: resume.skills.map(({ id }) => id),
    professional_role_ids: resume.professional_roles.map(({ id }) => id),
    certificates: resume.certificates.map(({ title, issuer, url, achieved_at }) => ({ title, issuer, url, achieved_at })),
  };
}

export function ResumesPanel({ workspace, busy, act, updateWorkspace }: Props) {
  const [resumes, setResumes] = useState<Resume[]>();
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState<{ resume?: Resume; importing?: boolean }>();
  const [notice, setNotice] = useState('');
  const { resume_id: activeId, hh_resume_id: hhId } = workspace.settings;
  const hhCount = workspace.connections.hh_resume_ids.length;

  useEffect(() => {
    let active = true;
    setLoadError('');
    void api<Resume[]>('resumes')
      .then((items) => { if (active) setResumes(items); })
      .catch((error: Error) => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [refresh]);

  function save(title: string, about: string, edited?: Resume) {
    void act(async () => {
      const current = edited ? await api<Resume>('resumes/' + edited.id) : undefined;
      const saved = await api<Resume>(current ? 'resumes/' + current.id : 'resumes', current ? 'PUT' : 'POST', {
        ...(current ? editPayload(current) : { visibility: privateVisibility }),
        title,
        about: about || undefined,
      });
      setResumes((items) => [saved, ...(items ?? []).filter((item) => item.id !== saved.id)]);
      setEditor(undefined);
      setNotice('Резюме сохранено.');
    });
  }

  function selectResume(id: string) {
    void act(async () => {
      updateWorkspace(await api<Workspace>('applications/resume', 'PUT', { resume_id: id }));
      setNotice('Резюме выбрано для анализа.');
    });
  }

  return <div className="narrow stack">
    <div className="actions">
      <button type="button" disabled={busy} onClick={() => { setNotice(''); setEditor({ importing: true }); }}>Импорт из файла</button>
      <button className="secondary" type="button" disabled={busy} onClick={() => { setNotice(''); setEditor({}); }}>Создать вручную</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {editor && <ResumeEditor key={editor.resume?.id ?? String(editor.importing)} {...editor}
      busy={busy} save={save} cancel={() => setEditor(undefined)} />}
    <div className="stack" aria-label="Мои резюме">
      {loadError ? <div className="notice stack">
        <p role="alert">{loadError}</p><button className="secondary" onClick={() => setRefresh((value) => value + 1)}>Повторить</button>
      </div> : !resumes ? <p role="status">Загружаем резюме…</p>
        : resumes.length === 0 ? <p className="card empty">Импортируй своё резюме или создай его вручную.</p>
          : resumes.map((resume) => <article className="card editor stack resume-card" key={resume.id}>
            <div className="actions spread">
              <h2>{resume.title}</h2>
              {resume.id === activeId && <span className="pill">Выбрано для анализа</span>}
            </div>
            {resume.about && <details><summary>Посмотреть текст</summary><p className="preserve">{resume.about}</p></details>}
            <div className="actions">
              {resume.id !== activeId && <button className="secondary" type="button" disabled={busy || !resume.about?.trim()}
                onClick={() => selectResume(resume.id)}>Использовать для анализа</button>}
              <button className="plain" type="button" disabled={busy} onClick={() => {
                setNotice('');
                setEditor({ resume });
              }}>Редактировать</button>
            </div>
          </article>)}
    </div>
    <section className="card editor stack">
      <h2>Резюме на HeadHunter</h2>
      <p>{workspace.connections.hh_connected
        ? `В подключённом аккаунте найдено резюме: ${hhCount}.`
        : 'Подключи аккаунт hh.ru в разделе «Площадки», чтобы использовать резюме для отправки откликов.'}</p>
      {hhId && <p>Для отправки выбрано резюме <code>{hhId}</code>.</p>}
      <p>Чтобы использовать текст резюме HH для анализа, скачай его на hh.ru и импортируй файл здесь.</p>
      <div className="actions"><a href="#platforms">Площадки и правила откликов</a></div>
    </section>
  </div>;
}

function ResumeEditor({ resume, importing, busy, save, cancel }: {
  resume?: Resume;
  importing?: boolean;
  busy: boolean;
  save: (title: string, text: string, edited?: Resume) => void;
  cancel: () => void;
}) {
  const [title, setTitle] = useState(resume?.title ?? '');
  const [text, setText] = useState(resume?.about ?? '');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const oversized = text.trim().length > resumeTextLimit;

  async function importFile(file?: File) {
    if (!file) return;
    setReading(true);
    setError('');
    try {
      setText(await readResume(file));
      setTitle((value) => value || file.name.replace(/\.[^.]+$/, '').slice(0, 200));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось прочитать файл.');
    } finally {
      setReading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!oversized && title.trim() && text.trim()) save(title.trim(), text.trim(), resume);
  }

  return <form className="card editor stack" onSubmit={submit}>
    <h2>{importing ? 'Импорт резюме' : resume ? 'Редактировать резюме' : 'Новое резюме'}</h2>
    {importing && <label>Файл резюме (PDF, DOCX или TXT, до 5 МБ)
      <input type="file" accept=".pdf,.docx,.txt" disabled={reading || busy}
        onChange={(event) => void importFile(event.target.files?.[0])} />
    </label>}
    {reading && <p role="status">Извлекаем текст…</p>}
    {error && <p role="alert" className="notice">{error}</p>}
    <label>Должность<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} required /></label>
    <label>Опыт и навыки<textarea value={text} onChange={(event) => setText(event.target.value)} rows={10} required /></label>
    <p>{oversized ? 'Сократи текст до 10 000 символов. ' : ''}{text.trim().length} / {resumeTextLimit}</p>
    <div className="actions">
      <button disabled={busy || reading || oversized || !title.trim() || !text.trim()}>Сохранить резюме</button>
      <button className="secondary" type="button" disabled={busy || reading} onClick={cancel}>Отмена</button>
    </div>
  </form>;
}
