export type DescriptionBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] };

export type DescriptionSection = {
  heading?: string;
  blocks: DescriptionBlock[];
};

export type VacancyBadgeTone = 'remote' | 'hybrid' | 'office' | 'level' | 'employment' | 'city';

export type VacancyBadge = {
  key: string;
  label: string;
  tone: VacancyBadgeTone;
};

export const workFormatLabels: Record<string, string> = {
  remote: 'Удалённо',
  hybrid: 'Гибрид',
  office: 'В офисе',
};

export const experienceLabels: Record<string, string> = {
  none: 'Без опыта',
  '1_3': '1–3 года',
  '3_6': '3–6 лет',
  '6_plus': 'От 6 лет',
};

export const employmentLabels: Record<string, string> = {
  full: 'Полная занятость',
  part: 'Частичная',
  project: 'Проект',
  intern: 'Стажировка',
};

export function vacancyBadges(row: {
  work_format?: string;
  experience?: string;
  employment?: string;
  city?: string;
}): VacancyBadge[] {
  const badges: VacancyBadge[] = [];
  const wf = row.work_format && workFormatLabels[row.work_format];
  if (wf && (row.work_format === 'remote' || row.work_format === 'hybrid' || row.work_format === 'office')) {
    badges.push({ key: 'wf-' + row.work_format, label: wf, tone: row.work_format });
  }
  const exp = row.experience && experienceLabels[row.experience];
  if (exp) {
    badges.push({ key: 'exp-' + row.experience, label: exp, tone: 'level' });
  }
  const emp = row.employment && employmentLabels[row.employment];
  if (emp) {
    badges.push({ key: 'emp-' + row.employment, label: emp, tone: 'employment' });
  }
  const city = row.city?.trim();
  if (city) {
    badges.push({ key: 'city', label: city, tone: 'city' });
  }
  return badges;
}

const headingRules: { canonical: string; re: RegExp }[] = [
  {
    canonical: 'Обязанности',
    re: /^(?:основные\s+)?(?:обязанности|задачи|ваши\s+задачи|ключевые\s+задачи|чем\s+предстоит\s+заниматься|что\s+предстоит\s+делать|что\s+нужно\s+делать|функционал|зона\s+ответственности|responsibilities|what\s+you(?:'ll|\s+will)\s+do)$/i,
  },
  {
    canonical: 'Требования',
    re: /^(?:основные\s+)?(?:требования(?:\s+к\s+кандидату)?|наши\s+ожидания|ожидания(?:\s+от\s+кандидата)?|что\s+мы\s+жд[её]м(?:\s+от\s+вас)?|мы\s+жд[её]м(?:\s+от\s+вас)?|кого\s+мы\s+ищем|необходимые\s+навыки|навыки\s+и\s+требования|requirements|what\s+we\s+expect|must\s+have)$/i,
  },
  {
    canonical: 'Будет плюсом',
    re: /^(?:будет\s+плюсом|плюсом\s+будет|желательно|дополнительные\s+требования|nice\s+to\s+have)$/i,
  },
  {
    canonical: 'Условия',
    re: /^(?:условия(?:\s+работы)?|условия\s+и\s+бонусы|мы\s+предлагаем|что\s+мы\s+предлагаем|что\s+предлагаем|бенефиты|conditions|what\s+we\s+offer|benefits)$/i,
  },
];

// Inline heading detector for legacy single-line descriptions already stored in DB.
const inlineHeadingPattern = new RegExp(
  '(?:^|(?<=[.!?;\\n])\\s+|\\s+)(?=(?:' +
    [
      'Основные обязанности',
      'Обязанности',
      'Чем предстоит заниматься',
      'Что предстоит делать',
      'Что нужно делать',
      'Ваши задачи',
      'Ключевые задачи',
      'Задачи',
      'Требования к кандидату',
      'Основные требования',
      'Требования',
      'Наши ожидания',
      'Что мы жд[её]м(?: от вас)?',
      'Мы жд[её]м(?: от вас)?',
      'Кого мы ищем',
      'Необходимые навыки',
      'Будет плюсом',
      'Плюсом будет',
      'Условия работы',
      'Условия и бонусы',
      'Условия',
      'Что мы предлагаем',
      'Мы предлагаем',
      'Responsibilities',
      'Requirements',
      'What we offer',
      'Benefits',
    ].join('|') +
    ')(?:\\s*:|\\s+(?=[А-ЯЁA-Z•—-])))',
  'g',
);

const bulletLineRe = /^(?:[-–—•*·▪◦●])\s+(.+)$/;

function matchHeading(raw: string): string | undefined {
  const cleaned = raw.trim().replace(/[:;—–-]+$/, '').trim();
  if (!cleaned || cleaned.length > 64) return undefined;
  for (const rule of headingRules) {
    if (rule.re.test(cleaned)) return rule.canonical;
  }
  return undefined;
}

function splitLegacyText(text: string): string {
  // Restore line breaks that older imports collapsed into spaces.
  let prepared = text.replace(/\s*[•▪◦●]\s+/g, '\n- ');
  prepared = prepared.replace(/\s+[-–—]\s+(?=[А-ЯЁA-Z])/g, '\n- ');
  prepared = prepared.replace(/(?:^|\s)(\d{1,2}[.)])\s+(?=\S)/g, '\n$1 ');
  prepared = prepared.replace(/;\s+(?=\S)/g, ';\n');
  prepared = prepared.replace(/([.!?])\s+(?=[А-ЯЁA-Z])/g, '$1\n');
  prepared = prepared.replace(/([а-яё0-9)])\s+(?=[А-ЯЁ][а-яё])/g, '$1\n');
  prepared = prepared.replace(/([А-ЯЁ]{2,})\s+(?=[А-ЯЁ][а-яё])/g, '$1\n');
  prepared = prepared.replace(inlineHeadingPattern, '\n\n');
  return prepared;
}

