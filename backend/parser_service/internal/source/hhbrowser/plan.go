package hhbrowser

import (
	"errors"
	"slices"
	"sort"
	"strings"
)

type Plan struct {
	CheckedQuery                     bool
	ID                               string
	Query                            string
	Area                             string
	Fresh                            bool
	Since                            int64
	Pages, Queued, Skipped, Overflow int
	Segments                         []Segment
	Tiers                            map[string]int
}

func tier(name string) int {
	switch {
	case name == "Информационные технологии":
		return 0
	case strings.HasPrefix(name, "Маркетинг,") || strings.HasPrefix(name, "Продажи,"):
		return 1
	default:
		return 2
	}
}

// Read the public role directory first. Empty area means worldwide.
func (p *Plan) Init(groups []Group) error {
	p.Tiers = map[string]int{}
	sort.SliceStable(groups, func(i, j int) bool { return tier(groups[i].Name) < tier(groups[j].Name) })
	for _, g := range groups {
		ids := []string{}
		for _, id := range g.IDs {
			if _, ok := p.Tiers[id]; ok {
				continue
			}
			p.Tiers[id] = tier(g.Name)
			ids = append(ids, id)
		}
		if len(ids) > 0 {
			p.Segments = append(p.Segments, Segment{Query: p.Query, Area: p.Area, Roles: ids, Fresh: p.Fresh, Tier: tier(g.Name)})
		}
	}
	if len(p.Segments) == 0 || p.Segments[0].Tier != 0 {
		return errors.New("missing IT filters")
	}
	p.Segments = append(p.Segments, Segment{Query: p.Query, Area: p.Area, Fresh: p.Fresh, Tier: 2})
	return nil
}

func (p *Plan) Priority(c Card) int {
	t := p.Segments[0].Tier
	for _, id := range c.Roles {
		if v, ok := p.Tiers[id]; ok {
			t = min(t, v)
		}
	}
	return t
}

// Only subdivide a fresh query if the newest results actually reach the
// site's paging ceiling. A large daily total alone does not imply that.
func (p *Plan) Advance(r Result) {
	s := p.Segments[0]
	p.Segments = p.Segments[1:]
	p.Pages++
	relevant := !s.Fresh || p.Since == 0 || slices.ContainsFunc(r.Cards, func(c Card) bool { return c.Published == 0 || c.Published >= p.Since })
	if !relevant {
		return
	}
	split := r.Total > r.Limit && ((!s.Fresh && s.Page == 0) || (s.Fresh && !r.Next))
	more := []Segment{}
	if split {
		if len(s.Roles) > 1 {
			for _, id := range s.Roles {
				child := s
				child.Page = 0
				child.Roles = []string{id}
				more = append(more, child)
			}
			p.Segments = append(more, p.Segments...)
			return
		}
		if s.Area == "" && len(r.Areas) > 0 {
			for _, area := range r.Areas {
				if area != "" {
					child := s
					child.Page = 0
					child.Area = area
					more = append(more, child)
				}
			}
		} else {
			p.Overflow++
		}
	}
	if r.Next && len(r.Cards) > 0 {
		s.Page++
		more = append([]Segment{s}, more...)
	}
	p.Segments = append(more, p.Segments...)
}
