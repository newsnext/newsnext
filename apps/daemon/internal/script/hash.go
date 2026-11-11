package script

import (
	"context"
	"crypto/md5"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"fmt"
	"hash"

	"github.com/MoeForge/moejs"
)

func hashText(ctx context.Context, text, algorithm string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	var digest hash.Hash
	switch algorithm {
	case "MD5":
		digest = md5.New()
	case "SHA-1":
		digest = sha1.New()
	case "SHA-256":
		digest = sha256.New()
	case "SHA-384":
		digest = sha512.New384()
	case "SHA-512":
		digest = sha512.New()
	default:
		return "", fmt.Errorf("Unsupported hash algorithm %q", algorithm)
	}
	for len(text) > 0 {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		size := min(len(text), 64<<10)
		digest.Write([]byte(text[:size]))
		text = text[size:]
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	return hex.EncodeToString(digest.Sum(nil)), nil
}

func hashHost(ctx context.Context) moejs.NativeFunc {
	return func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		text, algorithm := moejs.Arg(args, 0), moejs.Arg(args, 1)
		if !text.IsString() || !algorithm.IsString() {
			return moejs.Undefined(), fmt.Errorf("hash expects text and algorithm strings")
		}
		result, err := hashText(ctx, text.String(), algorithm.String())
		if err != nil {
			return moejs.Undefined(), err
		}
		return moejs.String(result), nil
	}
}
