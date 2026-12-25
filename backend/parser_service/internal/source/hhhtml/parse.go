package hhhtml

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"golang.org/x/net/html"
	"parser_service/internal/entity"
	"parser_service/internal/source/mapping"
)

var vacancyPath = regexp.MustCompile(`^/vacancy/([0-9]+)$`)

func vacancyID(link string) string {
	u, err := url.Parse(link)
	if err != nil || u.User != nil || u.Port() != "" {
		return ""
	}
	if u.Host != "" && u.Hostname() != "hh.ru" && !strings.HasSuffix(u.Hostname(), ".hh.ru") {
		return ""
	}
	if u.Scheme != "" && u.Scheme != "https" {
		return ""
	}
	match := vacancyPath.FindStringSubmatch(u.Path)
	if len(match) != 2 {
		return ""
	}
	return match[1]
}

func parseSearch(doc *html.Node) ([]string, bool, error) {
	ids := []string{}
	seen := map[string]bool{}
	next, empty := false, false
	walk(doc, func(n *html.Node) {
		qa := attr(n, "data-qa")
		if n.Type == html.ElementNode && n.Data == "a" && (qa == "serp-item__title" || qa == "vacancy-serp__vacancy-title") {
			if id := vacancyID(attr(n, "href")); id != "" && !seen[id] {
				ids = append(ids, id)
				seen[id] = true
			}
		}
		if qa == "pager-next" && attr(n, "href") != "" && attr(n, "aria-disabled") != "true" {
			next = true
		}
		if qa == "vacancy-serp__vacancy-not-found" {
			empty = true
		}
	})
	if len(ids) == 0 && !empty {
		return nil, false, errors.New("HH search markup not recognized; no vacancy links found")
	}
	return ids, next, nil
}

// Prefer public JobPosting JSON-LD: its salary unit and location have explicit
// meaning. We never interpret an unlabelled amount as a monthly salary.
func isArchivedVacancy(doc *html.Node) bool {
	return first(doc, func(n *html.Node) bool {
		switch attr(n, "data-qa") {
		case "vacancy-archive-message", "vacancy-title-archived-text", "vacancy-archive-description":
			return true
		}
		return false
	}) != nil
}

