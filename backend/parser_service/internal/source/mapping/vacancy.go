package mapping

import (
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strings"
	"unicode/utf8"

	"parser_service/internal/entity"

	"golang.org/x/net/html"
)

// Text strips markup, including active content, and collapses all whitespace into a single line.
func Text(value string) string {
	doc, err := html.Parse(strings.NewReader(value))
	if err != nil {
		return ""
	}
	var text strings.Builder
	var visit func(*html.Node)
	visit = func(n *html.Node) {
		if n.Type == html.ElementNode && (n.Data == "script" || n.Data == "style" || n.Data == "noscript") {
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

var (
	bulletPrefixRe = regexp.MustCompile("^[-–—•*·▪◦●]+\\s*")
	inlineSpaceRe  = regexp.MustCompile("[ \\t\\f\\v\\x{00a0}]+")
	headingMatchers = []struct {
		canonical string
		re        *regexp.Regexp
	}{
		{
			canonical: "Обязанности",
			re:        regexp.MustCompile("(?i)^(основные\\s+)?(обязанности|задачи|ваши\\s+задачи|ключевые\\s+задачи|чем\\s+предстоит\\s+заниматься|что\\s+предстоит\\s+делать|что\\s+нужно\\s+делать|функционал|зона\\s+ответственности|responsibilities|what\\s+you('ll|\\s+will)\\s+do)$"),
		},
		{
			canonical: "Требования",
			re:        regexp.MustCompile("(?i)^(основные\\s+)?(требования(\\s+к\\s+кандидату)?|наши\\s+ожидания|ожидания(\\s+от\\s+кандидата)?|что\\s+мы\\s+жд[её]м(\\s+от\\s+вас)?|мы\\s+жд[её]м(\\s+от\\s+вас)?|кого\\s+мы\\s+ищем|необходимые\\s+навыки|навыки\\s+и\\s+требования|requirements|what\\s+we\\s+expect|must\\s+have)$"),
		},
		{
			canonical: "Условия",
			re:        regexp.MustCompile("(?i)^(условия(\\s+работы)?|условия\\s+и\\s+бонусы|мы\\s+предлагаем|что\\s+мы\\s+предлагаем|что\\s+предлагаем|бенефиты|conditions|what\\s+we\\s+offer|benefits)$"),
		},
	}
)

func canonicalHeading(raw string) (string, bool) {
	cleaned := strings.TrimSpace(raw)
	cleaned = strings.TrimRight(cleaned, ":;—–-")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" || utf8.RuneCountInString(cleaned) > 64 {
		return "", false
	}
	for _, m := range headingMatchers {
		if m.re.MatchString(cleaned) {
			return m.canonical, true
		}
	}
	return "", false
}

func isBlockTag(tag string) bool {
	switch tag {
	case "p", "div", "section", "article", "blockquote", "pre", "hr",
		"ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "table", "tr":
		return true
	}
	return false
}

// Description strips active/visual HTML while preserving paragraphs, bullet lists,
// and normalized section headings («Обязанности», «Требования», «Условия»).
func Description(value string) string {
	value = strings.ReplaceAll(value, "\r\n", "\n")
	value = strings.ReplaceAll(value, "\r", "\n")
	if !strings.Contains(value, "<") {
		return formatDescriptionLines(strings.Split(value, "\n"))
	}

	doc, err := html.Parse(strings.NewReader(value))
	if err != nil {
		return formatDescriptionLines(strings.Split(value, "\n"))
	}

	var buf strings.Builder
	writeNewline := func(count int) {
		s := buf.String()
		existing := 0
		for i := len(s) - 1; i >= 0 && s[i] == '\n'; i-- {
			existing++
		}
		for existing < count {
			buf.WriteByte('\n')
			existing++
		}
	}

	var visit func(*html.Node)
	visit = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch n.Data {
			case "script", "style", "noscript":
				return
			case "br":
				writeNewline(1)
				return
			case "li":
				writeNewline(1)
				var item strings.Builder
				var collect func(*html.Node)
				collect = func(c *html.Node) {
					if c.Type == html.ElementNode {
						if c.Data == "script" || c.Data == "style" || c.Data == "noscript" {
							return
						}
						if c.Data == "br" {
							item.WriteByte(' ')
							return
						}
					}
					if c.Type == html.TextNode {
						item.WriteString(c.Data)
					}
					for ch := c.FirstChild; ch != nil; ch = ch.NextSibling {
						collect(ch)
					}
				}
				for ch := n.FirstChild; ch != nil; ch = ch.NextSibling {
					collect(ch)
				}
				cleaned := strings.TrimSpace(inlineSpaceRe.ReplaceAllString(strings.ReplaceAll(item.String(), "\n", " "), " "))
				cleaned = strings.TrimSpace(bulletPrefixRe.ReplaceAllString(cleaned, ""))
				if cleaned != "" {
					buf.WriteString("- ")
					buf.WriteString(cleaned)
					writeNewline(1)
				}
				return
			}
			if isBlockTag(n.Data) && buf.Len() > 0 {
				writeNewline(2)
			}
		}

		if n.Type == html.TextNode {
			buf.WriteString(n.Data)
		}

		for child := n.FirstChild; child != nil; child = child.NextSibling {
			visit(child)
		}

		if n.Type == html.ElementNode && isBlockTag(n.Data) && buf.Len() > 0 {
			writeNewline(2)
		}
	}
	visit(doc)

	return formatDescriptionLines(strings.Split(buf.String(), "\n"))
}

