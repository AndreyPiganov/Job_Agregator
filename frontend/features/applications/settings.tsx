'use client';

import { FormEvent, useState } from 'react';
import { api } from './dashboard';
import type { Workspace } from './types';

type Props = {
  workspace: Workspace; busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>; reload: () => Promise<void>;
};
type Resume = { id: string; title: string };
const trackOptions = { node: 'Node.js / NestJS', go: 'Go', devops: 'DevOps' };

export function SettingsPanel({ workspace, busy, act, reload }: Props) {
  const { settings, connections } = workspace;
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [code, setCode] = useState<{ code: string; url: string; provider: string }>();
  const [resumeForm, setResumeForm] = useState(false);
  const [saved, setSaved] = useState(false);
  const liveReady = connections.live_enabled && connections.hh_connected;

  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const mode = data.get('mode')?.toString() || 'draft';
    if (mode === 'auto' && settings.mode !== 'auto' && !window.confirm('Включить автоматические отклики на HH?')) return;
    void act(async () => {
      await api('applications/settings', 'PUT', {
        tracks: data.getAll('tracks'), remote_only: data.get('remote') === 'on',
        minimum_salary_rub: Number(data.get('salary')), minimum_match: Number(data.get('score')),
        daily_limit: Number(data.get('limit')), mode,
        resume_id: data.get('resume') || undefined, hh_resume_id: data.get('hh-resume') || undefined,
      });
      await reload();
      setSaved(true);
    });
  }

  function createResume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void act(async () => {
      await api('resumes', 'POST', { title: data.get('title'), about: data.get('about') });
      setResumes(await api<Resume[]>('resumes'));
      setResumeForm(false);
    });
  }

  async function connection(provider: string, connected: boolean) {
    await act(async () => {
      setCode(undefined);
      if (connected) {
        await api('applications/connections/' + provider, 'DELETE');
        await reload();
      } else {
        const result = await api<{ code: string; url: string }>('applications/connections/' + provider, 'POST');
        setCode({ ...result, provider });
      }
    });
  }

  return <div className="settings-grid">
    <section className="card editor stack">
      <h2>Правила откликов</h2>
      <form className="stack" onSubmit={saveSettings} onChange={() => setSaved(false)}>
        <fieldset><legend>Направления</legend>
          {Object.entries(trackOptions).map(([id, name]) =>
            <label key={id} className="checkbox"><input type="checkbox" name="tracks" value={id}
              defaultChecked={settings.tracks.includes(id)} />{name}</label>)}
        </fieldset>
        <div className="fields">
          <label>Минимальная зарплата, ₽<input type="number" min={0} max={10_000_000} name="salary"
            defaultValue={settings.minimum_salary_rub} required /></label>
          <label>Порог мэтча<input type="number" min={85} max={100} name="score" defaultValue={settings.minimum_match} required /></label>
        </div>
        <label className="checkbox"><input type="checkbox" name="remote" defaultChecked={settings.remote_only} />Только удалённо</label>
        <div className="fields">
          <label>Откликов в день<input type="number" min={1} max={20} name="limit" defaultValue={settings.daily_limit} required /></label>
          <label>Режим<select name="mode" defaultValue={settings.mode}>
            <option value="draft">Черновики без отправки</option>
            <option value="manual" disabled={!liveReady}>Отправка по подтверждению</option>
            <option value="auto" disabled={!liveReady}>Автоотклики</option>
          </select></label>
        </div>
        <label>Резюме для анализа<select name="resume" defaultValue={settings.resume_id}>
          <option value="">Не выбрано</option>
          {settings.resume_id && !resumes.some((item) => item.id === settings.resume_id) &&
            <option value={settings.resume_id}>Текущее резюме</option>}
          {resumes.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        <div className="actions">
          <button type="button" className="secondary" disabled={busy}
            onClick={() => void act(async () => setResumes(await api<Resume[]>('resumes')))}>Загрузить резюме</button>
          <button type="button" className="plain" onClick={() => setResumeForm(!resumeForm)}>Добавить резюме</button>
        </div>
        <label>Резюме для отправки на HH<select name="hh-resume" key={settings.hh_resume_id + connections.hh_resume_ids.join(',')}
          defaultValue={settings.hh_resume_id}>
          <option value="">Не выбрано</option>
          {connections.hh_resume_ids.map((id) => <option key={id} value={id}>{id}</option>)}
        </select></label>
        <div className="actions">
          <button disabled={busy}>Сохранить настройки</button>
          {saved && <span role="status">Сохранено</span>}
        </div>
      </form>
      {resumeForm && <form className="stack" onSubmit={createResume}>
        <h3>Резюме для анализа вакансий</h3>
        <label>Должность<input name="title" maxLength={200} required /></label>
        <label>Опыт и навыки<textarea name="about" rows={6} maxLength={10_000} required /></label>
        <button disabled={busy}>Добавить</button>
      </form>}
    </section>
    <section className="card editor stack">
      <h2>Подключения</h2>
      {[{ key: 'hh', label: 'HeadHunter', connected: connections.hh_connected },
        { key: 'telegram', label: 'Telegram', connected: connections.telegram_connected }].map((item) =>
        <div className="connection" key={item.key}>
          <div><h3>{item.label}</h3><p>{item.connected ? 'Подключено' : 'Не подключено'}</p></div>
          <button className="secondary" disabled={busy} onClick={() => void connection(item.key, item.connected)}>
            {item.connected ? 'Отключить' : 'Подключить'}
          </button>
        </div>)}
      {code && <div className="notice" role="status">
        {code.url ? <><a href={code.url} target="_blank" rel="noreferrer">Открыть Telegram</a> и нажать Start.</>
          : <><p>Запусти <code>npm run connect</code> в папке <code>hh_browser_service</code>, введи этот код и войди в HH.</p>
            <code className="pairing-code">{code.code}</code></>}
        <p>Код действует 10 минут. После подключения нажми «Обновить».</p>
      </div>}
    </section>
  </div>;
}
