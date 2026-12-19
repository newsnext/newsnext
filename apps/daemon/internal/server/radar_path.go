package server

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// Bound both path lookahead and ambiguous splits inside compound segments.
const radarPathBudget = 1 << 20

var errRadarPathLimit = errors.New("Radar path matching limit exceeded")

type radarPattern struct {
	segments []radarSegment
	rank     radarSpecificity
}

// Compare fields in declaration order. Fewer wildcards and optional segments
// win when the required path and query are equally specific.
const (
	radarScope = iota
	radarPathKind
	radarStaticCount
	radarLiteralLength
	radarConstraintCount
	radarRequiredDepth
	radarQueryCount
	radarWildcardPenalty
	radarRemainderPenalty
	radarOptionalPenalty
	radarRankSize
)

type radarSpecificity [radarRankSize]int

// The compiled rank is an upper bound. Only count separators and constraints
// that actually matched, so an omitted page cannot outweigh a required ID.
func (p radarPattern) matchedRank(values Object) radarSpecificity {
	rank := p.rank
	if rank[radarOptionalPenalty] == 0 {
		return rank
	}
	for _, s := range p.segments {
		if (!s.optionalSuffix && !s.optional) || len(s.captures) == 0 {
			continue
		}
		last := s.captures[len(s.captures)-1]
		if values[last.name] != nil {
			continue
		}
		if s.optionalSuffix {
			rank[radarLiteralLength]--
		}
		if last.constraint != nil {
			rank[radarConstraintCount]--
		}
	}
	return rank
}

func compileRadarPatterns(ctx context.Context, paths []string, location string) ([]radarPattern, error) {
	patterns := make([]radarPattern, len(paths))
	for i, path := range paths {
		pattern, err := compileRadarPath(ctx, path)
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, fmt.Errorf("%s.%d has an invalid Radar path: %w", location, i, err)
		}
		patterns[i] = pattern
	}
	return patterns, nil
}

func compileRadarPath(ctx context.Context, path string) (radarPattern, error) {
	var pattern radarPattern
	if err := ctx.Err(); err != nil {
		return pattern, err
	}
	if len(path) > 64<<10 {
		return pattern, fmt.Errorf("path exceeds 64 KiB")
	}
	parts, _ := splitTrailingSlash(radarPathParts(path))
	if parts == nil {
		return pattern, fmt.Errorf("expected a slash-prefixed path with nonempty segments")
	}
	pattern.rank = radarSpecificity{radarScope: 1, radarPathKind: 3}
	seen := map[string]bool{}
	for i, part := range parts {
		if err := ctx.Err(); err != nil {
			return pattern, err
		}
		s, err := parseRadarSegment(part)
		if err != nil {
			return pattern, fmt.Errorf("segment %q: %w", part, err)
		}
		for _, capture := range s.captures {
			name := capture.name
			pattern.rank[radarLiteralLength] += len(capture.prefix)
			if capture.constraint != nil {
				pattern.rank[radarConstraintCount]++
			}
			if seen[name] || forbiddenFeedKey(name) {
				return pattern, fmt.Errorf("duplicate or reserved capture %q", name)
			}
			seen[name] = true
		}
		if s.many && len(s.captures) > 0 && i != len(parts)-1 {
			return pattern, fmt.Errorf("a named remainder must be last")
		}
		switch {
		case s.many || part == "*":
			pattern.rank[radarPathKind] = 1
			pattern.rank[radarWildcardPenalty]--
		case len(s.captures) > 0:
			pattern.rank[radarPathKind] = min(pattern.rank[radarPathKind], 2)
			pattern.rank[radarLiteralLength] += len(s.literal)
		default:
			pattern.rank[radarStaticCount]++
		}
		if s.many {
			pattern.rank[radarRemainderPenalty]--
		}
		if s.optional || s.optionalSuffix {
			pattern.rank[radarOptionalPenalty]--
		}
		if !s.optional {
			pattern.rank[radarRequiredDepth]++
		}
		pattern.segments = append(pattern.segments, s)
	}
	return pattern, nil
}

// Row i records where the pattern starting at segment i can match. Work
// backwards to avoid trying every combination of ** and :id? recursively.
func (p radarPattern) suffixMatches(ctx context.Context, parts []string, budget *int) ([]bool, error) {
	width := len(parts) + 1
	if width > *budget/(len(p.segments)+1) {
		return nil, errRadarPathLimit
	}
	size := width * (len(p.segments) + 1)
	*budget -= size
	table := make([]bool, size)
	next := table[size-width:]
	next[len(parts)] = true
	for i := len(p.segments) - 1; i >= 0; i-- {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		s := p.segments[i]
		row := table[i*width : (i+1)*width]
		if s.optional {
			copy(row, next)
		}
		for j := len(parts) - 1; j >= 0; j-- {
			if s.many && s.optional {
				row[j] = row[j] || row[j+1]
			} else if next[j+1] || s.many && row[j+1] {
				// A named remainder can extend a valid suffix by one
				// decodable part. Never join every candidate suffix.
				ok, err := s.match(ctx, parts[j], nil, budget)
				if err != nil {
					return nil, err
				}
				row[j] = row[j] || ok
			}
		}
		next = row
	}
	if !next[0] {
		return nil, nil
	}
	return table, nil
}

func (p radarPattern) match(ctx context.Context, parts []string) (Object, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	parts, trailingSlash := splitTrailingSlash(parts)
	if parts == nil || len(parts) < p.rank[radarRequiredDepth] {
		return nil, nil
	}
	budget := radarPathBudget
	var table []bool
	params := Object{}
	j := 0
	for len(p.segments) > 0 {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		s := p.segments[0]
		if s.optional && len(p.segments) > 1 && table == nil {
			// Only the first optional segment introduces a choice. Keep
			// already consumed parts out of all subsequent constraints.
			parts, j = parts[j:], 0
			var err error
			table, err = p.suffixMatches(ctx, parts, &budget)
			if table == nil {
				return nil, err
			}
		}
		p.segments = p.segments[1:]
		if table != nil {
			table = table[len(parts)+1:]
		}
		if s.optional {
			if s.many {
				if len(p.segments) == 0 {
					return params, nil
				}
				for j < len(parts) && !table[j] {
					j++
				}
				continue
			}
			if j == len(parts) || table != nil && !table[j+1] {
				continue
			}
		}
		if j == len(parts) {
			return nil, nil
		}
		part := parts[j]
		if s.many {
			part = strings.Join(parts[j:], "/")
			if trailingSlash {
				part += "/"
			}
		}
		ok, err := s.match(ctx, part, params, &budget)
		if err != nil {
			return nil, err
		}
		if !ok {
			if s.optional {
				continue
			}
			return nil, nil
		}
		if s.many {
			return params, nil
		}
		j++
	}
	if j != len(parts) {
		return nil, nil
	}
	return params, nil
}

func radarPathParts(path string) []string {
	if path == "/" {
		return []string{}
	}
	if !strings.HasPrefix(path, "/") || strings.Contains(path, "//") {
		return nil
	}
	return strings.Split(path[1:], "/")
}

// Only a named wildcard captures a trailing slash. It never counts as a
// segment for matching required, optional or anonymous wildcard segments.
func splitTrailingSlash(parts []string) ([]string, bool) {
	if n := len(parts); n > 0 && parts[n-1] == "" {
		return parts[:n-1], true
	}
	return parts, false
}
