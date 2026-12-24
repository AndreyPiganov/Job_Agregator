'use client';

import { Identity } from './spectrum';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from './api';
import { Icon } from './visuals';

type Reply = { title: string; text: string };
type Profile = {
  first_name: string; last_name: string; middle_name?: string; gender?: number;
  birth_date?: string; city?: string; photo_url?: string; about?: string; relocation_readiness?: number;
  languages?: { code: string; proficiency: number }[];
  citizenships?: { country_code: string }[];
  contacts?: { email?: string; phone_number?: string; telegram_username?: string; github_username?: string };
  job_preferences?: { desired_salary_rub?: number; replies?: Reply[] };
};

const suggestions = [
  { title: 'Знакомство', text: 'Здравствуйте! Меня зовут {имя}. Спасибо за интерес к моему резюме. Расскажите, пожалуйста, о задачах и команде.' },
  { title: 'Зарплатные ожидания', text: 'Ориентируюсь на {зарплата} в месяц. Готов обсудить условия подробнее.' },
  { title: 'Собеседование', text: 'Спасибо за приглашение! Подскажите, какие даты и время доступны для встречи?' },
];

function profileInput(profile: Profile) {
  const { first_name, last_name, middle_name, gender, birth_date, city, photo_url, about, relocation_readiness,
    contacts, job_preferences } = profile;
  return {
    first_name, last_name, middle_name, gender, birth_date, city, photo_url, about, relocation_readiness,
    contacts, job_preferences,
    languages: (profile.languages ?? []).map(({ code, proficiency }) => ({ code, proficiency })),
    citizenship_codes: (profile.citizenships ?? []).map(({ country_code }) => country_code),
  };
}

function ProfileForm({ profile, save, cancel, busy }: {
  profile: Profile; save: (data: Profile) => void; cancel: () => void; busy: boolean;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim() || undefined;
    save({
      ...profile, first_name: value('first_name') ?? '', last_name: value('last_name') ?? '',
      middle_name: value('middle_name'), birth_date: value('birth_date'), city: value('city'),
      gender: Number(value('gender')) || undefined,
      contacts: { ...profile.contacts, email: value('email'), phone_number: value('phone')?.replace(/[\s()-]/g, ''),
        telegram_username: value('telegram')?.replace(/^@/, '') },
      job_preferences: { replies: profile.job_preferences?.replies ?? [], desired_salary_rub: Number(value('salary')) || undefined },
    });
  }
  return <form className="stack" onSubmit={submit}>
    <div className="personal-grid">
      <label>Фамилия<input name="last_name" autoComplete="family-name" required pattern=".*\S.*" maxLength={100} defaultValue={profile.last_name}/></label>
      <label>Имя<input name="first_name" autoComplete="given-name" required pattern=".*\S.*" maxLength={100} defaultValue={profile.first_name}/></label>
      <label>Отчество<input name="middle_name" autoComplete="additional-name" maxLength={100} defaultValue={profile.middle_name}/></label>
      <label>Дата рождения<input name="birth_date" type="date" max={new Date().toLocaleDateString('sv-SE')} defaultValue={profile.birth_date}/></label>
      <label>Пол<select name="gender" defaultValue={profile.gender ?? ''}>
        <option value="">Не указан</option><option value="1">Мужской</option><option value="2">Женский</option>
      </select></label>
      <label>Город<input name="city" autoComplete="address-level2" maxLength={120} defaultValue={profile.city}/></label>
      <label>Желаемая зарплата, ₽ в месяц<input name="salary" type="number" min={1} max={999999999} placeholder="150000" defaultValue={profile.job_preferences?.desired_salary_rub}/></label>
      <label>Телефон<input name="phone" type="tel" placeholder="+7 900 000 00 00" pattern="\+[1-9][0-9 \(\)\-]{7,23}" title="Номер с кодом страны, начиная с +" defaultValue={profile.contacts?.phone_number}/></label>
      <label>Почта<input name="email" type="email" maxLength={320} defaultValue={profile.contacts?.email}/></label>
      <label>Telegram<input name="telegram" placeholder="@username" pattern="@?[A-Za-z][A-Za-z0-9_]{4,31}" title="От 5 до 32 латинских букв, цифр или знаков подчёркивания" defaultValue={profile.contacts?.telegram_username}/></label>
    </div>
    <small>Эти контакты видны в профиле. Данные для входа останутся прежними.</small>
    <div className="actions"><button disabled={busy}>Сохранить</button>
      <button type="button" className="secondary" disabled={busy} onClick={cancel}>Отмена</button></div>
  </form>;
}

