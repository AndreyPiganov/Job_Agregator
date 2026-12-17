import { type FormEvent, useRef, useState } from 'react';
import { readDraft, rolePeriod, skillNames, tenure, thisMonth, writeDraft, type CompanyDraft, type RoleDraft, type ResumePayload } from './experience';
import { readResume, resumeTextLimit } from './resume-import';
import type { HhResume, Resume } from './types';
import { Icon } from './visuals';

export function SkillTags({ names, remove }: { names: string[]; remove?: (name: string) => void }) {
  if (!names.length) return null;
  return <ul className="skill-tags" aria-label="Навыки">
    {names.map((name) => <li key={name}>
      <span>{name}</span>
      {remove && <button className="icon-btn" type="button" aria-label={'Удалить навык ' + name}
        onClick={() => remove(name)}><Icon name="close" size={14}/></button>}
    </li>)}
  </ul>;
}

function emptyRole(): RoleDraft {
  return { position: '', start: '', end: '', current: false, description: '' };
}

function CompanyEditor({ company, index, change, remove }: {
  company: CompanyDraft;
  index: number;
  change: (company: CompanyDraft) => void;
  remove: () => void;
}) {
  const { name, roles } = company;
  const month = thisMonth();
  const box = useRef<HTMLElement>(null);
  function edit(i: number, patch: Partial<RoleDraft>) {
    change({ ...company, roles: roles.map((role, n) => n === i ? { ...role, ...patch } : role) });
  }
  function deleteRole(i: number) {
    const role = roles[i];
    if ((role.position || role.description || role.start || role.end) && !window.confirm('Удалить должность и её описание?')) return;
    change({ ...company, roles: roles.filter((_, n) => n !== i) });
  }
  function addRole() {
    change({ ...company, roles: [...roles, emptyRole()] });
    requestAnimationFrame(() => box.current?.querySelectorAll<HTMLInputElement>('[name=position]')[roles.length]?.focus());
  }
  return <section ref={box} className="company-edit" aria-label={'Компания ' + (index + 1)}>
    <div className="edit-row">
      <span className="tile"><Icon name="briefcase" size={18}/></span>
      <input name="company" aria-label="Компания" placeholder="Название компании" maxLength={250}
        value={name} required onChange={(event) => change({ ...company, name: event.target.value })}/>
      <button type="button" className="icon-btn" aria-label="Удалить компанию" title="Удалить компанию"
        onClick={() => {
          if ((!name && !roles.some((r) => r.position || r.description || r.start || r.end)) ||
            window.confirm('Удалить компанию вместе со всеми должностями?')) remove();
        }}><Icon name="close" size={19}/></button>
    </div>
    {roles.map((role, i) => {
      const period = rolePeriod(role);
      const invalid = role.start > month || (!role.current && role.end > month)
        ? 'Месяц работы не может быть в будущем.'
        : role.start && role.end && !role.current && !period ? 'Окончание работы раньше начала.' : '';
      return <div className="role-edit" key={i}>
        <div className="edit-row">
          <label>Должность
            <input name="position" value={role.position} maxLength={200} required placeholder="Например, QA-инженер"
              onChange={(event) => edit(i, { position: event.target.value })}/>
          </label>
          {roles.length > 1 && <button type="button" className="icon-btn" aria-label="Удалить должность"
            title="Удалить должность" onClick={() => deleteRole(i)}><Icon name="close" size={17}/></button>}
        </div>
        <div className="role-period">
          <label>Начало работы
            <input type="month" name="start" min="1000-01" max={month} required value={role.start}
              placeholder="ГГГГ-ММ" pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])" onChange={(event) => edit(i, { start: event.target.value })}/>
          </label>
          <label>Окончание
            <input type="month" name="end" min={role.start || '1000-01'} max={month}
              disabled={role.current} required={!role.current} value={role.current ? '' : role.end}
              placeholder="ГГГГ-ММ" pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])" onChange={(event) => edit(i, { end: event.target.value })}/>
          </label>
        </div>
        <div className="edit-row spread">
          <label className="checkbox"><input type="checkbox" checked={role.current}
            onChange={(event) => edit(i, { current: event.target.checked })}/>Работаю сейчас</label>
          {invalid ? <small role="alert">{invalid}</small> : period && <small>{tenure([period])}</small>}
        </div>
        <label>Обязанности и достижения
          <textarea name="duties" rows={4} value={role.description} placeholder="Расскажи о задачах и результатах работы"
            onChange={(event) => edit(i, { description: event.target.value })}/>
        </label>
      </div>;
    })}
    <button className="plain" type="button" onClick={addRole}><Icon name="plus" size={16}/>Добавить должность</button>
  </section>;
}

