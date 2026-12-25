// Code generated from nativeHelloSchema by scripts/cli/generate.ts. DO NOT EDIT.
package contracts

import (
	"errors"
	"unicode/utf8"
)

type HelloBrowser struct {
	InstallationId   *string `json:"installationId"`
	Browser          *string `json:"browser"`
	ExtensionVersion *string `json:"extensionVersion"`
}

func (v HelloBrowser) Validate() error {
	if v.InstallationId == nil {
		return errors.New("Missing installationId")
	}
	if utf8.RuneCountInString(*v.InstallationId) < 1 {
		return errors.New("Invalid installationId")
	}
	if v.Browser == nil {
		return errors.New("Missing browser")
	}
	if utf8.RuneCountInString(*v.Browser) < 1 {
		return errors.New("Invalid browser")
	}
	if v.ExtensionVersion == nil {
		return errors.New("Missing extensionVersion")
	}
	if utf8.RuneCountInString(*v.ExtensionVersion) < 1 {
		return errors.New("Invalid extensionVersion")
	}
	return nil
}

type Hello struct {
	Type            *string       `json:"type"`
	ProtocolVersion *uint64       `json:"protocolVersion"`
	Browser         *HelloBrowser `json:"browser"`
}

func (v Hello) Validate() error {
	if v.Type == nil {
		return errors.New("Missing type")
	}
	if *v.Type != "hello" {
		return errors.New("Invalid type")
	}
	if v.ProtocolVersion == nil || *v.ProtocolVersion > 9007199254740991 {
		return errors.New("Invalid protocolVersion")
	}
	if v.Browser == nil {
		return errors.New("Missing browser")
	}
	if err := v.Browser.Validate(); err != nil {
		return err
	}
	return nil
}
