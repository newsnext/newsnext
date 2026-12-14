package script

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
)

func TestSDKUUIDUsesGoHost(t *testing.T) {
	resources, _ := filepath.Abs("../../dist")
	engine := New(resources)
	defer engine.Close()
	_, err := engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": `
 const {uuid}=await import('@newsnext/sdk/source');
 let calls=0;const native=__newsnextProcessing.uuid;
 __newsnextProcessing.uuid=()=>{calls++;return native()};
 const ids=new Set();
 for(let index=0;index<1000;index++){
   const id=uuid();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))throw Error('Invalid UUID v4');
   ids.add(id);
 }
 if(ids.size!==1000||calls!==1000)throw Error('UUID host calls or uniqueness changed');
 return true;
 `}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
}

func TestUUIDHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := generateUUID(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("Canceled UUID continued: %v", err)
	}
}
