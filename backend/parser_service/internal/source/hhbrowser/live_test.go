package hhbrowser

import (
	"context"
	"os"
	"testing"
	"time"

	"parser_service/internal/source/hhhtml"
)

// Opt-in smoke test after access review. No database or browser calls.
func TestLivePublicHTML(t *testing.T) {
	if os.Getenv("HH_HYBRID_LIVE_TEST") != "1" {
		t.Skip("requires explicit access review")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 70*time.Second)
	defer cancel()
	client := hhhtml.NewPublicClient(hhhtml.Options{UserAgent: os.Getenv("PARSER_HTTP_USER_AGENT"), Timeout: 15 * time.Second, Delay: 5 * time.Second}, nil)
	doc, err := client.Get(ctx, searchPath(Segment{Query: "Golang", Fresh: true}))
	if err != nil {
		t.Fatal("search", err)
	}
	page, err := parseSearch(hhhtml.InitialState(doc))
	if err != nil || len(page.Cards) == 0 {
		t.Fatal("missing cards", err)
	}
	t.Logf("cards=%d roles=%d next=%t", len(page.Cards), len(page.Groups), page.Next)
	var plan Plan
	if err := plan.Init(page.Groups); err != nil {
		t.Fatal(err)
	}
	c := page.Cards[0]
	if c.Company == "" || c.Title == "" || c.Published <= 0 {
		t.Fatal("missing card metadata")
	}
	doc, err = client.Get(ctx, "/vacancy/"+c.ID)
	if err != nil {
		t.Fatal("vacancy", err)
	}
	desc, err := hhhtml.Description(doc, c.ID)
	if err != nil || desc == "" {
		t.Fatal("description", err)
	}
	t.Logf("description=%d runes", len([]rune(desc)))
}
