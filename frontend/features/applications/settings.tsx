'use client';

import { FormEvent, useEffect, useState } from 'react';
import { api } from './api';
import type { Resume, Workspace, WorkspacePanelProps } from './types';

type Provider = 'hh' | 'telegram';
type Pairing = { code: string; url: string; expires_in: number };
const trackOptions = { node: 'Node.js / NestJS', go: 'Go', devops: 'DevOps' };

// ── HH connect flow ──────────────────────────────────────────────

type HhConnectState =
  | { step: 'idle' }
  | { step: 'form' }
  | { step: 'start', identifier: string, connect_id: string }
  | { step: 'verify', connect_id: string, code: string };

export function ApplicationRules({ workspace, busy, act, reload }: WorkspacePanelProps) {
  const { settings, connections } = workspace;
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [resumeLoadError, setResumeLoadError] = useState('');
  const [saved, setSaved] = useState(false);
  const liveReady = connections.live_enabled && connections.hh_connected && connections.hh_resume_ids.length > 0;

  useEffect(() => {
    let active = true;
    void api<Resume[]>('resumes')
      .then((items) => { if (active) setResumes(items); })
      .catch((error: Error) => { if (active) setResumeLoadError(error.message); });
    return () => { active = false; };
  }, []);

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

  return <section className="card editor stack">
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
        <label>Режим<select name="mode" key={settings.mode} defaultValue={settings.mode}>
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
      {resumeLoadError && <p role="alert">{resumeLoadError}</p>}
      <a href="#resumes">Управлять резюме</a>
      <label>Резюме для отправки на HH<select name="hh-resume" key={settings.hh_resume_id + connections.hh_resume_ids.join(',')}
        defaultValue={settings.hh_resume_id}>
        <option value="">Не выбрано</option>
        {connections.hh_resume_ids.map((id) => <option key={id} value={id}>{workspace.resumes?.find((item) => item.id === id)?.title || id}</option>)}
      </select></label>
      <div className="actions">
        <button disabled={busy}>Сохранить настройки</button>
        {saved && <span role="status">Сохранено</span>}
      </div>
    </form>
  </section>;
}

// ── Habr Карьера connect flow (email + пароль, без кода из СМС) ──

type HabrConnectState =
  | { step: 'idle' }
  | { step: 'form' }
  | { step: 'start', connect_id: string };

