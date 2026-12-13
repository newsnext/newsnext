package server

import (
	"context"
	"errors"
)

type storageRetention struct {
	History string `json:"history"`
	Read    string `json:"read"`
}

func (r storageRetention) validate() error {
	for _, days := range []string{r.History, r.Read} {
		switch days {
		case "", "7", "30", "90":
		default:
			return invalid("Invalid retention period")
		}
	}
	return nil
}

func (s *Server) storageRetention() storageRetention {
	s.workspace.mu.RLock()
	defer s.workspace.mu.RUnlock()
	return s.workspace.state.Retention
}

func (s *Server) updateStorageRetention(category, days string) (storageRetention, error) {
	if days == "forever" {
		days = ""
	}
	_, err := s.workspace.updateConfig(func(config *persistedConfig, _ ApplicationData) error {
		switch category {
		case "history":
			config.Retention.History = days
		case "read":
			config.Retention.Read = days
		default:
			return invalid("Invalid retention category")
		}
		return config.Retention.validate()
	})
	return s.storageRetention(), err
}

func (s *Server) applyStorageRetention(ctx context.Context) error {
	r := s.storageRetention()
	if r == (storageRetention{}) {
		return nil
	}
	var failure error
	for _, category := range []string{"history", "read"} {
		days := r.History
		if category == "read" {
			days = s.storageRetention().Read
		}
		if days == "" {
			continue
		}
		result, err := s.cleanStorage(ctx, category, days, "")
		if err == nil && result["compacted"] == false {
			err = errors.New("Storage compaction incomplete")
		}
		failure = errors.Join(failure, err)
	}
	return failure
}
