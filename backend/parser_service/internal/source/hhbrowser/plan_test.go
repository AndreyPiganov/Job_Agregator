package hhbrowser

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"parser_service/internal/entity"
	"testing"
)

func TestPrioritiesAndSplitting(t *testing.T) {
	p := Plan{}
	err := p.Init([]Group{
		{Name: "Другое", IDs: []string{"9", "1"}},
		{Name: "Продажи, обслуживание клиентов", IDs: []string{"3"}},
		{Name: "Маркетинг, реклама, PR", IDs: []string{"4"}},
		{Name: "Информационные технологии", IDs: []string{"1", "2"}},
	})
	if err != nil || len(p.Segments) != 5 || p.Segments[0].Area != "" || p.Tiers["1"] != 0 || p.Tiers["3"] != 1 || p.Tiers["4"] != 1 || p.Tiers["9"] != 2 {
		t.Fatalf("%v %+v", err, p)
	}
	page := Result{Total: 3000, Limit: 2000, Areas: []string{"40", "16"}, Next: true, Cards: []Card{{ID: "5"}}}
	p.Advance(page)
	if len(p.Segments[0].Roles) != 1 || p.Segments[0].Roles[0] != "1" {
		t.Fatal(p.Segments)
	}
	p.Advance(page)
	if p.Segments[0].Page != 1 || p.Segments[1].Area != "40" || p.Segments[2].Area != "16" {
		t.Fatal(p.Segments)
	}
	p.Advance(Result{})
	p.Advance(page)
	if p.Overflow != 1 || p.Segments[0].Area != "40" || p.Segments[0].Page != 1 {
		t.Fatal(p.Segments)
	}
}

func TestFreshStopsAtWatermark(t *testing.T) {
	p := Plan{Since: 100, Segments: []Segment{{Fresh: true, Roles: []string{"1", "2"}}}}
	p.Advance(Result{Next: true, Total: 9999, Limit: 2000, Cards: []Card{{Published: 110}}})
	if len(p.Segments) != 1 || p.Segments[0].Page != 1 {
		t.Fatal(p.Segments)
	}
	p.Advance(Result{Next: true, Total: 9999, Limit: 2000, Cards: []Card{{Published: 99}}})
	if len(p.Segments) != 0 {
		t.Fatal(p.Segments)
	}
}

func TestBrowserBatch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		if body["public_search"] != true || body["storage_state"] != nil {
			t.Error("expected public search")
		}
		if _, ok := body["roles"]; ok {
			t.Error("empty roles must be omitted")
		}
		if body["ids"] == nil {
			w.Write([]byte(`{"cards":[],"limit":2000}`))
			return
		}
		w.Write([]byte(`{"details":[{"id":"11","description":"text"},{"id":"12","description":""}]}`))
	}))
	defer srv.Close()
	src := New(srv.URL, "test")
	if err := src.Page(Segment{}).Fetch(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	amount := 100.0
	batch := src.Batch([]Card{{ID: "11", Company: "A", Title: "Test", From: &amount, Currency: "RUR"}, {ID: "12", Company: "B", Title: "Dev"}})
	called := false
	err := batch.Fetch(context.Background(), func(rows []entity.Vacancy) error {
		called = true
		if len(rows) != 1 || *rows[0].Currency != "RUB" || rows[0].Description != "text" || rows[0].Link != "https://hh.ru/vacancy/11" {
			t.Fatal(rows)
		}
		return nil
	})
	if !called || err != nil {
		t.Fatal(err)
	}
}
