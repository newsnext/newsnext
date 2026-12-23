# NewsNext Web Animation Performance Guide

**Record the first attempt, then repeat the same action.** Find the first moment
the UI stalls, jumps or fails to respond. Start with the [review checklist](#review-checklist)
when adding an animation, [diagnose by symptom](#diagnose-by-symptom) when fixing
jank and copy the [regression report](#regression-report) when comparing builds.

See the [Design Guideline](DESIGN_GUIDELINE.md) for motion behavior and the
[Performance Guideline](PERFORMANCE_GUIDELINE.md) for component lifecycles,
requests and measurement. The Chrome and Metal observations below come from
NewsNext runs on macOS. Verify other browsers and native WebViews separately.

## Diagnose by symptom

| Symptom                                                                   | First comparison                                                                           | Where to look                                                                                                                             |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The first action stutters with a cold Metal cache. The second is smooth.  | Give Board switching, drag pickup and search separate runs as the first action.            | Align raster work, pipeline initialization and Metal compilation with the stall. Check shadows, clips and filters shared by the controls. |
| A card jumps on a normal reload even though display intervals are steady. | Track one edge of the same card frame by frame. Mark when the browser takes over playback. | Look for a skipped animation sample, a reset start time or a remounted node.                                                              |
| Stationary navigation repaints as cards enter.                            | Enable Paint Flashing and compare page width during and after entry.                       | Check horizontal overflow, the sticky header's paint bounds and transitions on theme colors or shadows.                                   |
| The Board stalls as the next row comes into view.                         | Scroll over a gap between cards, then scroll inside one card.                              | Separate card mounts, image decoding, virtual list measurements and progress ring updates.                                                |
| Pickup stalls but the rest of the drag is smooth.                         | Record pickup, crossing a neighbor, hovering a target and cancellation separately.         | Isolate the original card, drag preview and target panel in the Dynamic Island one at a time.                                             |
| Every attempt stutters and more cards make it worse.                      | Hold cache state constant, vary the visible card count and try an empty Board.             | Check main thread tasks, forced layout, the scope of reactive updates, paint area and repeated mounts.                                    |

Change one variable per run. When several animations stall, start with shared
components, styles and scroll containers. Temporarily disable an effect to test
a hypothesis, then restore the intended appearance and remeasure the final build.

## Reproduce and record

### Separate cache states and user journeys

| Case             | Setup                                                                                                                | What it tests                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Cold Metal cache | Fully quit the isolated test browser, set aside its Metal cache and relaunch. Reset to the same state for every run. | Which action stalls when the browser first creates rendering pipelines?    |
| Normal reload    | Reload the same tab with the browser process and caches intact.                                                      | Does the stall recur during page initialization or the playback handoff?   |
| Same-page repeat | Return to the same position and repeat without reloading.                                                            | Does the second attempt benefit from mounted content or cached work?       |
| Warm start       | Run the full sequence once on each build, reopen the page and alternate builds.                                      | Did layout, paint or interaction costs increase during regular use?        |
| New user         | Open the default Board in an isolated empty workspace. Open the plus menu and the Add Card dialog.                   | How quickly can a new user read the empty state and start creating a card? |

A hard reload bypasses the HTTP cache. A fresh browser profile isolates site
data. Neither establishes that the Metal cache was empty. Mark uncontrolled
cache states as `unknown`. Measure empty and populated Boards separately.

> **Protect the user's browser.** The [cache script](../scripts/clear-chrome-metal.sh)
> targets the regular Google Chrome installation on macOS. Only `--check` is
> read-only. Running it without arguments, with `--metal` or with `--fresh`
> attempts to quit Chrome and clear its Metal cache. `--fresh` also creates a
> profile. Skip these cleanup modes for routine checks. For cold runs, use an
> isolated Chrome for Testing installation and restore its original cache afterward.

### Keep the sequence repeatable

1. Run `bun run build:web` from `app/`. Verify that the loaded entry assets
   match `apps/web/dist/index.html`. Record build IDs for the baseline and
   candidate. Label development, production and diagnostic builds separately.
   Follow [AGENTS.md](../AGENTS.md) for services and browser automation.
   Use Ardia for authorized automation.
2. Keep the window in the foreground. Match the browser version, GPU backend,
   measured refresh interval, viewport, device pixel ratio (DPR), theme, zoom,
   Board data, visible card count and initial scroll position. Record whether
   push and background refresh are active. Use isolated data for writes.
3. Start a Chrome DevTools Performance recording before reloading or acting.
   Include a short idle period on each side and let any spring settle. Record
   timings with screenshots off, then take a separate diagnostic trace with
   screenshots on. Verify that the input reached the intended target.
4. **Test each first action in isolation.** For pickup, drag a card before
   scrolling or opening search. In a separate run, act while cards are still
   entering to check whether the next interaction absorbs deferred work.
5. **Repeat a fixed sequence.** Scroll the Board down about 1,100 CSS pixels,
   return to the top, switch right and back left, pick up the first card and
   cancel. Expand navigation horizontally and vertically, then open the plus
   menu and search. Repeat on the same page. Check card counts after switching
   and the original order after cancellation.
6. Aim for at least three runs per condition. Alternate A/B and B/A for warm
   comparisons. Keep raw samples, the median and the worst run. Report outliers
   individually for small samples. Keep temporary overrides, probes and traces
   containing page content out of version control.

## Read a stall in a trace

**Measure the wait, the motion and the finish separately.** Record the time to
the first visible response, the longest gap between displayed frames during
motion and the total time to completion. A single stall can disappear in an
average frame rate.

| Action         | Measurement window                                                                                    | Additional checks                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Open or reload | Navigation start → first readable content → entry complete                                            | Measure the active layer's `data-card-transition-state` from `entering` to `entered` separately. Check display gaps after `play()` resumes. |
| Switch Boards  | Arrow `keydown` or navigation `pointerup` → new layer reaches `entered`                               | Inspect the overlap between exit and entry. Check that old layers disappear after rapid switches.                                           |
| Drag           | Start at `dragstart`. Measure movement and collapse after `dragend` separately.                       | Inspect the first 350 ms of pickup and cancellation separately, then follow the spring until it settles.                                    |
| Scroll         | Start at the first `wheel` or touch movement. Separate downward scrolling from the return to the top. | Inspect the first 650 ms, then extend the window through inertia, progress ring and list updates.                                           |

Inspect the worst interval in this order.

1. **Visible motion.** Align screenshots with input events and animation
   progress. Track the same object through startup, handoff and interruption.
   If the first visible frame shows the final position, check whether the
   content was visible when playback began.
2. **Main thread.** Inspect scripting, style recalculation, Layout and Paint.
   If geometry reads alternate with writes, read the resting layout first and
   batch style writes. For stalls as cards appear, check mount counts, image
   decoding and paint work.
3. **Raster and display.** Where available, align raster and compositor work
   with `Display::FrameDisplayed`. Deduplicate display events and compare
   adjacent events inside the motion window. Exclude intervals that cross
   into idle time. Another element can trigger a display event. A
   `requestAnimationFrame` callback alone cannot confirm that a card appeared.
4. **Chrome and Metal.** When the trace exposes them, count `createGraphicsPipeline`
   calls, slow `CreatePipelineAsyncEvent::InitializeImpl` calls and slow
   `MTLDevice::newLibraryWithSource` calls separately. Match by process, thread
   and time range. List unmatched slow calls separately. Summing overlapping
   or nested durations double-counts time. Pipeline counts alone cannot tell
   you how many frames the browser dropped.

Use the measured refresh interval as a reference. One frame lasts about
16.7 ms at 60 Hz and 8.3 ms at 120 Hz. Document any fixed threshold used to
classify slow calls across runs. A GPU event near a long frame suggests a
hypothesis. Test it by changing one variable and repeating the same action.

If the trace lacks a handoff timestamp, temporarily add
`performance.mark("board-entrance-play")` in `playLayer` just before playback
resumes in a diagnostic build. Align it with the Timings track. Mark only the
handoff, avoid per-frame logging and remove the probe before acceptance runs.

## Review checklist

- [ ] **Assign one owner per animated property.** Prefer CSS or the Web
      Animations API (WAAPI) for independent movement and fades. Use JavaScript
      to coordinate gestures and layers. Keep per-frame updates local to the
      moving elements.
- [ ] **Check which CSS properties transition.** Inspect the computed
      `transition-property` after combining shared and local styles. Name the
      intended properties explicitly. Test hover, press, focus and selection
      while the container resizes or changes theme.
- [ ] **Limit layout work.** Prepare animations only for visible cards. Measure
      resting slots. Keep cards and Widget iframes mounted and preserve unsaved
      drafts. Check for repeated geometry reads and writes during scroll and zoom.
- [ ] **Keep controls above scrolling content stable.** Avoid `backdrop-filter`
      in the Web UI. Prefer opaque fills, fixed highlights and small shadows.
      Test large blurs, masks, rounded clips and shadow interpolation separately.
      Preserve Squircle and avoid clipping the same content at multiple nested
      scroll layers.
- [ ] **Measure layer costs.** Compare repaint area and layer count with and
      without `will-change`. Avoid permanent layers on every card. Keep any
      `blur(0)` workaround local to the element that benefits.
- [ ] **Handle interruptions.** Continue from the visible position. Cancel
      obsolete frame callbacks and animations. Guard against stale completion
      handlers. After completion, cancellation and unmount, check scroll locks,
      temporary styles, listeners, focus and hit targets.
- [ ] **Honor reduced motion.** Reuse the [animation helpers](../packages/ui/src/lib/animate.ts).
      Test with reduced motion enabled before startup and again when enabled
      mid-animation. Skipping playback should restore scrolling and input immediately.
- [ ] **Preserve interactions.** Check narrow-screen horizontal scrolling,
      vertical Board scrolling, in-card scrolling, keyboard navigation, rapid
      reversals, drag cancellation and both themes. Test drops that reorder,
      move or delete cards separately on isolated data.

### Patterns to reuse in NewsNext

| Case                          | Implementation and scope                                                                                                                                                                                                                                                                                    | Source                                                                                                                                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First LiveCard entrance       | Sample the first third of entry frame by frame. Limit progress after a slow frame and bound any wait near the leading edge after severe or repeated stalls. Call `play()` from the last sampled `currentTime`. Backdating `startTime` can skip a frame. Regular Board switches share the document timeline. | [Card motion](../apps/web/src/components/board-view/scatter-card-layer.tsx) · [Board lifecycle](../apps/web/src/components/board-view/index.tsx)                                                            |
| Lists in moving cards         | Contain horizontal overflow during desktop entry. Keep outer corners rounded and temporarily use a rectangular clip on the inner list. Unlock native scrolling separately from restoring rounded corners. Preserve `scrollTop` on exit.                                                                     | [Web styles](../apps/web/src/styles/index.css) · [Card front](../apps/web/src/components/live-card/card-front.tsx)                                                                                          |
| Card drag                     | Keep the original card in place and move a lightweight preview. Use `shapeOnly` to swap drag target panels directly. Where supported, scale only the background so text, icons and hit targets keep their size. Regular notifications still crossfade.                                                      | [Drag preview](../apps/web/src/components/card-shell/drag-preview.ts) · [Dynamic Island](../packages/ui/src/components/dynamic-island.tsx) · [Background](../packages/ui/src/components/dynamic-island.css) |
| Navigation, scroll and search | Avoid interpolating large shadows as navigation expands. Layer strokes on the same path for the progress ring glow. Use pointer-transparent gradient overlays at search result edges to avoid masking the entire scroll layer.                                                                              | [Progress ring](../apps/web/src/components/header/title-island/progress.tsx) · [Search](../packages/ui/src/components/command.tsx)                                                                          |

### Verify the final state

Use the Elements panel to check these selectors once motion settles. Confirm
the expected state before interpreting the timings.

| Action                                        | Expected result                                                                                                                                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finish entry or stop switching Boards rapidly | Exactly one `[data-active-layer]` remains with `data-card-transition-state="entered"`. No `[data-card-transition-state="exiting"]` or `[data-card-scroll-locked]` remains.                                          |
| Scroll within a card, then switch Boards      | The list holds its position during exit. After entry, `[data-slot="card-feed-scroll"]` scrolls vertically. Without a bottom status row, its corners match the inner panel.                                          |
| Cancel a drag with no pending notification    | Card order stays intact. `[data-card-drag-preview]` and `[data-card-trash]` disappear. The Island returns to `.dynamic-island-shell[data-state="small"]`, drops `[data-collapsing]` and restores the progress ring. |
| Reload with reduced motion enabled            | The active layer reaches `entered` immediately and scrolling works. Enabling reduced motion during playback also finishes the current animations.                                                                   |

## Historical measurements and tradeoffs

These separate December 2026 experiments used Chrome for Testing on macOS, a
1080 × 757 viewport, DPR 2 and native Squircle. Builds and action order varied
between experiments. Use these samples to interpret a trace and collect fresh
measurements for each regression check.

| Measurement                                                           | Before              | After                     | Interpretation                                                                                             |
| --------------------------------------------------------------------- | ------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Top navigation Paint events per normal reload                         | 15                  | 2                         | Containing horizontal overflow during desktop entry reduced repaints of stationary UI.                     |
| Right edge of the top-left card in successive frames on normal reload | 48 → 75 → 123 → 143 | 48 → 75 → 100 → 124 → 143 | In 500 px wide screenshots, the old handoff skipped an intermediate position.                              |
| Cold entry, longest display gap after playback resumed                | 183.3, 200.0 ms     | 16.7, 16.7, 16.7 ms       | The main movement was more continuous.                                                                     |
| Same cold runs, time from `entering` to `entered`                     | 1643, 1981 ms       | 2062, 2207, 2133 ms       | The wait moved earlier and entry took longer. The full interval still included display gaps of 733–783 ms. |
| Longest display gap in the first 350 ms of pickup after a cold start  | 116.7 ms            | 16.7, 16.7 ms             | Only runs with pickup as the first action qualify. Measure movement, cancellation and drop separately.     |

The entry runs used 17 LiveCards with four initially visible. After the change,
one of four normal reloads still showed a 76 ms gap. A separate warm comparison
used 16 cards and four runs per build. Median entry duration went from about
504 ms to 514 ms. These small samples cannot establish acceptance thresholds
across devices.

**Avoid global prewarming by default.** In a NewsNext trial, deferred paint
work overlapped an immediate scroll and produced a gap of about 100 ms.
When evaluating prewarming, compare time to readable content, the first
interaction, entry completion and warm performance together. Check where
the cost moved.

## Regression report

Run the focused tests from `app/` to check timeline synchronization, interruption,
scroll locks, panel cleanup and dragging. Follow the project's full validation
process before committing. Measure displayed frames and GPU work separately in
the browser.

```sh
bun test --conditions=browser --conditions=development --parallel=4 \
  ./apps/web/src/components/board-view/ \
  ./apps/web/src/components/header/title-island/ \
  ./apps/web/src/components/header/board-nav-drag.dom.test.ts \
  ./apps/web/src/components/card-shell/drag-preview.dom.test.ts \
  ./packages/ui/src/components/dynamic-island.dom.test.tsx \
  ./packages/ui/src/components/squircle.dom.test.tsx \
  ./packages/ui/src/lib/squircle-path.test.ts
```

Copy the template and use one A/B pair per action and cache state. Report
times in milliseconds and mark missing observations as `unmeasured`. If the
longest gap shrinks, check whether the first response slowed, the animation
took longer or the next action stalled. Record any such tradeoff.

```md
## Animation regression check

- Change and expected benefit
- Baseline and candidate IDs, loaded entry assets, build mode
- OS, browser, GPU backend, refresh interval, viewport, DPR
- Board, visible card count, starting scroll position, background updates, action order
- Recording method, measurement window, screenshots on or off, sample count

| Action and cache state | Build | First visible response | Longest display gap per run | Median time to completion | Work near the worst gap |
| --- | --- | --- | --- | --- | --- |
| | A | | | | |
| | B | | | | |

- Interruption, cancellation, scroll recovery, reduced motion and visual checks
- Benefits, tradeoffs, untested cases and decision on keeping the change
```
