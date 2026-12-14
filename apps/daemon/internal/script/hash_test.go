package script

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/MoeForge/moego/json"
)

func TestSDKHashesUseGoHost(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := New(resources)
	defer engine.Close()
	output, err := engine.Run(context.Background(), "execute", Object{"kind": "eval", "script": `
const {hash} = await import('@newsnext/sdk/source');
const {fieldTransforms} = await import('@newsnext/sdk/source/transforms');
if (fieldTransforms.lowercase('NEWS') !== 'news') throw new Error('Built-in Source transforms unavailable');
const direct = await import('@newsnext/sdk/source/hash');
if (hash !== direct.hash) throw new Error('Hash entrypoints differ');
let calls = 0;
const native = __newsnextProcessing.hash;
__newsnextProcessing.hash = (...args) => { calls++; return native(...args); };
const result = {};
for (const algorithm of ['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']) {
  const value = hash('新闻🌍', algorithm);
  if (typeof value !== 'string') throw new Error('Expected a synchronous hash');
  result[algorithm] = value;
}
if (calls !== 5) throw new Error('Expected five native hash calls');
for (const args of [['text','SHA-224'], [42,'MD5']]) {
  let failed = false;
  try { hash(...args); } catch { failed = true; }
  if (!failed) throw new Error('Invalid hash arguments accepted');
}
return result;
`}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var result struct {
		Result map[string]string `json:"result"`
	}
	if err := json.Unmarshal(output.Value, &result); err != nil {
		t.Fatal(err)
	}
	for algorithm, expected := range map[string]string{
		"MD5":     "f8ce68c204d8580a74b3faf811cd35cb",
		"SHA-1":   "868ca7c9dc8a2d52656a7e83f9a512c97bde1f38",
		"SHA-256": "2e302e8b41e4059ac0f5c56c82ebdcf2cf6c44e471aa97e932395085f010b84a",
		"SHA-384": "cf6f3de79e21f011008ab7f024aaccac9b7a85ba280b0e315d2c5748e2a1355f6c7fdff9d7cd41c0c2b0fbaa9c6c33a2",
		"SHA-512": "a4242dafffda66fa8bf7c6d1bcf23f766376d019f69b72cfcf9c6bb0d003e6cb6550c70ada6458aa3bcc12dfa220a1268cdb22224e489380e7a4856272acb86e",
	} {
		if result.Result[algorithm] != expected {
			t.Errorf("%s: got %q, want %q", algorithm, result.Result[algorithm], expected)
		}
	}
}
