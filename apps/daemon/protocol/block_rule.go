package protocol

import (
	"strings"

	"github.com/MoeForge/moego/regexp"
)

// BlockRule keeps item text and the optional card title independently editable.
// Source, Feed and LiveCard targets are always IDs.
type BlockRule struct {
	Text        string `json:"text"`
	Regex       bool   `json:"regex,omitempty"`
	Field       string `json:"field"`
	Scope       string `json:"scope"`
	Target      string `json:"target,omitempty"`
	TargetRegex bool   `json:"targetRegex,omitempty"`
}

// MatchKey folds literals only. Regex escapes such as \D and \d are distinct.
func (r BlockRule) MatchKey() BlockRule {
	if !r.Regex {
		r.Text = strings.ToLower(r.Text)
	}
	if r.Scope == "cardTitle" && !r.TargetRegex {
		r.Target = strings.ToLower(r.Target)
	}
	return r
}

// CompileBlockPattern gives both the editor and daemon the same syntax and
// case-insensitive default. Inline flags can override it within a pattern.
func CompileBlockPattern(pattern string) (*regexp.Regexp, error) {
	return regexp.Compile("(?i)" + pattern)
}
