package persistent

import (
	"strings"
	"time"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo"
)

var sourcePatterns = map[string]string{
	"hh":      "^https?://([a-z0-9-]+[.])*hh[.]ru/",
	"habr":    "^https?://career[.]habr[.]com/",
	"geekjob": "^https?://(www[.])?geekjob[.]ru/",
}

var workPatterns = map[string]string{
	"remote": "удал[её]н|дистанционн|remote|из дома",
	"office": "в офисе|из офиса|офисный формат|на месте работодателя|on[- ]?site",
	"hybrid": "гибрид|hybrid",
}

var experiencePatterns = map[string]string{
	"none":   "без опыта|опыт (работы )?не требуется|стаж[её]р|no experience",
	"1_3":    "(от )?1 *(до|[-–—]) *3 *(год|лет)|от 1 года|от 2 лет",
	"3_6":    "(от )?3 *(до|[-–—]) *6 *лет|от [345] лет",
	"6_plus": "(более|от|свыше) [6-9] лет|6[+] лет",
}

var employmentPatterns = map[string]string{
	"full":    "полная занятость|(^|[^[:alpha:]])полный (рабочий )?день|full[- ]?time",
	"part":    "частичн(ая|ую) занятость|неполный (рабочий )?день|подработк|part[- ]?time",
	"project": "проектн(ая|ую) (работ|занятость)|разовое задание|freelance",
	"intern":  "стажировк|стаж[её]р|internship",
}

const vacancyFilterSQL = `
FROM "Vacancy" vacancy
JOIN "Company" company ON company.id = vacancy."companyId"
WHERE (NOT $1::boolean OR COALESCE(vacancy.salary_to, vacancy.salary) >= $2::double precision
       OR (vacancy.salary_to IS NULL AND vacancy.salary IS NULL AND vacancy.salary_from IS NOT NULL))
  AND (NOT $3::boolean OR COALESCE(vacancy.salary_from, vacancy.salary) <= $4::double precision
       OR (vacancy.salary_from IS NULL AND vacancy.salary IS NULL AND vacancy.salary_to IS NOT NULL))
  AND (NOT $5::boolean OR lower(vacancy.city) = ANY($6::text[]))
  AND (
      $7::text = ''
      OR ($8::boolean AND vacancy.title ILIKE '%' || $7 || '%')
      OR ($9::boolean AND vacancy.description ILIKE '%' || $7 || '%')
      OR ($10::boolean AND company.name ILIKE '%' || $7 || '%')
  )
  AND (NOT $11::boolean OR vacancy."createdAt" >= $12::timestamp)
  AND ($13::text = '' OR vacancy.salary_currency = $13)
  AND (NOT $14::boolean OR vacancy.salary_currency IS NOT DISTINCT FROM NULLIF($13::text, ''))
  AND (NOT $15::boolean OR COALESCE(vacancy.salary, vacancy.salary_from, vacancy.salary_to) IS NOT NULL)
  AND ($16::text = '' OR vacancy.link ~* $16)
  AND ($17::text = '' OR vacancy.work_format = $17 OR (vacancy.work_format IS NULL AND vacancy.title || ' ' || vacancy.description ~* $18))
  AND ($19::text = '' OR vacancy.experience = $19 OR (vacancy.experience IS NULL AND vacancy.title || ' ' || vacancy.description ~* $20))
  AND ($21::text = '' OR vacancy.employment = $21 OR (vacancy.employment IS NULL AND vacancy.title || ' ' || vacancy.description ~* $22))
  AND NOT EXISTS (
      SELECT 1 FROM unnest($23::text[]) AS omitted(term)
      WHERE strpos(lower(vacancy.title || ' ' || company.name || ' ' || vacancy.description), term) > 0
  )
`

