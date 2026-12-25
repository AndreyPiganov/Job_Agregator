'use client';

import { parseVacancyDescription, vacancyBadges } from './description';

export function VacancyBadges({
  row,
}: {
  row: { work_format?: string; experience?: string; employment?: string; city?: string };
}) {
  const badges = vacancyBadges(row);
  if (!badges.length) return null;
  return (
    <div className="vacancy-badges" aria-label="Параметры вакансии">
      {badges.map((badge) => (
        <span key={badge.key} className="vacancy-badge" data-tone={badge.tone}>
          {badge.label}
        </span>
      ))}
    </div>
  );
}

export function VacancyDescription({ description }: { description?: string }) {
  const sections = parseVacancyDescription(description);
  if (!sections.length) {
    return <p className="preserve">Описание пока недоступно.</p>;
  }
  return (
    <div className="vacancy-description">
      {sections.map((section, idx) => (
        <div className="vacancy-description-part" key={(section.heading ?? 'intro') + '-' + idx}>
          {section.heading && <p><strong>{section.heading}</strong></p>}
          {section.blocks.map((block, bIdx) =>
            block.kind === 'list' ? (
              <ul key={bIdx}>
                {block.items.map((item, iIdx) => (
                  <li key={iIdx}>{item}</li>
                ))}
              </ul>
            ) : (
              <p key={bIdx}>{block.text}</p>
            ),
          )}
        </div>
      ))}
    </div>
  );
}