func parseVacancy(doc *html.Node, id string) (entity.Vacancy, error) {
	// Old archive check (kept commented for rollback):
	// if first(doc, func(n *html.Node) bool { return attr(n, "data-qa") == "vacancy-archive-message" }) != nil {
	// 	return entity.Vacancy{}, errArchived
	// }
	if isArchivedVacancy(doc) {
		return entity.Vacancy{}, errArchived
	}
	var posting map[string]json.RawMessage
	var invalid bool
	walk(doc, func(n *html.Node) {
		if posting != nil || n.Type != html.ElementNode || n.Data != "script" || attr(n, "type") != "application/ld+json" {
			return
		}
		var raw json.RawMessage = []byte(nodeText(n))
		if !json.Valid(raw) {
			invalid = true
			return
		}
		posting = findPosting(raw)
	})
	if posting == nil {
		if invalid {
			return entity.Vacancy{}, errors.New("invalid HH structured data")
		}
		return entity.Vacancy{}, errors.New("HH JobPosting structured data missing; cannot safely map salary and location")
	}
	var data struct {
		Title              string          `json:"title"`
		Description        string          `json:"description"`
		URL                string          `json:"url"`
		JobLocationType    string          `json:"jobLocationType"`
		EmploymentType     json.RawMessage `json:"employmentType"`
		HiringOrganization struct {
			Name string `json:"name"`
		} `json:"hiringOrganization"`
		JobLocation json.RawMessage `json:"jobLocation"`
		BaseSalary  *struct {
			Currency string `json:"currency"`
			Value    struct {
				Value *float64 `json:"value"`
				Min   *float64 `json:"minValue"`
				Max   *float64 `json:"maxValue"`
				Unit  string   `json:"unitText"`
			} `json:"value"`
		} `json:"baseSalary"`
	}
	raw, _ := json.Marshal(posting)
	if err := json.Unmarshal(raw, &data); err != nil {
		return entity.Vacancy{}, errors.New("incompatible HH JobPosting fields")
	}
	if data.URL != "" && vacancyID(data.URL) != id {
		return entity.Vacancy{}, errors.New("HH vacancy identity mismatch")
	}
	v := entity.Vacancy{Title: data.Title, Description: data.Description, CompanyName: data.HiringOrganization.Name, Link: "https://hh.ru/vacancy/" + id}
	if data.JobLocationType != "" {
		v.WorkFormat = mapping.NormalizeWorkFormat(data.JobLocationType)
	}
	if len(data.EmploymentType) > 0 {
		var single string
		if json.Unmarshal(data.EmploymentType, &single) == nil {
			v.Employment = mapping.NormalizeEmployment(single)
		} else {
			var many []string
			if json.Unmarshal(data.EmploymentType, &many) == nil {
				for _, item := range many {
					if norm := mapping.NormalizeEmployment(item); norm != nil {
						v.Employment = norm
						break
					}
				}
			}
		}
	}
	if n := first(doc, func(n *html.Node) bool { return attr(n, "data-qa") == "vacancy-experience" }); n != nil {
		v.Experience = mapping.NormalizeExperience(nodeText(n))
	}
	if n := first(doc, func(n *html.Node) bool { return attr(n, "data-qa") == "vacancy-view-employment-mode" }); n != nil {
		modeText := nodeText(n)
		if v.Employment == nil {
			v.Employment = mapping.NormalizeEmployment(modeText)
		}
		if v.WorkFormat == nil {
			v.WorkFormat = mapping.NormalizeWorkFormat(modeText)
		}
	}
	// Multiple workplaces do not fit a single-city model: leave city unknown.
	var locations []json.RawMessage
	if len(data.JobLocation) > 0 && data.JobLocation[0] == '[' {
		_ = json.Unmarshal(data.JobLocation, &locations)
	} else {
		locations = []json.RawMessage{data.JobLocation}
	}
	if len(locations) == 1 {
		var location struct {
			Address struct {
				City string `json:"addressLocality"`
			} `json:"address"`
		}
		if json.Unmarshal(locations[0], &location) == nil {
			v.City = location.Address.City
		}
	}
	if salary := data.BaseSalary; salary != nil {
		if salary.Value.Min != nil || salary.Value.Max != nil || salary.Value.Value != nil {
			if strings.ToUpper(salary.Value.Unit) != "MONTH" {
				return entity.Vacancy{}, fmt.Errorf("%w: salary is not explicitly monthly", errIncompatible)
			}
			if salary.Value.Value != nil && (salary.Value.Min != nil || salary.Value.Max != nil) {
				return entity.Vacancy{}, errors.New("ambiguous HH HTML salary")
			}
			v.SalaryFrom, v.SalaryTo = salary.Value.Min, salary.Value.Max
			if salary.Value.Value != nil {
				v.SalaryFrom, v.SalaryTo = salary.Value.Value, salary.Value.Value
			}
			v.Currency = &salary.Currency
			// JobPosting has no tax flag; only explicit visible text supplies it.
			if n := first(doc, func(n *html.Node) bool { return attr(n, "data-qa") == "vacancy-salary" }); n != nil {
				text := strings.ToLower(nodeText(n))
				gross, net := strings.Contains(text, "до вычета налогов"), strings.Contains(text, "на руки")
				if gross != net {
					v.SalaryGross = &gross
				}
			}
		}
	}
	return v, nil
}

func findPosting(raw json.RawMessage) map[string]json.RawMessage {
	var list []json.RawMessage
	if json.Unmarshal(raw, &list) == nil {
		for _, entry := range list {
			if p := findPosting(entry); p != nil {
				return p
			}
		}
		return nil
	}
	var object map[string]json.RawMessage
	if json.Unmarshal(raw, &object) != nil {
		return nil
	}
	var kind string
	_ = json.Unmarshal(object["@type"], &kind)
	if kind == "JobPosting" {
		return object
	}
	var kinds []string
	_ = json.Unmarshal(object["@type"], &kinds)
	for _, kind := range kinds {
		if kind == "JobPosting" {
			return object
		}
	}
	if graph, ok := object["@graph"]; ok {
		return findPosting(graph)
	}
	return nil
}

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Key == key {
			return a.Val
		}
	}
	return ""
}
func walk(n *html.Node, visit func(*html.Node)) {
	visit(n)
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		walk(child, visit)
	}
}
func first(n *html.Node, match func(*html.Node) bool) *html.Node {
	if match(n) {
		return n
	}
	for child := n.FirstChild; child != nil; child = child.NextSibling {
		if found := first(child, match); found != nil {
			return found
		}
	}
	return nil
}
func nodeText(n *html.Node) string {
	var b strings.Builder
	walk(n, func(n *html.Node) {
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
	})
	return b.String()
}
