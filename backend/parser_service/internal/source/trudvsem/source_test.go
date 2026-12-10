package trudvsem

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/source/httpjson"
)

func TestFetchMapsOpenDataAndPaginates(t *testing.T) {
	var offsets []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		offsets = append(offsets, r.URL.Query().Get("offset"))
		if r.URL.Path != "/vacancies/region/77" || r.URL.Query().Get("text") != "Go & SQL" {
			t.Error("incorrect query")
		}
		if r.URL.Query().Get("offset") == "0" {
			_, _ = io.WriteString(w, `{"status":"200","results":{"vacancies":[{"vacancy":{"id":"a","job-name":"Go","duty":"<p>Build</p>","salary_min":"100","salary_max":200,"currency":"«руб.»","vac_url":"https://trudvsem.ru/vacancy/card/company/a?tracking=1","company":{"name":"Company"},"addresses":{"address":[{"location":"Москва, улица 1"}]}}}]}}`)
		} else {
			_, _ = io.WriteString(w, `{"status":"200","results":{"vacancies":[]}}`)
		}
	}))
	defer server.Close()
	source := New(httpjson.New(time.Second, 0, "test", ""), server.URL, "Go & SQL", "77", 3, 1, slog.New(slog.NewTextHandler(io.Discard, nil)))
	var results []entity.Vacancy
	if err := source.Fetch(context.Background(), func(batch []entity.Vacancy) error { results = append(results, batch...); return nil }); err != nil {
		t.Fatal(err)
	}
	if len(offsets) != 2 || offsets[1] != "1" || len(results) != 1 || results[0].City != "" || *results[0].Currency != "RUB" || *results[0].SalaryFrom != 100 || results[0].SalaryGross != nil || results[0].Link != "https://trudvsem.ru/vacancy/card/company/a" {
		t.Fatalf("unexpected mapping: %+v, offsets=%v", results, offsets)
	}
}

func TestApplicationFailureIsNotSuccessfulEmptyImport(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"status":"500","meta":{"error":"failure"}}`)
	}))
	defer server.Close()
	source := New(httpjson.New(time.Second, 0, "test", ""), server.URL, "", "", 1, 20, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err := source.Fetch(context.Background(), func([]entity.Vacancy) error { t.Fatal("unexpected emit"); return nil }); err == nil {
		t.Fatal("ignored API failure")
	}
}
