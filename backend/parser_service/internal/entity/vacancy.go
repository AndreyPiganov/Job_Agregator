package entity

// Vacancy preserves missing salary and location without inventing values.
type Vacancy struct {
	Title       string
	Description string
	Salary      *float64 // Legacy exact amount, not populated by source adapters.
	SalaryFrom  *float64
	SalaryTo    *float64
	Currency    *string
	SalaryGross *bool
	WorkFormat  *string
	Experience  *string
	Employment  *string
	Link        string
	City        string
	CompanyName string
}