export function parseVacancyDescription(raw: string | undefined): DescriptionSection[] {
  const trimmed = (raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (!trimmed) return [];

  const source = trimmed.includes('\n') ? trimmed : splitLegacyText(trimmed);
  const rawLines = source.split('\n');

  const sections: DescriptionSection[] = [];
  let current: DescriptionSection = { blocks: [] };

  const pushCurrent = () => {
    if (current.heading || current.blocks.length > 0) {
      sections.push(current);
    }
  };

  const addParagraph = (text: string) => {
    current.blocks.push({ kind: 'paragraph', text });
  };

  const addBullet = (item: string) => {
    const last = current.blocks[current.blocks.length - 1];
    if (last && last.kind === 'list') {
      last.items.push(item);
    } else {
      current.blocks.push({ kind: 'list', items: [item] });
    }
  };

  for (const rawLine of rawLines) {
    const line = rawLine.replace(/[ \t\u00a0]+/g, ' ').trim();
    if (!line) continue;

    const bullet = bulletLineRe.exec(line);
    if (bullet) {
      addBullet(bullet[1].trim());
      continue;
    }

    const standaloneHeading = matchHeading(line);
    if (standaloneHeading) {
      pushCurrent();
      current = { heading: standaloneHeading, blocks: [] };
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx > 0 && colonIdx < 65) {
      const maybeHeading = matchHeading(line.slice(0, colonIdx));
      const rest = line.slice(colonIdx + 1).trim();
      if (maybeHeading) {
        pushCurrent();
        current = { heading: maybeHeading, blocks: [] };
        if (rest) {
          const inlineBullet = bulletLineRe.exec(rest);
          if (inlineBullet) addBullet(inlineBullet[1].trim());
          else addParagraph(rest);
        }
        continue;
      }
    }

    const spaceHeadMatch = /^(Обязанности|Требования|Условия|Будет плюсом|Задачи|Мы предлагаем|Что мы предлагаем|Чем предстоит заниматься|Что предстоит делать|Требования к кандидату|Условия работы)\s+(.+)$/.exec(line);
    if (spaceHeadMatch) {
      const maybeHeading = matchHeading(spaceHeadMatch[1]);
      if (maybeHeading) {
        pushCurrent();
        current = { heading: maybeHeading, blocks: [] };
        const rest = spaceHeadMatch[2].trim();
        const inlineBullet = bulletLineRe.exec(rest);
        if (inlineBullet) addBullet(inlineBullet[1].trim());
        else addParagraph(rest);
        continue;
      }
    }

    addParagraph(line);
  }

  pushCurrent();
  return sections;
}
