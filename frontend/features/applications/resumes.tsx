'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { Icon } from './visuals';
import { api } from './api';
import { readResume, resumeTextLimit } from './resume-import';
import type { HhResume, Resume, Workspace } from './types';

type Props = {
  workspace: Workspace;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>;
  updateWorkspace: (workspace: Workspace) => void;
};

const privateVisibility = 3;

function hasExperience(resume: HhResume) {
  return /^Опыт работы\r?\n\S/.test(resume.description);
}

export function ResumesPanel({ workspace, busy, act, updateWorkspace }: Props) {
  const [resumes, setResumes] = useState<Resume[]>();
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState<{ resume?: Resume; importing?: boolean; fromHh?: HhResume }>();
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
      const saved = edited
        ? await api<Resume>('resumes/' + edited.id + '/text', 'PATCH', { title, about })
        : await api<Resume>('resumes', 'POST', { title, about, visibility: privateVisibility });
      setResumes((items) => [saved, ...(items ?? []).filter((item) => item.id !== saved.id)]);
      setRefresh((value) => value + 1);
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
      <button type="button" disabled={busy} onClick={() => { setNotice(''); setEditor({ importing: true }); }}><Icon name="resumes" size={16}/>Импорт из файла</button>
      <button className="secondary" type="button" disabled={busy} onClick={() => { setNotice(''); setEditor({}); }}><Icon name="plus" size={16}/>Создать вручную</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {editor && <ResumeEditor key={editor.resume?.id ?? editor.fromHh?.id ?? String(editor.importing)} {...editor}
      busy={busy} save={save} cancel={() => setEditor(undefined)} />}
    <div className="stack" aria-label="Мои резюме">
      {loadError ? <div className="notice stack">
        <p role="alert">{loadError}</p><button className="secondary" onClick={() => setRefresh((value) => value + 1)}>Повторить</button>
      </div> : !resumes ? <p role="status">Загружаем резюме…</p>
        : resumes.length === 0 ? <p className="card empty">Для анализа вакансий создай резюме вручную, импортируй файл или сохрани копию резюме HH.</p>
          : resumes.map((resume) => <article className="card editor stack resume-card" key={resume.id}>
            <div className="actions spread">
              <h2>{resume.title}</h2>
              {resume.id === activeId && <span className="pill">Выбрано для анализа</span>}
            </div>
            {resume.about && <details><summary>Посмотреть текст</summary><p className="preserve">{resume.about}</p></details>}
            <div className="actions">
              {resume.id !== activeId && <button className="secondary" type="button" disabled={busy || (!resume.about?.trim() && !resume.work_experiences?.length)}
                onClick={() => selectResume(resume.id)}>Использовать для анализа</button>}
              <button className="plain" type="button" disabled={busy} onClick={() => {
                setNotice('');
                setEditor({ resume });
              }}>Редактировать</button>
            </div>
          </article>)}
    </div>
    <section className="card editor stack">
      <div className="actions spread">
        <h2>Резюме на HeadHunter</h2>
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
      {!workspace.connections.hh_connected
        ? <p>Подключи hh.ru в разделе «Площадки», чтобы увидеть свои резюме.</p>
        : <>
          {hhCount === 0 && <p>Резюме пока нет. После создания резюме на HH нажми «Обновить с HH».</p>}
          {hhCount > (workspace.resumes?.length ?? 0) && <p className="notice">Не все карточки загрузились. Повтори обновление с HH.</p>}
          {workspace.resumes?.map((resume) => <article className="card editor stack resume-card" key={resume.id}>
            <div className="actions spread">
              <h3 className="hh-title"><span className="hh-logo">hh</span>{resume.title}</h3>
              <span className="pill">{resume.id === hhId ? 'Для откликов на HH' : 'hh.ru'}</span>
            </div>
            <p className={hasExperience(resume) ? "positive" : ""}>{hasExperience(resume) ? 'Опыт работы сохранён' : 'В сохранённом тексте нет раздела «Опыт работы».'}</p>
            {resume.description && <details><summary>Посмотреть импортированный текст</summary>
              <p className="preserve">{resume.description}</p></details>}
            <div className="actions">
              <span>Новые просмотры: {resume.views}</span>
              <span>Приглашения: {resume.invitations}</span>
            </div>
            <div className="actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => {
                setNotice('');
                setEditor({ fromHh: resume });
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}>Создать копию для анализа</button>
              {resume.url && <a href={resume.url} target="_blank" rel="noreferrer">Открыть на hh.ru</a>}
            </div>
          </article>)}
        </>}
      <div className="actions"><a href="#platforms">Площадки и правила откликов</a></div>
    </section>
  </div>;
}

function ResumeEditor({ resume, importing, fromHh, busy, save, cancel }: {
  resume?: Resume;
  importing?: boolean;
  fromHh?: HhResume;
  busy: boolean;
  save: (title: string, text: string, edited?: Resume) => void;
  cancel: () => void;
}) {
  const [title, setTitle] = useState(resume?.title ?? fromHh?.title ?? '');
  const [text, setText] = useState(resume?.about ?? (fromHh?.description?.includes('\n') ? fromHh.description : ''));
  const [importedTitle, setImportedTitle] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const oversized = text.trim().length > resumeTextLimit;

  async function importFile(file?: File) {
    if (!file) return;
    const previousTitle = importedTitle;
    const filename = file.name.replace(/\.[^.]+$/, '').slice(0, 200);
    setText('');
    setTitle((value) => value === previousTitle ? '' : value);
    setImportedTitle('');
    setReading(true);
    setError('');
    try {
      setText(await readResume(file));
      setTitle((value) => value || filename);
      setImportedTitle(filename);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось прочитать файл.');
    } finally {
      setReading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reading && !busy && !oversized && title.trim() && (text.trim() || resume?.work_experiences?.length)) save(title.trim(), text.trim(), resume);
  }

  return <form className="card editor stack" onSubmit={submit}>
    {fromHh && <p className="notice">Проверь опыт и навыки. Если HH вернул только краткое описание, дополни его перед сохранением. Копия останется приватной и не изменится при обновлении с HH.</p>}
    <h2>{fromHh ? 'Копия резюме с HH' : importing ? 'Импорт резюме' : resume ? 'Редактировать резюме' : 'Новое резюме'}</h2>
    {importing && <label>Файл резюме (PDF, DOCX или TXT, до 5 МБ)
      <input type="file" accept=".pdf,.docx,.txt" disabled={reading || busy}
        onChange={(event) => void importFile(event.target.files?.[0])} />
    </label>}
    {reading && <p role="status">Извлекаем текст…</p>}
    {error && <p role="alert" className="notice">{error}</p>}
    <label>Должность<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} required /></label>
    <label>Опыт и навыки<textarea value={text} onChange={(event) => setText(event.target.value)} rows={10} required={!resume?.work_experiences?.length} disabled={reading} /></label>
    <p>{oversized ? 'Сократи текст до 10 000 символов. ' : ''}{text.trim().length} / {resumeTextLimit}</p>
    <div className="actions">
      <button disabled={busy || reading || oversized || !title.trim() || (!text.trim() && !resume?.work_experiences?.length)}>Сохранить резюме</button>
      <button className="secondary" type="button" disabled={busy || reading} onClick={cancel}>Отмена</button>
    </div>
  </form>;
}