function Replies({ profile, save, busy, readonly }: {
  profile: Profile; save: (data: Profile) => void; busy: boolean; readonly: boolean;
}) {
  const replies = profile.job_preferences?.replies ?? [];
  const [edit, setEdit] = useState<{ index: number; reply: Reply }>();
  const [copied, setCopied] = useState('');
  function persist(next: Reply[]) {
    save({ ...profile, job_preferences: { ...profile.job_preferences, replies: next } });
  }
  const salary = profile.job_preferences?.desired_salary_rub;
  const render = (text: string) => text.replaceAll('{имя}', profile.first_name)
    .replaceAll('{зарплата}', salary ? salary.toLocaleString('ru-RU') + ' ₽' : '{зарплата}');
  return <div className="stack">
    {!replies.length && <p>{readonly ? 'Добавь шаблоны в разделе «Резюме».' : 'Сохрани ответы на частые вопросы. В «Переписке» их можно скопировать без ИИ.'}</p>}
    {replies.map((reply, index) => {
      const text = render(reply.text);
      const missing = text.includes('{зарплата}');
      return <div key={index} className="reply-item stack">
        <strong>{reply.title}</strong><p className="preserve">{text}</p>
        {missing && <small>Укажи зарплату в личных данных для подстановки суммы.</small>}
        <div className="actions">
          <button type="button" className="secondary" disabled={missing} onClick={async () => {
            try { await navigator.clipboard.writeText(text); setCopied('Ответ скопирован'); }
            catch { setCopied('Выдели текст ответа и скопируй вручную.'); }
          }}>{readonly && <Icon name="copy" size={16}/>}Копировать</button>
          {!readonly && <>
            <button type="button" className="plain" disabled={busy || !!edit} onClick={() => setEdit({ index, reply })}>Изменить</button>
            <button type="button" className="plain" disabled={busy || !!edit} onClick={() => {
              if (window.confirm('Удалить шаблон «' + reply.title + '»?')) persist(replies.filter((_, i) => i !== index));
            }}>Удалить</button>
          </>}
        </div>
      </div>;
    })}
    {copied && <span role="status">{copied}</span>}
    {readonly ? null : edit ?
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        const next = replies.slice();
        next[edit.index] = { title: edit.reply.title.trim(), text: edit.reply.text.trim() };
        persist(next);
      }}>
        <label>Название<input required maxLength={100} value={edit.reply.title} onChange={(e) => setEdit({ ...edit, reply: { ...edit.reply, title:e.target.value } })}/></label>
        <label>Текст ответа<textarea required rows={4} maxLength={3000} value={edit.reply.text} onChange={(e) => setEdit({ ...edit, reply: { ...edit.reply, text:e.target.value } })}/></label>
        <small>Вместо {'{имя}'} и {'{зарплата}'} подставим данные профиля.</small>
        <div className="actions"><button disabled={busy || !edit.reply.title.trim() || !edit.reply.text.trim()}>Сохранить ответ</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => setEdit(undefined)}>Отмена</button></div>
      </form> : replies.length < 20 && <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => setEdit({ index: replies.length, reply:{ title:'', text:'' } })}><Icon name="plus" size={16}/>Добавить ответ</button>
        {suggestions.filter(s => !replies.some(r => r.title === s.title)).map(reply =>
          <button key={reply.title} className="plain" disabled={busy} onClick={() => setEdit({ index:replies.length, reply })}>{reply.title}</button>)}
      </div>}
  </div>;
}

