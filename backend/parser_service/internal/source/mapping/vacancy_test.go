package mapping

import (
	"strings"
	"testing"

	"parser_service/internal/entity"
)

func TestNormalizePreservesMissingSalaryAndRemovesActiveHTML(t *testing.T) {
	v, err := Normalize(entity.Vacancy{Title: " Go ", Description: "<p>Build &amp; test</p><script>secret()</script><style>hidden</style><p>Services</p>", CompanyName: "Company", Link: "https://hh.ru/vacancy/1"})
	if err != nil {
		t.Fatal(err)
	}
	if v.Description != "Build & test Services" || v.SalaryFrom != nil || v.SalaryTo != nil || v.Currency != nil || v.City != "" {
		t.Fatalf("unexpected mapping: %+v", v)
	}
}

func TestNormalizeSalary(t *testing.T) {
	zero, maximum, currency, gross := 0.0, 500.0, "«руб.»", false
	v := entity.Vacancy{Title: "Go", Description: "Build", CompanyName: "Company", Link: "https://hh.ru/vacancy/1", SalaryFrom: &zero, SalaryTo: &maximum, Currency: &currency, SalaryGross: &gross}
	got, err := Normalize(v)
	if err != nil || got.Currency == nil || *got.Currency != "RUB" || got.SalaryFrom == nil || *got.SalaryFrom != 0 || got.SalaryGross == nil || *got.SalaryGross {
		t.Fatalf("got %+v, %v", got, err)
	}
	v.SalaryFrom, v.SalaryTo = &maximum, &zero
	if _, err := Normalize(v); err == nil {
		t.Fatal("accepted inverted range")
	}
	v.SalaryFrom, v.SalaryTo, v.Currency = &zero, nil, nil
	if _, err := Normalize(v); err == nil {
		t.Fatal("invented missing currency")
	}
	v.SalaryFrom = nil
	v.Description = strings.Repeat("я", 10001)
	if _, err := Normalize(v); err == nil {
		t.Fatal("silently truncated description")
	}
}
