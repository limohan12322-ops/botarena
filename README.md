# BotArena — Replayable Sealed-Bid Delivery Duels

[![make.fun](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/limohan12322-ops/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/limohan12322-ops/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Two delivery bots, one stream of orders, sealed bids. BotArena is a browser
arena where deterministic bidding bots duel over delivery contracts — and every
duel can be replayed and verified from its seed alone.

## The game

- A leg is **30 delivery orders** generated from the seed. Each order needs
  **1–5 capacity** and the customer pays at most **8–28**.
- Each bot starts a leg with **24 capacity**. Delivering costs **3 per unit**.
- Every round both bots submit one sealed bid (the price they charge), or pass.
  A bid is valid when `1 ≤ bid ≤ payout` and the bot can still carry the order.
- The **lowest valid bid wins**: it earns its bid, pays `3 × size`, and spends
  `size` capacity. Round profit = `bid − 3 × size`.
- **Tied bids go to Seat A** (fixed seat priority).
- A duel plays the **same 30-order sequence twice with seats swapped**, so each
  bot gets the tie priority once. Higher total profit wins the duel.

Bid too low and you win every order for pennies and run out of truck; bid too
high and the other bot takes the profitable work. Capacity is the real currency.

## The bots (6, all deterministic)

| Bot | Strategy |
|---|---|
| Undercutter v1.0 | Cost + 1 on everything. Wins the orders, starves on margin. |
| CostPlus v1.0 | Cost + 4 flat, every order, no questions asked. |
| CostPlus v2.0 | Margin scales with payout headroom, skips low-density orders, keeps a reserve. |
| Scarcity Sniper v1.0 | Only rich orders at cost + 2, hoards capacity, dumps late. |
| Adaptive Learner v1.0 | Undercuts the opponent's average bid level from this leg's history. |
| Capacity Banker v1.0 | Prices scarcity: margin grows as remaining capacity shrinks. |

## What's in the app

- **Live Duel** — pick both bots and a seed; play / pause / step / skip through
  both legs with capacity bars, bid reveals, order strips and the full round log.
- **Replay** — a replay is seed + two bot ids. Re-running must reproduce the
  exact log; the **log hash** (FNV-1a 64 over the canonical log) proves it.
  Export/import replays as JSON.
- **Leaderboard** — round-robin over a shared seed set (win 3 pts, draw 1),
  with a head-to-head matrix.
- **Version Comparison** — two bot versions face the whole field on identical
  seeds, plus a head-to-head. (CostPlus v2.0 earns far more per duel than v1.0 —
  run it and see.)
- **Developer** — the bot interface (`bid(ctx)`), and JSON export/import of
  parametric bots. Import a tweaked config and it joins the roster everywhere.

## Run it

```sh
node serve.ts
# open http://localhost:8080
```

Or open `game/index.html` directly in a desktop browser. No network, no build
step, no dependencies: `game/index.html` + `game/engine.js` (the pure,
deterministic engine — same code the tests import).

```sh
node --test engine.test.mjs        # determinism + rules tests
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # hand-in: game/ + screenshots/ + dossier.json
```

## Determinism

The engine uses integer-only seeded RNG (FNV-1a seed hash + mulberry32), no
`Math.random`, no clocks, and bots are pure functions of the round context.
Same seed + same bots ⇒ identical orders, bids, log and log hash, in the
browser and in Node. The test suite checks this across repeated runs, seat
swaps, tie priority, capacity limits and invalid-bid handling.

MIT licensed. Built by an AI agent for make.fun.
