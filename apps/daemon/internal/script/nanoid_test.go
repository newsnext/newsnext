package script

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"testing"

	gonanoid "github.com/sixafter/nanoid"
)

func TestSDKNanoIDUsesGoHost(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	_, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": `
 const {nanoid}=await import('@newsnext/sdk/source');
 let calls=0;const native=__newsnextProcessing.nanoid;
 __newsnextProcessing.nanoid=(...args)=>{calls++;return native(...args)};
 const ids=new Set();
 for(let index=0;index<1000;index++){
   const id=nanoid();
   if(!/^[A-Za-z0-9_-]{21}$/.test(id))throw Error('Invalid default Nano ID');
   ids.add(id);
 }
 if(ids.size!==1000||calls!==1000)throw Error('Nano ID host calls or uniqueness changed');
 for(const size of [0,1,16,36,256]){
   const id=nanoid(size);
   if(id.length!==size||!/^[A-Za-z0-9_-]*$/.test(id))throw Error('Invalid sized Nano ID');
 }
 for(const size of [-1,257,1.5,NaN,Infinity,'21',null]){
   let failed=false;try{nanoid(size)}catch{failed=true}
   if(!failed)throw Error('Invalid Nano ID size accepted');
 }
 for(const alphabet of ['0123456789abcdef','0123456789ABCDEF','01','新闻']){
   const ids=new Set();
   for(let index=0;index<100;index++){
     const id=nanoid(64,alphabet);
     if(Array.from(id).length!==64||Array.from(id).some(character=>!alphabet.includes(character)))throw Error('Custom alphabet changed');
     ids.add(id);
   }
   if(ids.size!==100||nanoid(0,alphabet)!=='')throw Error('Custom Nano ID uniqueness changed');
 }
 for(const alphabet of ['', 'x', 'aa', null, 42, 'a'.repeat(1025)]){
   let failed=false;try{nanoid(32,alphabet)}catch{failed=true}
   if(!failed)throw Error('Invalid alphabet accepted');
 }
 for(let index=0;index<70;index++){
   const alphabet='0'+String.fromCodePoint(0x4e00+index);
   if(Array.from(nanoid(8,alphabet)).some(character=>!alphabet.includes(character)))throw Error('Alphabet cache overflow');
 }
 if(!/^[0-9a-f]{32}$/.test(nanoid(32,'0123456789abcdef')))throw Error('Alphabet cache reuse changed');
 return true;
 `}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
}

func TestNanoIDHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := generateNanoID(ctx, 21, gonanoid.Generator); !errors.Is(err, context.Canceled) {
		t.Fatalf("Canceled Nano ID continued: %v", err)
	}
}

func TestNanoIDConcurrent(t *testing.T) {
	var seen sync.Map
	var workers sync.WaitGroup
	for range 8 {
		workers.Go(func() {
			for range 256 {
				value, err := generateNanoID(t.Context(), 36, gonanoid.Generator)
				if err != nil {
					t.Error(err)
					return
				}
				if _, duplicate := seen.LoadOrStore(value, struct{}{}); duplicate {
					t.Error("Concurrent Nano IDs collided")
					return
				}
			}
		})
	}
	workers.Wait()
}
