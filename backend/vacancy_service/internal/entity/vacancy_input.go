package entity

type CreateVacancyInput struct {
	Title       string
	Description string
	Salary      *float64
	SalaryFrom  *float64
	SalaryTo    *float64
	Currency    *string
	SalaryGross *bool
	CompanyName string
	City        string
	Link        string
}

type ListVacanciesInput struct {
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
	Vacancies    []Vacancy
	Page         int
	ItemsPerPage int
}
