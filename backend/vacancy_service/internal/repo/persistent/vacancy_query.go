package persistent

import (
	"strings"
	"time"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo"
)

const vacancyListQueryPrefix = `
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
    vacancy.link,
    vacancy.city,
    vacancy."createdAt",
    vacancy."updatedAt",
    company.id,
    company.name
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
  AND ($15::text = '' OR vacancy.salary_currency = $15)
  AND (NOT $16::boolean OR vacancy.salary_currency IS NOT DISTINCT FROM NULLIF($15::text, ''))
ORDER BY `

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
	query := vacancyListQueryPrefix + vacancyOrderBy(criteria.Sort) + `
LIMIT $13 OFFSET $14`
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
		criteria.Limit,
		criteria.Offset,
		criteria.Currency,
		params.hasMinSalary || params.hasMaxSalary || criteria.Sort == entity.VacancySortSalaryAsc || criteria.Sort == entity.VacancySortSalaryDesc,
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