function displayName(profile: Profile) {
  return [profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(' ');
}

export function useProfileName(active: boolean) {
  const [name, setName] = useState('');
  useEffect(() => {
    setName('');
    if (!active) return;
    let pending = true;
    const sync = (event: Event) => {
      pending = false;
      setName((event as CustomEvent<string>).detail);
    };
    window.addEventListener('ja-profile', sync);
    void api<Profile>('profile').then(data => {
      if (pending) setName(displayName(data));
    }).catch(() => { /* The profile link is still available without a display name. */ });
    return () => { pending = false; window.removeEventListener('ja-profile', sync); };
  }, [active]);
  return name;
}

export function PersonalData({ ai, messages = false }: { ai: boolean; messages?: boolean }) {
  const [profile, setProfile] = useState<Profile>();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [revision, setRevision] = useState(0);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void api<Profile>('profile').then(data => { if (active) setProfile(data); })
      .catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [version]);
  async function save(next: Profile) {
    setBusy(true); setError(''); setStatus('');
    try {
      const input = profileInput(next);
      if (new TextEncoder().encode(JSON.stringify(input)).length > 85_000) {
        throw new Error('Профиль превышает 85 КБ. Сократи текст шаблонов или раздел «О себе».');
      }
      const updated = await api<Profile>('profile', 'PUT', input);
      setProfile(updated);
      window.dispatchEvent(new CustomEvent('ja-profile', { detail: displayName(updated) }));
      setEditing(false); setStatus('Изменения сохранены');
      setRevision(current => current + 1);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  if (!profile) return <section className="card editor stack">{error ?
    <><p role="alert">{error}</p><button className="secondary" onClick={() => { setError(''); setVersion(v => v + 1); }}>Повторить</button></>
    : <span role="status">Загружаем профиль…</span>}</section>;
  const salary = profile.job_preferences?.desired_salary_rub;
  const missing = [[profile.birth_date,'дату рождения'], [profile.gender,'пол'], [profile.city,'город']].filter(([v]) => !v).map(([,label]) => label);
  const entries = [
    ['Город', profile.city], ['Желаемая зарплата', salary && salary.toLocaleString('ru-RU') + ' ₽ в месяц'],
    ['Телефон', profile.contacts?.phone_number], ['Почта', profile.contacts?.email],
    ['Telegram', profile.contacts?.telegram_username && '@' + profile.contacts.telegram_username],
    ['Дата рождения', profile.birth_date && new Date(profile.birth_date).toLocaleDateString('ru-RU', { timeZone:'UTC', day:'numeric', month:'long', year:'numeric' })],
  ];
  return <section className="card editor stack personal-card">
    {messages && <div className="actions spread">
      <h2>Готовые ответы <span className="list-meta">{profile.job_preferences?.replies?.length ?? 0}</span></h2>
      <a href="#resumes">Настроить <Icon name="edit" size={15}/></a>
    </div>}
    {!messages && <>
      <div className="actions spread">
        <Identity name={displayName(profile)} subtitle="Личные данные для всех резюме"/>
        {!editing && <button className="secondary" disabled={busy} onClick={() => { setEditing(true); setStatus(''); }}>Изменить</button>}
      </div>
      {editing ? <ProfileForm profile={profile} save={save} busy={busy} cancel={() => { setEditing(false); setError(''); }}/> : <>
        {!!missing.length && <div className="profile-hint">Добавь {missing.join(', ')} <button className="plain" disabled={busy} onClick={() => setEditing(true)}>Заполнить</button></div>}
        <dl className="personal-grid">{entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || 'Не указано'}</dd></div>)}</dl>
      </>}
    </>}
    {messages && <Replies profile={profile} busy={busy} save={save} readonly/>}
    {!messages && !ai && !editing && <details className="reply-panel">
      <summary>Готовые ответы работодателям <span className="pill">{profile.job_preferences?.replies?.length ?? 0}</span></summary>
      <Replies key={revision} profile={profile} busy={busy} save={save} readonly={messages}/>
    </details>}
    {error && <p role="alert" className="notice">{error}</p>}
    {status && <span className="positive" role="status">{status}</span>}
  </section>;
}
