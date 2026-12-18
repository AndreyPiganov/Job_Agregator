export type Settings = {
  tracks: string[];
  minimum_salary_rub: number;
  remote_only: boolean;
  minimum_match: number;
  daily_limit: number;
  mode: string;
  resume_id: string;
  hh_resume_id: string;
};

export type Vacancy = {
  id: string;
  url: string;
  title: string;
  description: string;
  state: string;
  reason: string;
  cover_letter: string;
  score?: number;
  gaps: string[];
  salary_max_rub: number;
  work_format: string;
  updated_at: string;
};

export type HhResume = {
  id: string;
  title: string;
  description: string;
  views: number;
  invitations: number;
  url: string;
  source: string;
};

export type Workspace = {
  settings: Settings;
  vacancies: Vacancy[];
  connections: {
    hh_connected: boolean;
    telegram_connected: boolean;
    live_enabled: boolean;
    hh_resume_ids: string[];
    habr_connected: boolean;
  };
  telegram_preferences?: { disabled_events: string[] };
  resumes?: HhResume[];
};

export type WorkspacePanelProps = {
  workspace: Workspace; busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>; reload: () => Promise<void>;
};

export type Resume = {
  id: string;
  title: string;
  about?: string;
  city?: string;
  salary_amount?: number;
  salary_currency?: string;
  updated_at?: string | { seconds: string | number };
  work_experiences?: {
    id: string; company_name: string; position: string; description?: string;
    city?: string; started_at: string; ended_at?: string;
  }[];
  educations?: { id: string; institution_name: string; faculty?: string; specialization?: { name: string } }[];
  skills?: { id: number; name: string }[];
  certificates?: { id: string; title: string; issuer?: string }[];
};

export const stages: Record<string, string> = {
  new: 'Новая', analyzing: 'Анализ', draft: 'Черновик', review: 'На проверку', queued: 'Автоочередь',
  approved: 'В очереди', sending: 'Отправляется', applied: 'Отклик отправлен', unknown: 'Проверь на HH', failed: 'Ошибка',
};

export const formats: Record<string, string> = {
  unknown: 'Не указан', remote: 'Удалённо', hybrid: 'Гибрид', office: 'Офис',
};