// Paginate narrow rows so the window count does not materialize full descriptions.
func vacancyPageSQL(order string) string {
	return `
WITH matches AS (
    SELECT vacancy.id, count(*) OVER () AS total
    ` + vacancyFilterSQL + `
    ORDER BY ` + order + `
    LIMIT $24 OFFSET $25
)
SELECT
    vacancy.id,
    vacancy.title,
    vacancy.description,
    vacancy."companyId",
    vacancy.salary,
    vacancy.salary_from,
    vacancy.salary_to,
    vacancy.salary_currency,
    vacancy.salary_gross,
    vacancy.work_format,
    vacancy.experience,
    vacancy.employment,
    vacancy.link,
    vacancy.city,
    vacancy."createdAt",
    vacancy."updatedAt",
    company.id,
    company.name,
    matches.total
FROM matches
JOIN "Vacancy" vacancy ON vacancy.id = matches.id
JOIN "Company" company ON company.id = vacancy."companyId"
ORDER BY ` + order
}

type vacancyFilterQueryParams struct {
	hasMinSalary        bool
	minSalary           float64
	hasMaxSalary        bool
	maxSalary           float64
	hasCreatedAfter     bool
	createdAfter        time.Time
	cities              []string
	searchByTitle       bool
	searchByDescription bool
	searchByCompanyName bool
}

func buildVacancyListQuery(criteria repo.ListCriteria) (string, []any) {
	params := newVacancyFilterQueryParams(criteria)
	query := vacancyPageSQL(vacancyOrderBy(criteria.Sort))
	var omitted []string
	for _, term := range strings.Split(criteria.Exclude, ",") {
		if term = strings.TrimSpace(term); term != "" {
			omitted = append(omitted, strings.ToLower(term))
		}
	}
	args := []any{
		params.hasMinSalary,
		params.minSalary,
		params.hasMaxSalary,
		params.maxSalary,
		len(params.cities) > 0,
		params.cities,
		criteria.Keyword,
		params.searchByTitle,
		params.searchByDescription,
		params.searchByCompanyName,
		params.hasCreatedAfter,
		params.createdAfter,
		criteria.Currency,
		params.hasMinSalary || params.hasMaxSalary || criteria.Sort == entity.VacancySortSalaryAsc || criteria.Sort == entity.VacancySortSalaryDesc,
		criteria.WithSalary,
		sourcePatterns[criteria.Source],
		criteria.WorkFormat,
		workPatterns[criteria.WorkFormat],
		criteria.Experience,
		experiencePatterns[criteria.Experience],
		criteria.Employment,
		employmentPatterns[criteria.Employment],
		omitted,
		criteria.Limit,
		criteria.Offset,
	}
	return query, args
}

func newVacancyFilterQueryParams(criteria repo.ListCriteria) vacancyFilterQueryParams {
	params := vacancyFilterQueryParams{
		cities:              append([]string(nil), criteria.Cities...),
		searchByTitle:       searchFieldEnabled(criteria.SearchFields, entity.VacancySearchTitle),
		searchByDescription: searchFieldEnabled(criteria.SearchFields, entity.VacancySearchDescription),
		searchByCompanyName: searchFieldEnabled(criteria.SearchFields, entity.VacancySearchCompanyName),
	}
	for index := range params.cities {
		params.cities[index] = strings.ToLower(params.cities[index])
	}
	if criteria.MinSalary != nil {
		params.hasMinSalary = true
		params.minSalary = *criteria.MinSalary
	}
	if criteria.MaxSalary != nil {
		params.hasMaxSalary = true
		params.maxSalary = *criteria.MaxSalary
	}
	if criteria.CreatedAfter != nil {
		params.hasCreatedAfter = true
		params.createdAfter = *criteria.CreatedAfter
	}
	return params
}

func vacancyOrderBy(sort entity.VacancySort) string {
	switch sort {
	case entity.VacancySortDateAsc:
		return `vacancy."createdAt" ASC, vacancy.id ASC`
	case entity.VacancySortSalaryDesc:
		return `COALESCE(vacancy.salary_from, vacancy.salary_to, vacancy.salary) DESC NULLS LAST, vacancy."createdAt" DESC, vacancy.id DESC`
	case entity.VacancySortSalaryAsc:
		return `COALESCE(vacancy.salary_from, vacancy.salary_to, vacancy.salary) ASC NULLS LAST, vacancy."createdAt" DESC, vacancy.id DESC`
	default:
		return `vacancy."createdAt" DESC, vacancy.id DESC`
	}
}

func searchFieldEnabled(fields []entity.VacancySearchField, wanted entity.VacancySearchField) bool {
	for _, field := range fields {
		if field == wanted {
			return true
		}
	}
	return false
}