export function HabrConnectionCard({ workspace, busy, act, reload }: WorkspacePanelProps) {
  const { connections } = workspace;
  const connected = connections.habr_connected;
  const [habrState, setHabrState] = useState<HabrConnectState>({ step: 'idle' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');

  // Если привязка прошла — сбрасываем форму.
  useEffect(() => {
    if (connected && habrState.step !== 'idle') {
      setHabrState({ step: 'idle' });
      setEmail('');
      setPassword('');
    }
  }, [connected, habrState.step]);

  async function startHabrConnect() {
    if (!email.trim()) return;
    void act(async () => {
      setMessage('');
      try {
        const result = await api<{ connect_id: string }>('applications/habr/connect/start', 'POST', {});
        setHabrState({ step: 'start', connect_id: result.connect_id });
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Не удалось начать привязку.');
        setHabrState({ step: 'idle' });
      }
    });
  }

  async function verifyHabrConnect() {
    if (!email.trim() || !password.trim() || habrState.step !== 'start') return;
    void act(async () => {
      setMessage('');
      try {
        await api('applications/habr/connect/verify', 'POST', {
          connect_id: habrState.connect_id,
          email,
          password,
        });
        await reload();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Вход не подтверждён. Попробуй ещё раз.');
      } finally {
        setEmail('');
        setPassword('');
        setHabrState({ step: 'idle' });
      }
    });
  }

  async function disconnectHabr() {
    void act(async () => {
      setMessage('');
      await api('applications/connections/habr', 'DELETE');
      await reload();
    });
  }

  return <section className="card editor stack">
    <div className="actions spread">
      <h2>Habr Карьера</h2>
      <span className="pill">{connected ? 'Подключено' : 'Не подключено'}</span>
    </div>
    <p>Войди через свой аккаунт Habr (email и пароль), чтобы связать профиль Хабр Карьера с платформой.</p>

    {connected && (
      <button className="secondary" type="button" disabled={busy} onClick={() => void disconnectHabr()}>
        Отключить Habr Карьеру
      </button>
    )}

    {!connected && habrState.step === 'idle' && (
      <button className="secondary" type="button" disabled={busy} onClick={() => setHabrState({ step: 'form' })}>
        Подключить Habr Карьеру
      </button>
    )}

    {!connected && habrState.step === 'form' && (
      <div className="notice stack">
        <label>Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com" maxLength={320} required autoComplete="email" />
        </label>
        <div className="actions">
          <button type="button" disabled={busy || !email.trim()} onClick={startHabrConnect}>
            Продолжить
          </button>
          <button className="secondary" type="button" disabled={busy}
            onClick={() => { setHabrState({ step: 'idle' }); setEmail(''); }}>
            Отмена
          </button>
        </div>
      </div>
    )}

    {!connected && habrState.step === 'start' && (
      <div className="notice stack">
        <p>Введи пароль от аккаунта Habr для входа.</p>
        <label>Пароль
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            maxLength={200} required autoComplete="current-password" />
        </label>
        <div className="actions">
          <button type="button" disabled={busy || !password.trim()} onClick={verifyHabrConnect}>
            Войти
          </button>
          <button className="secondary" type="button" disabled={busy}
            onClick={() => { setHabrState({ step: 'idle' }); setEmail(''); setPassword(''); }}>
            Отмена
          </button>
        </div>
      </div>
    )}

    {message && <p className="notice" role="status">{message}</p>}
  </section>;
}

export function ConnectionCard({ workspace, busy, act, reload, provider, children }: WorkspacePanelProps & {
  provider: Provider;
  children?: React.ReactNode;
}) {
  const { connections } = workspace;
  const telegram = provider === 'telegram';
  const connected = telegram ? connections.telegram_connected : connections.hh_connected;
  const [pending, setPending] = useState<(Pairing & { expiresAt: number })>();
  const [connectionMessage, setConnectionMessage] = useState('');
  // HH connect flow
  const [hhState, setHhState] = useState<HhConnectState>({ step: 'idle' });
  const [hhIdentifier, setHhIdentifier] = useState('');
  const [hhCode, setHhCode] = useState('');

  useEffect(() => {
    if (!pending) return;
    if (connected) {
      setPending(undefined);
      return;
    }

    let active = true;
    let timeout: ReturnType<typeof setTimeout>;
    const expiresAt = pending.expiresAt;
    async function check() {
      if (!active) return;
      if (Date.now() >= expiresAt) {
        await reload();
        if (active) {
          setPending(undefined);
          setConnectionMessage('Срок привязки истёк. Нажми «Подключить» ещё раз.');
        }
        return;
      }
      if (!busy) await reload();
      if (active) timeout = setTimeout(check, 5000);
    }
    timeout = setTimeout(check, 3000);
    return () => { active = false; clearTimeout(timeout); };
  }, [pending, connected, busy, reload]);

  function changeConnection() {
    void act(async () => {
      setPending(undefined);
      setConnectionMessage('');
      const path = 'applications/connections/' + provider;
      if (connected) {
        await api(path, 'DELETE');
        await reload();
      } else {
        const result = await api<Pairing>(path, 'POST');
        setPending({ ...result, expiresAt: Date.now() + result.expires_in * 1000 });
      }
    });
  }

  // HH connect flow handlers
  async function startHhConnect() {
    const identifier = hhIdentifier.trim();
    if (!identifier) return;
    void act(async () => {
      const result = await api<{ connect_id: string }>('applications/hh/connect/start', 'POST', { identifier });
      setHhState({ step: 'start', identifier, connect_id: result.connect_id });
    });
  }

  async function verifyHhConnect() {
    const code = hhCode.trim();
    if (!code || hhState.step !== 'start') return;
    void act(async () => {
      try {
        await api('applications/hh/connect/verify', 'POST', { connect_id: hhState.connect_id, code });
        await reload();
      } finally {
        setHhCode('');
        setHhIdentifier('');
        setHhState({ step: 'idle' });
      }
    });
  }

  // If HH is in a flow step and connected — reset
  useEffect(() => {
    if (connected && hhState.step !== 'idle') {
      setHhState({ step: 'idle' });
    }
  }, [connected, hhState.step]);

  return <section className="card editor stack">
    <div className="actions spread">
      <h2 className="platform-name">{telegram ? 'Уведомления в Telegram' : <>
        <svg width="38" height="38" viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="20" r="20" fill="#ff0032"/>
          <path fill="#fff" d="M7 10h3.5v7.4c1-1.6 2.4-2.3 4.2-2.3 3.2 0 4.6 2 4.6 5.2V29h-3.5v-8c0-1.8-.7-2.9-2.3-2.9-1.9 0-3 1.4-3 3.4V29H7zm14 0h3.5v7.4c1-1.6 2.4-2.3 4.2-2.3 3.2 0 4.6 2 4.6 5.2V29h-3.5v-8c0-1.8-.7-2.9-2.3-2.9-1.9 0-3 1.4-3 3.4V29H21z"/>
        </svg>HeadHunter
      </>}</h2>
      <span className="pill">{connected ? 'Подключено' : 'Не подключено'}</span>
    </div>
    <p>{telegram
      ? 'Подключи бота и выбери, о каких событиях получать уведомления.'
      : 'Подключи аккаунт hh.ru, чтобы выбрать резюме для отправки откликов.'}</p>
    {!telegram && connected && (
      <p>
        Резюме в подключённом аккаунте: {connections.hh_resume_ids.length}.
        {(workspace.resumes?.length ?? 0) > 0 && <> Сохранено карточек HH: {workspace.resumes?.length}.</>}
      </p>
    )}
    {!telegram && connected && <button className="secondary" type="button" disabled={busy} onClick={() => void act(async () => {
      setConnectionMessage('');
      await api('applications/resync-hh', 'POST');
      await reload();
      setConnectionMessage('Список резюме HH обновлён.');
    })}>Обновить резюме с HH</button>}
    {!telegram && connected && connectionMessage && <p role="status">{connectionMessage}</p>}
    {!telegram && hhState.step === 'idle' && !connected && <button className="secondary" type="button" disabled={busy} onClick={() => setHhState({ step: 'form' })}>
      Подключить
    </button>}
    {!telegram && hhState.step === 'form' && !connected && <div className="notice stack">
      <label>Почта или телефон
        <input type="text" value={hhIdentifier} onChange={(e) => setHhIdentifier(e.target.value)}
          placeholder="email или +79991234567" maxLength={320} required />
      </label>
      <div className="actions">
        <button type="button" disabled={busy || !hhIdentifier.trim()} onClick={startHhConnect}>
          Отправить код
        </button>
        <button className="secondary" type="button" disabled={busy} onClick={() => { setHhState({ step: 'idle' }); setHhIdentifier(''); }}>
          Отмена
        </button>
      </div>
    </div>}
    {!telegram && hhState.step === 'start' && !connected && <div className="notice stack">
      <p>Если HH прислал код на <strong>{hhIdentifier}</strong>, введи его ниже.</p>
      <label>Код из HH
        <input type="text" value={hhCode} onChange={(e) => setHhCode(e.target.value)}
          placeholder="123456" maxLength={10} required />
      </label>
      <div className="actions">
        <button type="button" disabled={busy || !hhCode.trim()} onClick={verifyHhConnect}>
          Подтвердить
        </button>
        <button className="secondary" type="button" disabled={busy} onClick={() => { setHhState({ step: 'idle' }); setHhIdentifier(''); setHhCode(''); }}>
          Отмена
        </button>
      </div>
    </div>}
    {(telegram || connected) && <button className="secondary" type="button" disabled={busy} onClick={changeConnection}>
      {connected ? 'Отключить' : pending ? 'Начать привязку заново' : 'Подключить'}
    </button>}
    {telegram && !connected && connectionMessage && <p className="notice" role="status">{connectionMessage}</p>}
    {telegram && pending && !connected && <div className="notice stack">
      <p><a href={pending.url} target="_blank" rel="noreferrer">Открыть бота в Telegram</a> и нажать Start.</p>
      <p role="status">Ожидаем подтверждения подключения.</p>
    </div>}
    {children}
  </section>;
}
