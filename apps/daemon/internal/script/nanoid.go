package script

import (
	"context"
	"errors"
	"math"

	"github.com/MoeForge/moejs"
	gonanoid "github.com/sixafter/nanoid"
)

func generateNanoID(ctx context.Context, size int, generator gonanoid.Interface) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if size < 0 || size > 256 {
		return "", errors.New("Nano ID size must be an integer between 0 and 256")
	}
	if size == 0 {
		return "", nil
	}
	value, err := generator.NewWithLength(size)
	return string(value), err
}

func nanoidHost(ctx context.Context, rt *moejs.Runtime) moejs.NativeFunc {
	generators := map[string]gonanoid.Interface{}
	return func(_ *moejs.Realm, _ moejs.Value, args []moejs.Value) (moejs.Value, error) {
		size := gonanoid.DefaultLength
		if value := moejs.Arg(args, 0); !value.IsUndefined() {
			var number float64
			if !value.IsNumber() {
				return moejs.Undefined(), errors.New("Nano ID size must be a number")
			}
			if err := rt.ToGoInto(value, &number); err != nil {
				return moejs.Undefined(), err
			}
			if number < 0 || number > 256 || number != math.Trunc(number) {
				return moejs.Undefined(), errors.New("Nano ID size must be an integer between 0 and 256")
			}
			size = int(number)
		}
		generator := gonanoid.Generator
		if alphabet := moejs.Arg(args, 1); !alphabet.IsUndefined() {
			if err := ctx.Err(); err != nil {
				return moejs.Undefined(), err
			}
			if !alphabet.IsString() {
				return moejs.Undefined(), errors.New("Nano ID alphabet must be a string")
			}
			characters := alphabet.String()
			if len(characters) > 1024 {
				return moejs.Undefined(), errors.New("Nano ID alphabet exceeds 256 characters")
			}
			generator = generators[characters]
			if generator == nil {
				var err error
				generator, err = gonanoid.NewGenerator(gonanoid.WithAlphabet(characters))
				if err != nil {
					return moejs.Undefined(), err
				}
				if len(generators) >= 64 {
					for key := range generators {
						delete(generators, key)
						break
					}
				}
				generators[characters] = generator
			}
		}
		value, err := generateNanoID(ctx, size, generator)
		if err != nil {
			return moejs.Undefined(), err
		}
		return moejs.String(value), nil
	}
}
