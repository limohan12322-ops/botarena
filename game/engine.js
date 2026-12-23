// BotArena engine — deterministic sealed-bid delivery duels.
// Pure logic, no DOM, no network, no Math.random, no Date. The same seed and
// the same two bots always produce the same orders, bids, log and log hash,
// in the browser and in Node (tests import this file directly).
//
// Rules (the whole game):
//   * A leg is 30 delivery orders, generated from the seed. Each order needs
//     1-5 units of capacity and the customer pays at most 8-28 (the payout cap).
//   * Each bot starts a leg with 24 capacity. Delivering costs 3 per unit,
//     so an order of size s costs the winner 3*s.
//   * Every round both bots submit one sealed bid: the price they charge.
//     A bid is valid when it is an integer from 1 to the payout cap and the
//     bot still has enough capacity for the order. 0 / null means pass.
//   * The lowest valid bid wins the order, earns its bid, pays 3*size, and
//     spends `size` capacity. Profit for the round = bid - 3*size.
//   * Tied bids go to the fixed seat priority: Seat A wins ties.
//   * A duel plays the same 30-order sequence twice: leg 2 swaps the seats,
//     so each bot gets the tie priority once. Higher total profit wins.
(function (root) {
  'use strict';

  var RULES = {
    ordersPerLeg: 30,
    minSize: 1,
    maxSize: 5,
    minPayout: 8,
    maxPayout: 28,
    capacity: 24,
    costPerUnit: 3,
    legsPerDuel: 2,
  };

  // ---- deterministic RNG -------------------------------------------------
  // FNV-1a string hash -> mulberry32 stream. Integer math only, so results
  // are identical across JS engines.
  function hashSeed(seed) {
    var s = String(seed);
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generateOrders(seed) {
    var rnd = mulberry32(hashSeed(seed));
    var orders = [];
    for (var i = 0; i < RULES.ordersPerLeg; i++) {
      var size = RULES.minSize + Math.floor(rnd() * (RULES.maxSize - RULES.minSize + 1));
      var payout = RULES.minPayout + Math.floor(rnd() * (RULES.maxPayout - RULES.minPayout + 1));
      orders.push({ index: i, size: size, payout: payout });
    }
    return orders;
  }

  // ---- log hash ----------------------------------------------------------
  // FNV-1a 64-bit over the canonical JSON of the log (sorted keys, no spaces).
  function canonical(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    var keys = Object.keys(value).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canonical(value[k]); }).join(',') + '}';
  }

  function logHash(log) {
    var text = canonical(log);
    var h = 0xcbf29ce484222325n;
    var prime = 0x100000001b3n;
    var mask = 0xffffffffffffffffn;
    for (var i = 0; i < text.length; i++) {
      h ^= BigInt(text.charCodeAt(i) & 0xff);
      h = (h * prime) & mask;
      // Fold in the high byte too so non-ASCII bot names still matter.
      h ^= BigInt((text.charCodeAt(i) >> 8) & 0xff);
      h = (h * prime) & mask;
    }
    return h.toString(16).padStart(16, '0');
  }

  // ---- bot interface -----------------------------------------------------
  // A bot is { id, name, version, blurb, bid(ctx) -> integer bid | 0 }.
  // ctx = { order, index, ordersLeft, seat ('A'|'B'), myCapacity,
  //         oppCapacity, myProfit, oppProfit, history }
  // history is this leg's finished rounds from this bot's point of view:
  // { index, size, payout, myBid, oppBid, winner: 'me'|'opp'|'none' }.
  // Bots must be pure functions of ctx: no randomness, no clocks, no state
  // carried between calls. That is what makes every duel replayable.
  function clampBid(bid, order, capacity) {
    if (bid === null || bid === undefined) return 0;
    bid = Math.floor(Number(bid));
    if (!Number.isFinite(bid) || bid < 1) return 0;
    if (order.size > capacity) return 0; // cannot deliver: bid is void
    if (bid > order.payout) return 0;    // above the customer's cap: void
    return bid;
  }

  function cost(order) { return RULES.costPerUnit * order.size; }

  // Parametric bot factory — also what the Developer page imports from JSON.
  // params: { margin, marginShare, minDensity, reserve, lateDumpAt }
  //   margin      flat profit added on top of cost
  //   marginShare extra share (0..1) of the headroom (payout - cost)
  //   minDensity  skip orders whose payout/size is below this (0 = take all)
  //   reserve     keep this much capacity back until the late game
  //   lateDumpAt  ordersLeft at/below which reserve and density rules relax
  function makeParametricBot(cfg) {
    var p = {
      margin: 3, marginShare: 0, minDensity: 0, reserve: 0, lateDumpAt: 6,
    };
    if (cfg && cfg.params) {
      for (var k in p) if (typeof cfg.params[k] === 'number') p[k] = cfg.params[k];
    }
    return {
      id: cfg.id, name: cfg.name, version: cfg.version || '1.0',
      blurb: cfg.blurb || 'Parametric bot imported from JSON.',
      params: p,
      bid: function (ctx) {
        var o = ctx.order;
        if (o.size > ctx.myCapacity) return 0;
        var late = ctx.ordersLeft <= p.lateDumpAt;
        if (!late && ctx.myCapacity - o.size < p.reserve) return 0;
        if (!late && p.minDensity > 0 && o.payout / o.size < p.minDensity) return 0;
        var headroom = Math.max(0, o.payout - cost(o));
        var bid = cost(o) + p.margin + Math.floor(headroom * p.marginShare);
        if (late) bid = Math.min(bid, cost(o) + Math.max(1, p.margin - 1));
        return Math.min(bid, o.payout);
      },
    };
  }

  var BOTS = [
    makeParametricBot({
      id: 'undercutter', name: 'Undercutter', version: '1.0',
      blurb: 'Bids cost + 1 on everything it can carry. Wins almost every order it contests, keeps almost nothing per order, and burns its 24 capacity early.',
      params: { margin: 1 },
    }),
    makeParametricBot({
      id: 'costplus-v1', name: 'CostPlus', version: '1.0',
      blurb: 'The classic: cost + 4 flat, every order, no questions asked. Simple, predictable, wastes capacity on thin orders.',
      params: { margin: 4 },
    }),
    makeParametricBot({
      id: 'costplus-v2', name: 'CostPlus', version: '2.0',
      blurb: 'CostPlus grown up: margin scales with the payout headroom, skips low-density orders, and holds 5 capacity in reserve until the late game.',
      params: { margin: 2, marginShare: 0.35, minDensity: 4.2, reserve: 5, lateDumpAt: 7 },
    }),
    makeParametricBot({
      id: 'sniper', name: 'Scarcity Sniper', version: '1.0',
      blurb: 'Only fires on rich orders (payout/size >= 4.6) at cost + 2, hoards capacity, then dumps what is left in the last 6 rounds.',
      params: { margin: 2, minDensity: 4.6, reserve: 5, lateDumpAt: 6 },
    }),
    {
      id: 'adaptive', name: 'Adaptive Learner', version: '1.0',
      blurb: 'Reads the opponent\u2019s past bids this leg and undercuts their average by 1 (never below cost + 2). Against a passer it relaxes and charges more.',
      bid: function (ctx) {
        var o = ctx.order;
        if (o.size > ctx.myCapacity) return 0;
        var oppBids = ctx.history.map(function (h) { return h.oppBid; }).filter(function (b) { return b > 0; });
        var floor = cost(o) + 2;
        if (oppBids.length === 0) return Math.min(o.payout, cost(o) + 5);
        var avg = oppBids.reduce(function (a, b) { return a + b; }, 0) / oppBids.length;
        // Scale the opponent's average price level to this order's size.
        var oppSizes = ctx.history.filter(function (h) { return h.oppBid > 0; })
          .map(function (h) { return h.size; });
        var avgSize = oppSizes.reduce(function (a, b) { return a + b; }, 0) / oppSizes.length;
        var target = Math.floor((avg / avgSize) * o.size) - 1;
        if (o.payout / o.size < 3.0 && ctx.ordersLeft > 6) return 0; // skip junk
        return Math.max(floor, Math.min(o.payout, target));
      },
    },
    {
      id: 'banker', name: 'Capacity Banker', version: '1.0',
      blurb: 'Prices capacity like money: the emptier its truck, the cheaper it bids; the fuller, the more it charges. Margin grows as remaining capacity shrinks.',
      bid: function (ctx) {
        var o = ctx.order;
        if (o.size > ctx.myCapacity) return 0;
        var scarcity = 1 - ctx.myCapacity / RULES.capacity; // 0 fresh -> 1 full
        var urgency = ctx.ordersLeft <= 5 ? -2 : 0;
        var margin = Math.round(2 + scarcity * 4) + urgency;
        if (o.payout - cost(o) < margin && ctx.ordersLeft > 5) return 0;
        return Math.min(o.payout, cost(o) + Math.max(1, margin));
      },
    },
  ];

  function botById(id, roster) {
    var list = roster || BOTS;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  // ---- one leg -----------------------------------------------------------
  // seatA / seatB are bot objects. Seat A wins ties.
  function playLeg(seed, seatA, seatB, legNumber) {
    var orders = generateOrders(seed);
    var state = {
      A: { bot: seatA, capacity: RULES.capacity, profit: 0, won: 0 },
      B: { bot: seatB, capacity: RULES.capacity, profit: 0, won: 0 },
    };
    var history = { A: [], B: [] };
    var rounds = [];

    orders.forEach(function (order, i) {
      var bids = {};
      ['A', 'B'].forEach(function (seat) {
        var me = state[seat];
        var opp = state[seat === 'A' ? 'B' : 'A'];
        var ctx = {
          order: { index: order.index, size: order.size, payout: order.payout },
          index: i,
          ordersLeft: RULES.ordersPerLeg - i,
          seat: seat,
          myCapacity: me.capacity,
          oppCapacity: opp.capacity,
          myProfit: me.profit,
          oppProfit: opp.profit,
          history: history[seat].slice(),
        };
        var raw;
        try { raw = me.bot.bid(ctx); } catch (e) { raw = 0; }
        bids[seat] = clampBid(raw, order, me.capacity);
      });

      var winnerSeat = null;
      if (bids.A > 0 && bids.B > 0) winnerSeat = bids.A <= bids.B ? 'A' : 'B'; // tie -> Seat A
      else if (bids.A > 0) winnerSeat = 'A';
      else if (bids.B > 0) winnerSeat = 'B';

      var profitDelta = 0;
      if (winnerSeat) {
        var w = state[winnerSeat];
        profitDelta = bids[winnerSeat] - cost(order);
        w.capacity -= order.size;
        w.profit += profitDelta;
        w.won += 1;
      }

      var round = {
        leg: legNumber,
        index: i,
        size: order.size,
        payout: order.payout,
        bidA: bids.A,
        bidB: bids.B,
        winnerSeat: winnerSeat,
        winnerBot: winnerSeat ? state[winnerSeat].bot.id : null,
        price: winnerSeat ? bids[winnerSeat] : 0,
        profitDelta: profitDelta,
        capacityA: state.A.capacity,
        capacityB: state.B.capacity,
        profitA: state.A.profit,
        profitB: state.B.profit,
      };
      rounds.push(round);
      ['A', 'B'].forEach(function (seat) {
        history[seat].push({
          index: i, size: order.size, payout: order.payout,
          myBid: bids[seat], oppBid: bids[seat === 'A' ? 'B' : 'A'],
          winner: winnerSeat === null ? 'none' : winnerSeat === seat ? 'me' : 'opp',
        });
      });
    });

    return {
      leg: legNumber,
      seatA: seatA.id, seatB: seatB.id,
      orders: orders,
      rounds: rounds,
      profitA: state.A.profit, profitB: state.B.profit,
      wonA: state.A.won, wonB: state.B.won,
      capacityLeftA: state.A.capacity, capacityLeftB: state.B.capacity,
    };
  }

  // ---- a duel: same sequence twice, seats swapped ------------------------
  function playDuel(seed, botX, botY) {
    var leg1 = playLeg(seed, botX, botY, 1); // X sits in Seat A (tie priority)
    var leg2 = playLeg(seed, botY, botX, 2); // swapped: Y gets tie priority
    var profitX = leg1.profitA + leg2.profitB;
    var profitY = leg1.profitB + leg2.profitA;
    var log = {
      game: 'botarena', version: 1, seed: String(seed),
      botX: botX.id, botY: botY.id,
      legs: [leg1, leg2].map(function (leg) {
        return {
          leg: leg.leg, seatA: leg.seatA, seatB: leg.seatB,
          rounds: leg.rounds.map(function (r) {
            return [r.index, r.size, r.payout, r.bidA, r.bidB, r.winnerSeat, r.price, r.profitDelta];
          }),
          profitA: leg.profitA, profitB: leg.profitB,
        };
      }),
      profitX: profitX, profitY: profitY,
    };
    return {
      seed: String(seed),
      botX: botX.id, botY: botY.id,
      legs: [leg1, leg2],
      profitX: profitX, profitY: profitY,
      winner: profitX === profitY ? null : profitX > profitY ? botX.id : botY.id,
      log: log,
      hash: logHash(log),
    };
  }

  // ---- round-robin leaderboard -------------------------------------------
  // Every pair duels on seeds seedBase..seedBase+seedCount-1.
  function roundRobin(roster, seedBase, seedCount) {
    var table = {};
    roster.forEach(function (b) {
      table[b.id] = {
        id: b.id, name: b.name, version: b.version,
        duels: 0, wins: 0, draws: 0, losses: 0,
        points: 0, profit: 0, profitAgainst: 0, diff: 0,
      };
    });
    var matrix = {}; // matrix[x][y] = {wins, draws, losses, diff} for x vs y
    roster.forEach(function (b) { matrix[b.id] = {}; });
    for (var i = 0; i < roster.length; i++) {
      for (var j = i + 1; j < roster.length; j++) {
        var x = roster[i], y = roster[j];
        var cell = { wins: 0, draws: 0, losses: 0, diff: 0 };
        for (var s = 0; s < seedCount; s++) {
          var d = playDuel(String(seedBase + s), x, y);
          var tx = table[x.id], ty = table[y.id];
          tx.duels++; ty.duels++;
          tx.profit += d.profitX; tx.profitAgainst += d.profitY;
          ty.profit += d.profitY; ty.profitAgainst += d.profitX;
          cell.diff += d.profitX - d.profitY;
          if (d.winner === x.id) { tx.wins++; ty.losses++; tx.points += 3; cell.wins++; }
          else if (d.winner === y.id) { ty.wins++; tx.losses++; ty.points += 3; cell.losses++; }
          else { tx.draws++; ty.draws++; tx.points += 1; ty.points += 1; cell.draws++; }
        }
        matrix[x.id][y.id] = cell;
        matrix[y.id][x.id] = { wins: cell.losses, draws: cell.draws, losses: cell.wins, diff: -cell.diff };
      }
    }
    var rows = Object.keys(table).map(function (id) {
      var r = table[id];
      r.diff = r.profit - r.profitAgainst;
      r.avgProfit = r.duels ? Math.round((r.profit / r.duels) * 10) / 10 : 0;
      return r;
    }).sort(function (a, b) {
      return b.points - a.points || b.diff - a.diff || b.profit - a.profit ||
        (a.id < b.id ? -1 : 1);
    });
    return { rows: rows, matrix: matrix, seedBase: seedBase, seedCount: seedCount };
  }

  // ---- version comparison --------------------------------------------------
  // Two bots (typically two versions of one family) each face the whole field
  // on the same seed set, plus a head-to-head. Same seeds for both = fair.
  function compareVersions(botA, botB, roster, seedBase, seedCount) {
    function runAgainstField(bot) {
      var agg = { duels: 0, wins: 0, draws: 0, losses: 0, profit: 0, capacityUsed: 0, ordersWon: 0 };
      roster.forEach(function (opp) {
        if (opp.id === bot.id) return;
        for (var s = 0; s < seedCount; s++) {
          var d = playDuel(String(seedBase + s), bot, opp);
          agg.duels++;
          agg.profit += d.profitX;
          if (d.winner === bot.id) agg.wins++;
          else if (d.winner === null) agg.draws++;
          else agg.losses++;
          d.legs.forEach(function (leg) {
            var mine = leg.seatA === bot.id
              ? { left: leg.capacityLeftA, won: leg.wonA }
              : { left: leg.capacityLeftB, won: leg.wonB };
            agg.capacityUsed += RULES.capacity - mine.left;
            agg.ordersWon += mine.won;
          });
        }
      });
      agg.avgProfit = agg.duels ? Math.round((agg.profit / agg.duels) * 10) / 10 : 0;
      agg.winRate = agg.duels ? Math.round((agg.wins / agg.duels) * 1000) / 10 : 0;
      agg.avgCapacityUsed = agg.duels ? Math.round((agg.capacityUsed / (agg.duels * 2)) * 10) / 10 : 0;
      return agg;
    }
    var head = { aWins: 0, bWins: 0, draws: 0, profitA: 0, profitB: 0 };
    for (var s = 0; s < seedCount; s++) {
      var d = playDuel(String(seedBase + s), botA, botB);
      head.profitA += d.profitX; head.profitB += d.profitY;
      if (d.winner === botA.id) head.aWins++;
      else if (d.winner === botB.id) head.bWins++;
      else head.draws++;
    }
    return {
      a: runAgainstField(botA), b: runAgainstField(botB),
      headToHead: head, seedBase: seedBase, seedCount: seedCount,
    };
  }

  // ---- JSON import validation (Developer page) ----------------------------
  function validateBotConfig(obj) {
    var errors = [];
    if (!obj || typeof obj !== 'object') return { ok: false, errors: ['Not a JSON object.'] };
    if (typeof obj.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,31}$/.test(obj.id))
      errors.push('id must be 2-32 chars of a-z, 0-9, hyphen.');
    if (typeof obj.name !== 'string' || !obj.name.trim() || obj.name.length > 40)
      errors.push('name must be a non-empty string up to 40 chars.');
    if (obj.version !== undefined && typeof obj.version !== 'string')
      errors.push('version must be a string.');
    var p = obj.params || {};
    var ranges = { margin: [0, 20], marginShare: [0, 1], minDensity: [0, 28], reserve: [0, 24], lateDumpAt: [0, 30] };
    Object.keys(ranges).forEach(function (k) {
      if (p[k] !== undefined && (typeof p[k] !== 'number' || p[k] < ranges[k][0] || p[k] > ranges[k][1]))
        errors.push('params.' + k + ' must be a number in [' + ranges[k][0] + ', ' + ranges[k][1] + '].');
    });
    return { ok: errors.length === 0, errors: errors };
  }

  function botConfigJson(bot) {
    return {
      id: bot.id, name: bot.name, version: bot.version, blurb: bot.blurb,
      params: bot.params || null,
      note: bot.params ? 'Parametric bot: re-importable as-is.'
        : 'Hand-written bot: params is null; see the interface docs to reimplement bid(ctx).',
    };
  }

  var api = {
    RULES: RULES, BOTS: BOTS, botById: botById,
    hashSeed: hashSeed, generateOrders: generateOrders,
    playLeg: playLeg, playDuel: playDuel,
    roundRobin: roundRobin, compareVersions: compareVersions,
    makeParametricBot: makeParametricBot,
    validateBotConfig: validateBotConfig, botConfigJson: botConfigJson,
    canonical: canonical, logHash: logHash,
  };

  root.BotArena = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
