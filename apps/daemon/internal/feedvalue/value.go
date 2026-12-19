// Package feedvalue shares field conversions and JavaScript value semantics
// between declarative loaders and the script runtime.
package feedvalue

import (
	"math"
	"strings"
	"unicode"

	"github.com/MoeForge/moego/json"
	"github.com/MoeForge/moejs/engine"
)

type Undefined struct{}

func Whitespace(character rune) bool {
	return character == '\t' || character == '\n' || character == '\v' || character == '\f' || character == '\r' || character == '\u2028' || character == '\u2029' || character == '\ufeff' || unicode.Is(unicode.Zs, character)
}

func String(value any) string {
	switch value := value.(type) {
	case Undefined:
		return "undefined"
	case nil:
		return "null"
	case string:
		return value
	case bool:
		if value {
			return "true"
		}
		return "false"
	case []any:
		parts := make([]string, len(value))
		for index, item := range value {
			if item != nil {
				parts[index] = String(item)
			}
		}
		return strings.Join(parts, ",")
	case map[string]any:
		return "[object Object]"
	default:
		return engine.NumberToGoString(Number(value))
	}
}

// ToNumber follows JavaScript coercion for JSON values.
func ToNumber(value any) float64 {
	switch value := value.(type) {
	case Undefined:
		return math.NaN()
	case nil:
		return 0
	case bool:
		if value {
			return 1
		}
		return 0
	case string:
		return engine.StringToNumber(engine.FromGoString(value))
	case []any:
		return ToNumber(String(value))
	case map[string]any:
		return math.NaN()
	default:
		return Number(value)
	}
}

func StringConvertible(value any) bool {
	if record, ok := value.(map[string]any); ok {
		_, overridden := record["toString"]
		return !overridden
	}
	if values, ok := value.([]any); ok {
		for _, value := range values {
			if !StringConvertible(value) {
				return false
			}
		}
	}
	return true
}

// Number reads a numeric field without coercing strings or booleans.
func Number(value any) float64 {
	switch value := value.(type) {
	case float64:
		return value
	case int:
		return float64(value)
	case int64:
		return float64(value)
	case json.Number:
		n, _ := value.Float64()
		return n
	}
	return 0
}

func IsFiniteNumber(value any) bool {
	switch value.(type) {
	case float64, int, int64:
		n := Number(value)
		return !math.IsNaN(n) && !math.IsInf(n, 0)
	}
	return false
}

func TextLength(value string) int {
	length := 0
	for _, character := range value {
		length++
		if character > 0xffff {
			length++
		}
	}
	return length
}
