package contracts

import (
	_ "embed"

	"github.com/MoeForge/moego/json"
)

//go:embed metadata.gen.json
var metadata []byte

type Environment struct {
	ConfigDirectory    string `json:"configDirectory"`
	IPCPrefix          string `json:"ipcPrefix"`
	NativeHost         string `json:"nativeHost"`
	FirefoxExtensionID string `json:"firefoxExtensionId"`
	Extension          struct {
		ID string `json:"id"`
	} `json:"extension"`
}

type Metadata struct {
	Version         string                 `json:"version"`
	ProtocolVersion uint64                 `json:"protocolVersion"`
	Environments    map[string]Environment `json:"environments"`
	IPCCases        []struct {
		Paths  []string `json:"paths"`
		Suffix string   `json:"suffix"`
	} `json:"ipcCases"`
}

var Data = func() Metadata {
	var value Metadata
	if err := json.Unmarshal(metadata, &value); err != nil {
		panic(err)
	}
	return value
}()

func Identity(production bool) Environment {
	if production {
		return Data.Environments["production"]
	}
	return Data.Environments["development"]
}
