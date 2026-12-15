# Orca panel: "stopped responding and was suspended"

Investigated 2026-12-15 on Windows 11, Orca 1.4.308. Mitigated in 0.5.1; the root cause is in
Orca and is reported upstream (stablyai/orca#60327).

## Mechanism (read from the Orca 1.4.308 bundle)

- Host: the panel watchdog pings the panel's guest frame on `dom-ready` and then every 10 s
  (`pingIntervalMs ?? 1e4`); with no pong within 5 s (`pongTimeoutMs ?? 5e3`) it calls
  `onUnresponsive` and the panel shows "stopped responding and was suspended" until the plugin
  reloads.
- Guest: the pong is answered synchronously in the bootstrap's message handler, so a missed pong
  means the guest's main thread ran no task for 5 s.
- A components panel's guest is a hidden webview whose renderer process runs at Windows **Idle**
  priority (Orca's own renderer: Normal). Its timers are clamped to ≥ 1 s and the process freezes
  for 2.4–3.5 s about every 8 s even for a `<Text>hello</Text>` panel. Synchronous steps that take
  ~25 ms unstarved took 1.8–3.5 s of wall time inside the panel.

So any guest CPU near a ping, above all at startup next to the `dom-ready` ping, risks a
suspension. A minimal panel is suspended in about 1 of 8 reloads by itself.

## What the panel does about it (0.5.1)

- Builds only the open tab's content; route tables and the defaults JSON only when expanded.
- Waits 6 s after setup before the first `fleet.load` (past the first ping window), then does one
  step per task (`requestIdleCallback`, else `setTimeout(0)`): apply the snapshot, draw the header,
  then the open tab (`contentReady`). Tests and `panel.check.ts` set `startup.delayMs = 0` and a no-wait `nextTask`.
- `RelativeTime` uses `format="long"`: Orca's default `short` uses
  `Intl.RelativeTimeFormat` style `narrow`, which renders "-54 мин" under `ru`.

## Measurements (reload cycles: `orca plugin dev reload` → `orca plugin open` → wait → `orca plugin shot`)

| Variant | Wait | Suspended |
|---|---|---|
| Minimal `<Text>hello</Text>` | 10 s | ~1/8 |
| Minimal + 30 ms busy loop in `setup` | 10 s | 2/8 |
| Full panel before 0.5.1 | 10 s | 1/4, earlier bisect ~50% |
| Only the open tab, lazy sections | 10 s | 3/8 |
| 0.5.1 (above + delayed first load + one step per task) | 18 s (covers the second ping) | 0/11 |

The 0.5.1 run was stopped after 11 of the planned 16 cycles because the reloads disturbed the
person's Orca window; run such cycles only with their agreement.

## If it comes back

Look for new synchronous work on the panel's startup path first. Ideas not yet needed: have the
worker return only the open tab's section, with lazy per-tab `fleet.load` requests.
