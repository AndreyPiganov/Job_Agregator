package hh

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/source/httpjson"
)

func TestFetchPaginationDetailMappingAndEmitFailure(t *testing.T) {
	searches := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/vacancies":
			searches++
			if r.URL.Query().Get("text") != "Go & SQL" || r.URL.Query().Get("area") != "1" {
				t.Error("incorrect query")
			}
			if r.URL.Query().Get("page") == "0" {
				_, _ = io.WriteString(w, `{"pages":2,"items":[{"id":"1"},{"id":"2"}]}`)
			} else {
				_, _ = io.WriteString(w, `{"pages":2,"items":[{"id":"3"}]}`)
			}
		case "/vacancies/1":
			_, _ = io.WriteString(w, `{"id":"1","name":"Go","description":"<p>Build services</p>","area":{"name":"Москва"},"employer":{"name":"Company"},"salary":{"from":100,"to":200,"currency":"RUR","gross":false}}`)
		case "/vacancies/2":
			w.WriteHeader(404)
		case "/vacancies/3":
			_, _ = io.WriteString(w, `{"id":"3","name":"Go","description":"No salary","employer":{"name":"Company"},"salary":null}`)
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer server.Close()
	source := New(httpjson.New(time.Second, 0, "test", ""), server.URL, "Go & SQL", "1", 3, 2, slog.New(slog.NewTextHandler(io.Discard, nil)))
	var results []entity.Vacancy
	if err := source.Fetch(context.Background(), func(batch []entity.Vacancy) error { results = append(results, batch...); return nil }); err != nil {
		t.Fatal(err)
	}
	if searches != 2 || len(results) != 2 || *results[0].Currency != "RUB" || *results[0].SalaryFrom != 100 || *results[0].SalaryGross || results[1].SalaryFrom != nil || results[1].Currency != nil || results[1].City != "" {
		t.Fatalf("unexpected import: %+v", results)
	}
	searches = 0
	wantErr := errors.New("writer failed")
	if err := source.Fetch(context.Background(), func([]entity.Vacancy) error { return wantErr }); !errors.Is(err, wantErr) || searches != 1 {
		t.Fatalf("emit error ignored: %v, calls=%d", err, searches)
	}
}

func TestMapRejectsNonMonthlySalary(t *testing.T) {
	v := vacancy{SalaryRange: &salary{Mode: &struct{ ID string }{ID: "HOUR"}}}
	if _, err := mapVacancy(v); err == nil {
		t.Fatal("hourly salary treated as monthly")
	}
}
