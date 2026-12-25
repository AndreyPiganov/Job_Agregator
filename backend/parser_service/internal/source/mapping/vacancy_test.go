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
	if v.Description != "Build & test\n\nServices" || v.SalaryFrom != nil || v.SalaryTo != nil || v.Currency != nil || v.City != "" {
		t.Fatalf("unexpected mapping: %+v", v)
	}
}

func TestDescriptionPreservesStructureAndNormalizesHeadings(t *testing.T) {
	raw := "<p>Ищем Go-разработчика в продуктовую команду.</p>" +
		"<p><strong>Чем предстоит заниматься:</strong></p>" +
		"<ul><li>Разработка микросервисов на Go</li><li>• Код-ревью и оптимизация SQL</li></ul>" +
		"<h3>Требования к кандидату:</h3>" +
		"<ul><li>Опыт с PostgreSQL от 3 лет</li></ul>" +
		"<div><b>Мы предлагаем:</b><br>Удалённая работа и ДМС</div>"

	got := Description(raw)
	want := strings.Join([]string{
		"Ищем Go-разработчика в продуктовую команду.",
		"",
		"Обязанности",
		"- Разработка микросервисов на Go",
		"- Код-ревью и оптимизация SQL",
		"",
		"Требования",
		"- Опыт с PostgreSQL от 3 лет",
		"",
		"Условия",
		"Удалённая работа и ДМС",
	}, "\n")

	if got != want {
		t.Fatalf("description mismatch\ngot:\n%s\n---\nwant:\n%s", got, want)
	}
}

func TestNormalizeMetadataAttributes(t *testing.T) {
	wf, exp, emp := "REMOTE", "between3And6", "FULL_TIME"
	v, err := Normalize(entity.Vacancy{
		Title:       "Senior Go",
		Description: "Обязанности: писать сервисы",
		CompanyName: "Acme",
		Link:        "https://hh.ru/vacancy/42",
		WorkFormat:  &wf,
		Experience:  &exp,
		Employment:  &emp,
	})
	if err != nil {
		t.Fatal(err)
	}
	if v.WorkFormat == nil || *v.WorkFormat != "remote" {
		t.Fatalf("expected remote, got %v", v.WorkFormat)
	}
	if v.Experience == nil || *v.Experience != "3_6" {
		t.Fatalf("expected 3_6, got %v", v.Experience)
	}
	if v.Employment == nil || *v.Employment != "full" {
		t.Fatalf("expected full, got %v", v.Employment)
	}
	if v.Description != "Обязанности\nписать сервисы" {
		t.Fatalf("unexpected inline heading normalization: %q", v.Description)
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
