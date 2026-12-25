package persistent

import (
	"regexp"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo/persistent/db"
)

type patternRule struct {
	value string
	re    *regexp.Regexp
}

var (
	inferredWorkRules = []patternRule{
		{value: "hybrid", re: regexp.MustCompile("(?i)" + workPatterns["hybrid"])},
		{value: "remote", re: regexp.MustCompile("(?i)" + workPatterns["remote"])},
		{value: "office", re: regexp.MustCompile("(?i)" + workPatterns["office"])},
	}
	inferredExperienceRules = []patternRule{
		{value: "6_plus", re: regexp.MustCompile("(?i)" + experiencePatterns["6_plus"])},
		{value: "3_6", re: regexp.MustCompile("(?i)" + experiencePatterns["3_6"])},
		{value: "1_3", re: regexp.MustCompile("(?i)" + experiencePatterns["1_3"])},
		{value: "none", re: regexp.MustCompile("(?i)" + experiencePatterns["none"])},
	}
	inferredEmploymentRules = []patternRule{
		{value: "intern", re: regexp.MustCompile("(?i)" + employmentPatterns["intern"])},
		{value: "part", re: regexp.MustCompile("(?i)" + employmentPatterns["part"])},
		{value: "project", re: regexp.MustCompile("(?i)" + employmentPatterns["project"])},
		{value: "full", re: regexp.MustCompile("(?i)" + employmentPatterns["full"])},
	}
)

func resolveAttribute(stored pgtype.Text, text string, rules []patternRule) *string {
	if stored.Valid && stored.String != "" {
		v := stored.String
		return &v
	}
	for _, rule := range rules {
		if rule.re.MatchString(text) {
			v := rule.value
			return &v
		}
	}
	return nil
}

func toDomainVacancy(v db.Vacancy) entity.Vacancy {
	combined := v.Title + " " + v.Description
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
		WorkFormat:  resolveAttribute(v.WorkFormat, combined, inferredWorkRules),
		Experience:  resolveAttribute(v.Experience, combined, inferredExperienceRules),
		Employment:  resolveAttribute(v.Employment, combined, inferredEmploymentRules),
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
	combined := row.Title + " " + row.Description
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
		WorkFormat:  resolveAttribute(row.WorkFormat, combined, inferredWorkRules),
		Experience:  resolveAttribute(row.Experience, combined, inferredExperienceRules),
		Employment:  resolveAttribute(row.Employment, combined, inferredEmploymentRules),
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
