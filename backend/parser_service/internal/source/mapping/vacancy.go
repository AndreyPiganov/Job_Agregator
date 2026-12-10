package mapping

import (
	"fmt"
	"math"
	"net/url"
	"strings"
	"unicode/utf8"

	"parser_service/internal/entity"

	"golang.org/x/net/html"
)

// Text strips markup, including active content, but keeps all visible words.
func Text(value string) string {
	doc, err := html.Parse(strings.NewReader(value))
	if err != nil {
		return ""
	}
	var text strings.Builder
	var visit func(*html.Node)
	visit = func(n *html.Node) {
		if n.Type == html.ElementNode && (n.Data == "script" || n.Data == "style") {
			return
		}
		if n.Type == html.TextNode {
			text.WriteString(n.Data)
			text.WriteByte(' ')
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			visit(child)
		}
	}
	visit(doc)
	return strings.Join(strings.Fields(text.String()), " ")
}

func Currency(value string) string {
	value = strings.ToUpper(strings.Trim(strings.TrimSpace(value), "«»\""))
	switch value {
	case "RUR", "РУБЛЬ", "РОССИЙСКИЙ РУБЛЬ", "РУБ", "РУБ.", "₽":
		return "RUB"
	case "ДОЛЛАР США":
		return "USD"
	case "ЕВРО":
		return "EUR"
	}
	return value
}

// Normalize is an external-data boundary: incompatible rows are rejected rather
// than silently truncated or allowed to poison an otherwise valid import batch.
func Normalize(v entity.Vacancy) (entity.Vacancy, error) {
	v.Title, v.Description, v.CompanyName, v.City = Text(v.Title), Text(v.Description), Text(v.CompanyName), Text(v.City)
	for _, f := range []struct {
		name, value string
		max         int
		required    bool
	}{
		{"title", v.Title, 200, true}, {"description", v.Description, 10000, true},
		{"company", v.CompanyName, 200, true}, {"city", v.City, 100, false},
	} {
		if (f.required && f.value == "") || utf8.RuneCountInString(f.value) > f.max {
			return entity.Vacancy{}, fmt.Errorf("incompatible %s", f.name)
		}
	}
	link, err := url.Parse(v.Link)
	if err != nil || link.Hostname() == "" || link.User != nil || (link.Scheme != "https" && link.Scheme != "http") || len(v.Link) > 2048 {
		return entity.Vacancy{}, fmt.Errorf("invalid vacancy link")
	}
	link.Fragment = ""
	v.Link = link.String()
	if v.SalaryFrom == nil && v.SalaryTo == nil {
		v.Currency, v.SalaryGross = nil, nil
		return v, nil
	}
	if v.Currency == nil {
		return entity.Vacancy{}, fmt.Errorf("salary currency is missing")
	}
	currency := Currency(*v.Currency)
	if len(currency) != 3 || strings.IndexFunc(currency, func(r rune) bool { return r < 'A' || r > 'Z' }) >= 0 {
		return entity.Vacancy{}, fmt.Errorf("unsupported salary currency")
	}
	v.Currency = &currency
	for _, amount := range []*float64{v.SalaryFrom, v.SalaryTo} {
		if amount != nil && (*amount < 0 || math.IsNaN(*amount) || math.IsInf(*amount, 0)) {
			return entity.Vacancy{}, fmt.Errorf("invalid salary amount")
		}
	}
	if v.SalaryFrom != nil && v.SalaryTo != nil && *v.SalaryFrom > *v.SalaryTo {
		return entity.Vacancy{}, fmt.Errorf("inverted salary range")
	}
	return v, nil
}
