package entity

import (
	"time"
)

// Vacancy is a domain entity independent from transport serialization.
type Vacancy struct {
	ID          int64
	Title       string
	Description string
	CompanyID   int64
	Salary      *float64 // Legacy exact amount; absent is not zero.
	SalaryFrom  *float64
	SalaryTo    *float64
	Currency    *string
	SalaryGross *bool
	WorkFormat  *string
	Experience  *string
	Employment  *string
	Link        string
	City        string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	Company     *Company
}
