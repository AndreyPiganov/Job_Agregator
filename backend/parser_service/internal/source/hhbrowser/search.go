package hhbrowser

import (
	"encoding/json"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"parser_service/internal/source/hhhtml"
)

func searchPath(s Segment) string {
	q := url.Values{"page": {strconv.Itoa(s.Page)}, "items_on_page": {"100"}, "order_by": {"publication_time"}}
	if s.Query != "" {
		q.Set("text", s.Query)
	}
	if s.Area != "" {
		q.Set("area", s.Area)
	}
	for _, id := range s.Roles {
		q.Add("professional_role", id)
	}
	if s.Fresh {
		q.Set("search_period", "1")
	}
	return "/search/vacancy?" + q.Encode()
}

var numericID = regexp.MustCompile("^[0-9]{1,14}$")

type timestamp struct {
	Seconds json.Number `json:"@timestamp"`
}

func (t timestamp) unix() int64 {
	n, _ := t.Seconds.Int64()
	if n > 1000000000000 {
		n /= 1000
	}
	return n
}

type listingCard struct {
	VacancyID                       json.Number
	Name                            string
	Company                         struct{ Name string }
	Area                            struct{ Name, Path string }
	ProfessionalRoleIDs             []struct{ ProfessionalRoleID json.RawMessage }
	PublicationTime, LastChangeTime timestamp
	Compensation                    struct {
		Mode, CurrencyCode string
		From, To           *float64
		Gross              *bool
	}
}
type searchState struct {
	VacancySearchResult struct {
		Vacancies    []listingCard
		TotalResults *int
		Paging       struct{ Next *struct{ Disabled bool } }
	}
	VacancySearchDictionaries struct{ MaxSearchResult int }
	ProfessionalRoleTree      struct {
		Items []struct {
			Text  string
			Items []struct{ ID json.Number }
		}
	}
	SearchClusters struct {
		Area struct{ Groups map[string]json.RawMessage }
	}
}

func parseSearch(raw string) (Result, error) {
	var state searchState
	if json.Unmarshal([]byte(raw), &state) != nil {
		return Result{}, hhhtml.ErrMarkup
	}
	page := state.VacancySearchResult
	if page.Vacancies == nil || page.TotalResults == nil || len(page.Vacancies) > 100 {
		return Result{}, hhhtml.ErrMarkup
	}
	r := Result{Cards: []Card{}, Total: *page.TotalResults, Limit: state.VacancySearchDictionaries.MaxSearchResult,
		Next: page.Paging.Next != nil && !page.Paging.Next.Disabled}
	if r.Limit <= 0 {
		r.Limit = 2000
	}
	if r.Next && len(page.Vacancies) == 0 {
		return Result{}, hhhtml.ErrMarkup
	}
	areas := map[string]bool{}
	for id := range state.SearchClusters.Area.Groups {
		if numericID.MatchString(id) {
			areas[id] = true
		}
	}
	for _, g := range state.ProfessionalRoleTree.Items {
		group := Group{Name: g.Text}
		for _, role := range g.Items {
			if id := role.ID.String(); numericID.MatchString(id) {
				group.IDs = append(group.IDs, id)
			}
		}
		if len(group.IDs) > 0 {
			r.Groups = append(r.Groups, group)
		}
	}
	for _, v := range page.Vacancies {
		c := Card{ID: v.VacancyID.String(), Title: v.Name, Company: v.Company.Name, City: v.Area.Name,
			Changed: v.LastChangeTime.unix(), Published: v.PublicationTime.unix()}
		if !numericID.MatchString(c.ID) {
			return Result{}, hhhtml.ErrMarkup
		}
		if c.Changed == 0 {
			c.Changed = c.Published
		}
		if ids := strings.Split(strings.Trim(v.Area.Path, "."), "."); numericID.MatchString(ids[0]) {
			areas[ids[0]] = true
		}
		for _, role := range v.ProfessionalRoleIDs {
			var ids []json.Number
			if json.Unmarshal(role.ProfessionalRoleID, &ids) != nil {
				var id json.Number
				if json.Unmarshal(role.ProfessionalRoleID, &id) == nil {
					ids = []json.Number{id}
				}
			}
			for _, id := range ids {
				if numericID.MatchString(id.String()) {
					c.Roles = append(c.Roles, id.String())
				}
			}
		}
		if pay := v.Compensation; pay.Mode == "MONTH" {
			c.From, c.To, c.Currency, c.Gross = pay.From, pay.To, pay.CurrencyCode, pay.Gross
		}
		r.Cards = append(r.Cards, c)
	}
	for id := range areas {
		r.Areas = append(r.Areas, id)
	}
	sort.Strings(r.Areas)
	return r, nil
}
