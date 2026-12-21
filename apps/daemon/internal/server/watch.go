package server

import (
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
	daemonruntime "newsnext/server/runtime"
)

func (s *Server) watch() error {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}
	roots := []string{s.Config.Sources, s.Config.Widgets, s.Config.Plugins}
	add := func(root string) {
		filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if !entry.IsDir() {
				return nil
			}
			if strings.EqualFold(entry.Name(), "node_modules") || entry.Name() == ".git" {
				return filepath.SkipDir
			}
			watcher.Add(path)
			return nil
		})
	}
	dependencies := map[string]bool{}
	canonicalRoots := []string{}
	for _, root := range roots {
		path, err := daemonruntime.CanonicalPath(root)
		if err == nil {
			canonicalRoots = append(canonicalRoots, path)
		}
		watcher.Add(filepath.Dir(root))
	}
	watchDependencies := func() {
		dependencies = map[string]bool{}
		s.catalog.mu.RLock()
		for _, source := range s.catalog.sources {
			for path := range source.Dependencies {
				watcher.Add(filepath.Dir(path))
				resolved, err := daemonruntime.CanonicalPath(path)
				if err == nil {
					dependencies[resolved] = true
				}
			}
		}
		s.catalog.mu.RUnlock()
		s.widgets.mu.RLock()
		for _, inputs := range s.widgets.dependencies {
			for path := range inputs {
				watcher.Add(filepath.Dir(path))
				resolved, err := daemonruntime.CanonicalPath(path)
				if err == nil {
					dependencies[resolved] = true
				}
			}
		}
		s.widgets.mu.RUnlock()
	}
	watchDependencies()
	for _, root := range roots {
		if !s.Config.Readonly {
			if err := os.MkdirAll(root, 0700); err != nil {
				watcher.Close()
				return err
			}
		}
		add(root)
	}
	go func() {
		defer watcher.Close()
		var timer *time.Timer
		var pending <-chan time.Time
		defer func() {
			if timer != nil {
				timer.Stop()
			}
		}()
		for {
			select {
			case event, ok := <-watcher.Events:
				if !ok {
					return
				}
				resolved, err := daemonruntime.CanonicalPath(event.Name)
				if err != nil {
					continue
				}
				relevant := dependencies[resolved]
				for _, root := range canonicalRoots {
					if resolved == root || strings.HasPrefix(resolved, root+string(filepath.Separator)) {
						relevant = true
						break
					}
				}
				if !relevant {
					continue
				}
				if event.Op&fsnotify.Create != 0 {
					if info, err := os.Stat(event.Name); err == nil && info.IsDir() {
						add(event.Name)
					}
				}
				if timer == nil {
					timer = time.NewTimer(150 * time.Millisecond)
				} else {
					if !timer.Stop() {
						select {
						case <-timer.C:
						default:
						}
					}
					timer.Reset(150 * time.Millisecond)
				}
				pending = timer.C
			case <-pending:
				pending = nil
				if err := s.catalog.Refresh(s.ctx); err != nil && s.ctx.Err() == nil {
					s.logs.write("warn", "newsnext::sources", err.Error())
				}
				if err := s.refreshPlugins(s.ctx); err != nil && s.ctx.Err() == nil {
					s.logs.write("warn", "newsnext::plugins", err.Error())
				}
				if err := s.widgets.Refresh(s.ctx); err != nil && s.ctx.Err() == nil {
					s.logs.write("warn", "newsnext::widgets", err.Error())
				}
				watchDependencies()
			case <-s.dependenciesChanged:
				watchDependencies()
			case err, ok := <-watcher.Errors:
				if !ok {
					return
				}
				s.logs.write("warn", "newsnext::watch", err.Error())
			case <-s.ctx.Done():
				return
			}
		}
	}()
	return nil
}
