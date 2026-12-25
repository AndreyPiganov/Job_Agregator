package entity

type CreateVacancyInput struct {
	Title       string
	Description string
	Salary      *float64
	SalaryFrom  *float64
	SalaryTo    *float64
	Currency    *string
	SalaryGross *bool
	WorkFormat  *string
	Experience  *string
	Employment  *string
	CompanyName string
	City        string
	Link        string
}

type CatalogFilters struct {
	Source     string
	WorkFormat string
	Experience string
	Employment string
	Exclude    string
	WithSalary bool
}

type ListVacanciesInput struct {
	CatalogFilters
	Page         int
	ItemsPerPage int
	Keyword      string
	Cities       []string
	SearchFields []VacancySearchField
	MinSalary    *float64
	MaxSalary    *float64
	Currency     string
	Sort         VacancySort
	Period       VacancyPeriod
}

type ListVacanciesResult struct {
	Total        int32
	Vacancies    []Vacancy
	Page         int
	ItemsPerPage int
}
