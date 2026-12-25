package vacancy

import (
	"context"
	"time"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo"
	"vacancy_service/internal/usecase"
)

type UseCase struct {
	repository repo.VacancyRepository
	now        func() time.Time
}

var _ usecase.Vacancy = (*UseCase)(nil)

func New(repository repo.VacancyRepository) *UseCase {
	return &UseCase{repository: repository, now: time.Now}
}

func (s *UseCase) GetByID(ctx context.Context, id int64) (entity.Vacancy, error) {
	return s.repository.GetByID(ctx, id)
}

func (s *UseCase) List(ctx context.Context, input entity.ListVacanciesInput) (entity.ListVacanciesResult, error) {
	page, itemsPerPage := normalizePagination(input.Page, input.ItemsPerPage)
	criteria := repo.ListCriteria{
		CatalogFilters: input.CatalogFilters,
		Keyword:        input.Keyword,
		Cities:         append([]string(nil), input.Cities...),
		SearchFields:   append([]entity.VacancySearchField(nil), input.SearchFields...),
		MinSalary:      input.MinSalary,
		MaxSalary:      input.MaxSalary,
		Currency:       input.Currency,
		Sort:           input.Sort,
		Offset:         (page - 1) * itemsPerPage,
		Limit:          itemsPerPage,
	}
	if criteria.Keyword != "" && len(criteria.SearchFields) == 0 {
		criteria.SearchFields = []entity.VacancySearchField{
			entity.VacancySearchTitle,
			entity.VacancySearchDescription,
			entity.VacancySearchCompanyName,
		}
	}
	if criteria.Sort == "" {
		criteria.Sort = entity.VacancySortDateDesc
	}
	if duration, ok := input.Period.Duration(); ok {
		createdAfter := s.now().UTC().Add(-duration)
		criteria.CreatedAfter = &createdAfter
	}

	vacancies, total, err := s.repository.List(ctx, criteria)
	if err != nil {
		return entity.ListVacanciesResult{}, err
	}
	return entity.ListVacanciesResult{
		Vacancies:    vacancies,
		Total:        total,
		Page:         page,
		ItemsPerPage: itemsPerPage,
	}, nil
}

func (s *UseCase) Create(ctx context.Context, input entity.CreateVacancyInput) (entity.Vacancy, error) {
	return s.repository.Upsert(ctx, vacancyFromInput(input))
}

func (s *UseCase) CreateBatch(ctx context.Context, inputs []entity.CreateVacancyInput) ([]entity.Vacancy, error) {
	vacancies := make([]entity.Vacancy, 0, len(inputs))
	for _, input := range inputs {
		vacancies = append(vacancies, vacancyFromInput(input))
	}
	return s.repository.UpsertBatch(ctx, vacancies)
}

func vacancyFromInput(input entity.CreateVacancyInput) entity.Vacancy {
	return entity.Vacancy{
		Title:       input.Title,
		Description: input.Description,
		Salary:      input.Salary,
		SalaryFrom:  input.SalaryFrom,
		SalaryTo:    input.SalaryTo,
		Currency:    input.Currency,
		SalaryGross: input.SalaryGross,
		WorkFormat:  input.WorkFormat,
		Experience:  input.Experience,
		Employment:  input.Employment,
		Link:        input.Link,
		City:        input.City,
		Company:     &entity.Company{Name: input.CompanyName},
	}
}

func normalizePagination(page, itemsPerPage int) (int, int) {
	if page < 1 {
		page = 1
	}
	if itemsPerPage < 1 {
		itemsPerPage = 10
	}
	if itemsPerPage > 100 {
		itemsPerPage = 100
	}
	return page, itemsPerPage
}
