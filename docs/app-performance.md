# Local history performance

Run `node tools/benchmark-history.cjs` on Node 24 or later with no tests or builds running. The harness uses temporary on-disk SQLite files and removes them afterward. The fixtures contain only fictional data.

Both datasets end December 27, 2026. They cover seven days and five calendar years (1,826 days). Each day has check-ins for the due preset habits, lifting on three weekdays, one appointment, two tasks, one meal, one note and one expense. One task is completed and the other expires at the end of its scheduled day. Income appears on the first of each month.

Each path has three warmups and 21 measured samples. The launch probe reopens SQLite for every sample, loads the production Habits session and calculates the current week. The OS file cache may stay warm. The tap probe alternates marking and undoing Stretch, waits for each disk commit through the session and verifies the last mark after reopening. The history probes use the production SQLite adapters and feature logic. The Notes probe groups all results and formats the first seven section headers to approximate initial visible content. The SQL row counts measure rows returned to the adapter, including migration metadata on launch.

## Windows results

Times are median / p95 in milliseconds on Node 24.21.0, Windows x64. The starting candidate used `577f25b` app behavior. Timing of single-digit operations varies with disk and machine load.

| Path | 1 week before | 5 years before | 1 week after | 5 years after |
| --- | ---: | ---: | ---: | ---: |
| Habits launch storage and weekly review | 1.56 / 3.04 | 8.00 / 9.64 | 1.37 / 4.16 | 5.28 / 8.49 |
| Habits tap or undo through the session | 4.55 / 6.74 | 4.50 / 6.71 | 2.36 / 4.90 | 2.84 / 4.22 |
| Habits 20 previous-week steps in memory | 0.17 / 0.50 | 0.18 / 0.27 | 0.09 / 0.16 | 0.09 / 0.11 |
| Planner jump to a saved day | 0.32 / 0.52 | 0.83 / 1.20 | 0.12 / 0.14 | 0.89 / 1.82 |
| Nutrition jump to a saved day | 0.91 / 1.61 | 6.90 / 8.61 | 0.23 / 0.26 | 0.65 / 1.41 |
| Money open a saved month and calculate totals | 0.17 / 0.22 | 0.22 / 0.51 | 0.07 / 0.34 | 0.22 / 0.47 |
| Notes open and prepare history sections | 0.75 / 1.11 | 135.42 / 227.85 | 0.75 / 1.50 | 8.33 / 9.53 |
| Notes find the earliest date | 0.06 / 0.10 | 0.10 / 0.23 | 0.07 / 0.12 | 0.11 / 0.66 |

Habits now transfers one grouped SQLite row per date, reducing rows from 7,569 to 1,831 in the five-year launch probe. A Nutrition day reads lifting completion for the selected date only. A plan move checks its two dates in one query. Five-year Nutrition navigation returned one row across the measured reads, down from 7,569. Notes defers formatting capture-date labels until the list renders their section headers. It still loads the full Notes library for text search.

## iPhone baseline to collect

The harness runs SQLite and JavaScript on Windows. The iPhone baseline still needs native startup, the Expo SQLite bridge, touch-to-render latency and actual list frame timings. The tap probe also showed tens of milliseconds more latency when tests ran alongside it, so collect device timings with no parallel workload.

Run `node tools/benchmark-history.cjs --export <existing-directory>` to produce two fictional backup files for the device trial. Use the same app build on a physical iPhone 14 in airplane mode and restore each dataset into a clean installation. Use the week ending December 27, 2026 for populated week and day history. Repeat cold launches, mark and undo taps, week and day navigation, and continuous Notes scrolling for both histories. Record the time to a usable Habits screen and the tap-to-visible-change timings from a device trace or external video. Record frame timing during the same scroll in Instruments and note visible stalls. Exercise both Ink and Graphite. Suggested discussion targets are 2 seconds for cold launch, 100 ms p95 for mark and undo, 250 ms p95 for history navigation and no scrolling stalls over 100 ms. The device baseline and agreement on limits are pending.