func formatDescriptionLines(rawLines []string) string {
	var out []string
	blankPending := false
	lastWasHeading := false

	appendBlank := func() {
		if len(out) > 0 && out[len(out)-1] != "" {
			out = append(out, "")
		}
	}

	for _, raw := range rawLines {
		line := strings.TrimSpace(inlineSpaceRe.ReplaceAllString(raw, " "))
		if line == "" {
			if len(out) > 0 {
				blankPending = true
			}
			continue
		}

		isBullet := strings.HasPrefix(line, "- ") || strings.HasPrefix(line, "• ") || strings.HasPrefix(line, "* ")
		if isBullet {
			body := strings.TrimSpace(bulletPrefixRe.ReplaceAllString(line, ""))
			if body == "" {
				continue
			}
			if blankPending && !lastWasHeading && len(out) > 0 && !strings.HasPrefix(out[len(out)-1], "- ") {
				appendBlank()
			}
			blankPending = false
			lastWasHeading = false
			out = append(out, "- "+body)
			continue
		}

		if canonical, ok := canonicalHeading(line); ok {
			appendBlank()
			blankPending = false
			lastWasHeading = true
			out = append(out, canonical)
			continue
		}

		if idx := strings.IndexByte(line, ':'); idx > 0 && idx < len(line)-1 {
			prefix := strings.TrimSpace(line[:idx])
			rest := strings.TrimSpace(line[idx+1:])
			if canonical, ok := canonicalHeading(prefix); ok && rest != "" {
				appendBlank()
				blankPending = false
				out = append(out, canonical)
				out = append(out, rest)
				continue
			}
		}

		if blankPending && !lastWasHeading {
			appendBlank()
		}
		blankPending = false
		lastWasHeading = false
		out = append(out, line)
	}

	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}
	return strings.Join(out, "\n")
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

func NormalizeWorkFormat(value string) *string {
	v := strings.ToLower(strings.TrimSpace(value))
	var out string
	switch v {
	case "remote", "telecommute", "удалённо", "удаленно", "удалённая работа", "удаленная работа":
		out = "remote"
	case "hybrid", "гибрид", "гибридный формат":
		out = "hybrid"
	case "office", "on_site", "onsite", "fullday", "shift", "flyinflyout", "в офисе", "на месте работодателя", "офис":
		out = "office"
	default:
		switch {
		case strings.Contains(v, "гибрид") || strings.Contains(v, "hybrid"):
			out = "hybrid"
		case strings.Contains(v, "удал") || strings.Contains(v, "remote") || strings.Contains(v, "дистанц"):
			out = "remote"
		case strings.Contains(v, "офис") || strings.Contains(v, "на месте работодателя") || strings.Contains(v, "on-site") || strings.Contains(v, "on_site"):
			out = "office"
		default:
			return nil
		}
	}
	return &out
}

func NormalizeExperience(value string) *string {
	v := strings.ToLower(strings.TrimSpace(value))
	var out string
	switch v {
	case "none", "noexperience", "без опыта", "нет опыта":
		out = "none"
	case "1_3", "between1and3", "от 1 года до 3 лет", "1–3 года", "1-3 года":
		out = "1_3"
	case "3_6", "between3and6", "от 3 до 6 лет", "3–6 лет", "3-6 лет":
		out = "3_6"
	case "6_plus", "morethan6", "более 6 лет", "от 6 лет":
		out = "6_plus"
	default:
		switch {
		case strings.Contains(v, "без опыта") || strings.Contains(v, "не требуется"):
			out = "none"
		case strings.Contains(v, "более 6") || strings.Contains(v, "от 6") || strings.Contains(v, "6+"):
			out = "6_plus"
		case strings.Contains(v, "от 3") && strings.Contains(v, "6"):
			out = "3_6"
		case strings.Contains(v, "от 1") && strings.Contains(v, "3"):
			out = "1_3"
		default:
			return nil
		}
	}
	return &out
}

func NormalizeEmployment(value string) *string {
	v := strings.ToLower(strings.TrimSpace(value))
	var out string
	switch v {
	case "full", "full_time", "full-time", "полная занятость", "полная":
		out = "full"
	case "part", "part_time", "part-time", "частичная занятость", "частичная":
		out = "part"
	case "project", "contractor", "temporary", "freelance", "проектная работа", "проектная занятость", "проект":
		out = "project"
	case "intern", "probation", "internship", "стажировка":
		out = "intern"
	default:
		switch {
		case strings.Contains(v, "стажир") || strings.Contains(v, "intern"):
			out = "intern"
		case strings.Contains(v, "частич") || strings.Contains(v, "part"):
			out = "part"
		case strings.Contains(v, "проект") || strings.Contains(v, "freelance") || strings.Contains(v, "contract"):
			out = "project"
		case strings.Contains(v, "полн") || strings.Contains(v, "full"):
			out = "full"
		default:
			return nil
		}
	}
	return &out
}

// Normalize is an external-data boundary: incompatible rows are rejected rather
// than silently truncated or allowed to poison an otherwise valid import batch.
func Normalize(v entity.Vacancy) (entity.Vacancy, error) {
	// Old single-line description normalization (kept commented for rollback):
	// v.Title, v.Description, v.CompanyName, v.City = Text(v.Title), Text(v.Description), Text(v.CompanyName), Text(v.City)
	v.Title, v.Description, v.CompanyName, v.City = Text(v.Title), Description(v.Description), Text(v.CompanyName), Text(v.City)
	if v.WorkFormat != nil {
		v.WorkFormat = NormalizeWorkFormat(*v.WorkFormat)
	}
	if v.Experience != nil {
		v.Experience = NormalizeExperience(*v.Experience)
	}
	if v.Employment != nil {
		v.Employment = NormalizeEmployment(*v.Employment)
	}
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
