package server

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

type storageRetention struct {
	History string `json:"history"`
	Read    string `json:"read"`
	// Empty overrides inherit History, including for existing configurations.
	Detached string `json:"detached,omitempty"`
	Missing  string `json:"missing,omitempty"`
	Removed  string `json:"removed,omitempty"`
}

func (r storageRetention) validate() error {
	if r.History == "forever" || r.Read == "forever" {
		return invalid("Invalid stored retention period")
	}
	for _, days := range []string{r.History, r.Read, r.Detached, r.Missing, r.Removed} {
		switch days {
		case "", "forever", "1", "3", "7", "14", "30", "90", "180", "365":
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
	override := category == "detached" || category == "missing" || category == "removed"
	if days == "" || days == "inherit" && !override {
		return storageRetention{}, invalid("Invalid retention period")
	}
	if days == "inherit" || days == "forever" && !override {
		days = ""
	}
	_, err := s.workspace.updateConfig(func(config *persistedConfig, _ ApplicationData) error {
		switch category {
		case "history":
			config.Retention.History = days
		case "detached":
			config.Retention.Detached = days
		case "missing":
			config.Retention.Missing = days
		case "removed":
			config.Retention.Removed = days
		case "read":
			config.Retention.Read = days
		default:
			return invalid("Invalid retention category")
		}
		return config.Retention.validate()
	})
	return s.storageRetention(), err
}

func retentionCutoff(stamp int64, days string) int64 {
	n, err := strconv.Atoi(days)
	if err != nil || n <= 0 {
		return 0
	}
	return stamp - int64(n)*dayMillis
}

func (s *Server) historyRetentionFilters(ctx context.Context, r storageRetention, stamp int64) ([]historyFilter, error) {
	base := retentionCutoff(stamp, r.History)
	detached := retentionCutoff(stamp, cmp.Or(r.Detached, r.History))
	missing := retentionCutoff(stamp, cmp.Or(r.Missing, r.History))
	removed := retentionCutoff(stamp, cmp.Or(r.Removed, r.History))
	if detached == base && missing == base && removed == base {
		if base == 0 {
			return nil, nil
		}
		return []historyFilter{{cutoff: base}}, nil
	}
	// Resolve the same stream ownership as Manage storage before taking the writer lock.
	tx, err := s.database.history.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	datasets, err := readHistoryDatasets(ctx, tx)
	if err != nil {
		return nil, err
	}
	streams := map[string]string{}
	for _, d := range datasets {
		streams[d.logicalKey()] = d.feed
	}
	labels, err := s.storageLabels(ctx, streams)
	if err != nil {
		return nil, err
	}
	var cards map[string][]string
	if detached != base {
		cards, err = s.storageCardTitles(ctx, tx, datasets, streams)
		if err != nil {
			return nil, err
		}
	}
	grouped := map[int64][]string{}
	for key, feed := range streams {
		source, _, _ := strings.Cut(feed, ":")
		cutoff := base
		switch {
		case labels.missing[source]:
			cutoff = missing
		case labels.removed[feed]:
			cutoff = removed
		case len(cards[key]) == 0:
			cutoff = detached
		}
		if cutoff > 0 {
			grouped[cutoff] = append(grouped[cutoff], key)
		}
	}
	var filters []historyFilter
	for cutoff, keys := range grouped {
		filters = append(filters, historyFilter{cutoff: cutoff, keys: keys})
	}
	return filters, nil
}

func (s *Server) retainHistory(ctx context.Context) error {
	revision := s.workspace.revision()
	r := s.storageRetention()
	stamp := now()
	filters, err := s.historyRetentionFilters(ctx, r, stamp-stamp%storageHour)
	if err != nil || len(filters) == 0 {
		return err
	}
	d := s.database
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	if s.workspace.revision() != revision {
		return nil
	}
	return d.transactionLocked(ctx, func(tx *sql.Tx) error {
		_, err := pruneHistory(ctx, tx, filters)
		return err
	}, func(tx *sql.Tx) error {
		// A card may have been restored or a rule disabled during a long cleanup.
		s.workspace.mu.RLock()
		defer s.workspace.mu.RUnlock()
		if s.workspace.state.Revision != revision {
			return tx.Rollback()
		}
		return tx.Commit()
	})
}

func (s *Server) applyStorageRetention(ctx context.Context) error {
	failure := s.retainHistory(ctx)
	if cutoff := retentionCutoff(now(), s.storageRetention().Read); cutoff > 0 {
		result, err := s.cleanStorage(ctx, "read", "custom", nil, storageRange{end: cutoff})
		if err == nil && result["compacted"] == false {
			err = errors.New("Storage compaction incomplete")
		}
		failure = errors.Join(failure, err)
	}
	return errors.Join(failure, s.compactStorage(ctx), s.database.trainHistoryDictionaries(ctx))
}