export function ResumeEditor({ resume, importing, fromHh, busy, save, saveError, cancel }: {
  resume?: Resume;
  importing?: boolean;
  fromHh?: HhResume;
  busy: boolean;
  saveError: string;
  save: (title: string, payload: ResumePayload) => void;
  cancel: () => void;
}) {
  const [title, setTitle] = useState(resume?.title ?? fromHh?.title ?? '');
  const [draft, setDraft] = useState(() => readDraft(resume?.about ?? fromHh?.description ?? '', resume?.details ?? fromHh?.details));
  const [skill, setSkill] = useState('');
  const skillInput = useRef<HTMLInputElement>(null);
  const experience = useRef<HTMLElement>(null);
  const [importedTitle, setImportedTitle] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const { companies, skills } = draft;
  const linkedSkills = skillNames((resume?.skills ?? []).map((s) => s.name).join('\n'));
  const linkedNames = new Set(linkedSkills.map((s) => s.toLowerCase()));
  function withSkill(value: string) {
    return skillNames([...skills, value].join('\n')).filter((s) => !linkedNames.has(s.toLowerCase()));
  }
  const names = withSkill(skill);
  const payload = writeDraft({ ...draft, skills: names });
  const oversized = draft.about.length > resumeTextLimit || draft.education.length > resumeTextLimit;
  const tooMany = companies.length > 100 || companies.some(c => c.roles.length > 100) ||
    names.length > 300 || names.some(name => name.length > 250);
  const tooLong = companies.some(c => c.roles.some(r => r.description.length > 20000));
  const periods = companies.flatMap((company) => company.roles.map(rolePeriod)).filter((p) => p !== undefined);
  const valid = !busy && !reading && !oversized && !!title.trim() && !!payload && !tooMany && !tooLong &&
    (!!payload.about || !!companies.length || !!names.length || !!payload.details.education || !!resume?.work_experiences?.length || !!resume?.skills?.length);

  function addSkill(value: string) {
    setDraft({ ...draft, skills: withSkill(value) });
    setSkill('');
    skillInput.current?.focus();
  }

  function addCompany() {
    setDraft({ ...draft, companies: [...companies, { name: '', roles: [emptyRole()] }] });
    requestAnimationFrame(() => experience.current?.querySelectorAll<HTMLInputElement>('[name=company]')[companies.length]?.focus());
  }

  async function importFile(file?: File) {
    if (!file) return;
    const filename = file.name.replace(/\.[^.]+$/, '').slice(0, 200);
    setReading(true);
    setError('');
    try {
      setDraft(readDraft(await readResume(file)));
      setSkill('');
      setTitle((value) => !value || value === importedTitle ? filename : value);
      setImportedTitle(filename);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось прочитать файл.');
    } finally {
      setReading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (valid && payload) save(title.trim(), payload);
  }

  return <form className="editor stack resume-edit" onSubmit={submit}>
    <h2 id="resume-heading" tabIndex={-1}>{fromHh ? 'Копия резюме с HH' : importing ? 'Импорт резюме' : resume ? 'Редактировать резюме' : 'Новое резюме'}</h2>
    {fromHh && <p className="notice">Изменения сохранятся только в приватной копии. Оригинал на HH останется прежним.</p>}
    {importing && <label>Файл резюме (PDF, DOCX или TXT, до 5 МБ)
      <input type="file" accept=".pdf,.docx,.txt" disabled={reading || busy}
        onChange={(event) => void importFile(event.target.files?.[0])} />
    </label>}
    {reading && <p role="status">Извлекаем текст…</p>}
    {error && <p role="alert" className="notice">{error}</p>}
    <fieldset disabled={busy || reading} className="resume-fields">
      <label>Желаемая должность<input value={title} placeholder="Например, Backend-разработчик"
        onChange={(event) => setTitle(event.target.value)} maxLength={200} required /></label>
      <section ref={experience} className="edit-section">
        <div className="edit-row spread">
          <h3 className="experience-title">Опыт работы <span>{tenure(periods)}</span></h3>
          <button className="plain" type="button" onClick={addCompany}><Icon name="plus" size={16}/>Добавить компанию</button>
        </div>
        {!!resume?.work_experiences?.length && <p>Места работы из профиля сохранятся отдельно.</p>}
        {companies.map((company, index) => <CompanyEditor key={index} index={index} company={company}
          change={(next) => setDraft({ ...draft, companies: companies.map((c, i) => index === i ? next : c) })}
          remove={() => setDraft({ ...draft, companies: companies.filter((_, i) => i !== index) })}/>)}
      </section>
      <section className="edit-section">
        <h3>Навыки</h3>
        <div className="skill-edit">
          {!!linkedSkills.length && <><small>Из профиля</small><SkillTags names={linkedSkills}/></>}
          <SkillTags names={skills} remove={(name) => setDraft({ ...draft, skills: skills.filter((s) => s !== name) })}/>
          <div className="edit-row">
            <input ref={skillInput} aria-label="Новый навык" placeholder="Например, SQL или Git" value={skill}
              onChange={(event) => setSkill(event.target.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData('text');
                if (/[\n,;·•]/.test(pasted)) { event.preventDefault(); addSkill(skill + '\n' + pasted); }
              }}
              onKeyDown={(event) => {
                if (!event.nativeEvent.isComposing && ['Enter', ',', ';'].includes(event.key)) {
                  event.preventDefault();
                  addSkill(skill);
                }
              }}/>
            <button type="button" className="secondary" aria-label="Добавить навык" disabled={!skill.trim()}
              onClick={() => addSkill(skill)}><Icon name="plus" size={17}/><span>Добавить</span></button>
          </div>
          <small>Нажми Enter или вставь список через запятую.</small>
        </div>
      </section>
      <label className="free-text">О себе
        <textarea value={draft.about} onChange={(event) => setDraft({ ...draft, about: event.target.value })}
          rows={4} placeholder="Расскажи о себе и своих проектах"/>
      </label>
      {(resume || fromHh || importing) && <label className="free-text">Образование
        <textarea rows={3} value={draft.education} onChange={(event) => setDraft({ ...draft, education: event.target.value })}/>
      </label>}
    </fieldset>
    <footer>
      {saveError && <p role="alert">{saveError}</p>}
      {oversized && <p role="alert">Разделы «О себе» и «Образование» вмещают по 10 000 символов.</p>}
      {tooLong && <p role="alert">Сократи описание каждой должности до 20 000 символов.</p>}
      {tooMany && <p role="alert">Допустимо до 100 компаний, 100 должностей в каждой и 300 навыков по 250 символов.</p>}
      <div className="edit-row">
        <small>{!payload ? 'Проверь компанию, должность и даты' : 'Навыков · ' + names.length}</small>
        <button className="secondary" type="button" disabled={busy || reading} onClick={cancel}>Отмена</button>
        <button disabled={!valid}>Сохранить резюме</button>
      </div>
    </footer>
  </form>;
}
