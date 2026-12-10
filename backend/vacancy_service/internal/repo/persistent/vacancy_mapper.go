package persistent

import (
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo/persistent/db"
)

func toDomainVacancy(v db.Vacancy) entity.Vacancy {
	return entity.Vacancy{
		ID:          int64(v.ID),
		Title:       v.Title,
		Description: v.Description,
		CompanyID:   int64(v.CompanyId),
		Salary:      floatFromDB(v.Salary),
		SalaryFrom:  floatFromDB(v.SalaryFrom),
		SalaryTo:    floatFromDB(v.SalaryTo),
		Currency:    textFromDB(v.SalaryCurrency),
		SalaryGross: boolFromDB(v.SalaryGross),
		Link:        v.Link,
		City:        v.City,
		CreatedAt:   timeFromPgTimestamp(v.CreatedAt),
		UpdatedAt:   timeFromPgTimestamp(v.UpdatedAt),
	}
}

func vacancyFromJoinRow(v db.Vacancy, c db.Company) entity.Vacancy {
	result := toDomainVacancy(v)
	result.Company = &entity.Company{ID: int64(c.ID), Name: c.Name}
	return result
}

func vacancyFromUpsertRow(row db.UpsertVacancyRow) entity.Vacancy {
	return entity.Vacancy{
		ID:          int64(row.ID),
		Title:       row.Title,
		Description: row.Description,
		CompanyID:   int64(row.CompanyID),
		Salary:      floatFromDB(row.Salary),
		SalaryFrom:  floatFromDB(row.SalaryFrom),
		SalaryTo:    floatFromDB(row.SalaryTo),
		Currency:    textFromDB(row.SalaryCurrency),
		SalaryGross: boolFromDB(row.SalaryGross),
		Link:        row.Link,
		City:        row.City,
		CreatedAt:   timeFromPgTimestamp(row.CreatedAt),
		UpdatedAt:   timeFromPgTimestamp(row.UpdatedAt),
	}
}

func timeFromPgTimestamp(timestamp pgtype.Timestamp) time.Time {
	if timestamp.Valid {
		return timestamp.Time
	}
	return time.Time{}
}

func floatFromDB(v pgtype.Float8) *float64 {
	if !v.Valid {
		return nil
	}
	return &v.Float64
}
func floatToDB(v *float64) pgtype.Float8 {
	if v == nil {
		return pgtype.Float8{}
	}
	return pgtype.Float8{Float64: *v, Valid: true}
}
func textFromDB(v pgtype.Text) *string {
	if !v.Valid {
		return nil
	}
	return &v.String
}
func textToDB(v *string) pgtype.Text {
	if v == nil {
		return pgtype.Text{}
	}
	return pgtype.Text{String: *v, Valid: true}
}
func boolFromDB(v pgtype.Bool) *bool {
	if !v.Valid {
		return nil
	}
	return &v.Bool
}
func boolToDB(v *bool) pgtype.Bool {
	if v == nil {
		return pgtype.Bool{}
	}
	return pgtype.Bool{Bool: *v, Valid: true}
}
