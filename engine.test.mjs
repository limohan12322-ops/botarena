// BotArena engine tests: determinism + rules. Run: node --test engine.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const E = createRequire(import.meta.url)('./game/engine.js');
const { RULES, BOTS, botById } = E;

test('orders: 30 per leg, size 1-5, payout 8-28, seed-deterministic', () => {
  for (const seed of ['arena-1', '42', 'x', '12345']) {
    const a = E.generateOrders(seed);
    const b = E.generateOrders(seed);
    assert.deepEqual(a, b);
    assert.equal(a.length, 30);
    for (const o of a) {
      assert.ok(o.size >= 1 && o.size <= 5, `size ${o.size}`);
      assert.ok(o.payout >= 8 && o.payout <= 28, `payout ${o.payout}`);
    }
  }
  assert.notDeepEqual(E.generateOrders('a'), E.generateOrders('b'));
});

test('at least 4 deterministic bots, unique ids', () => {
  assert.ok(BOTS.length >= 4);
  assert.equal(new Set(BOTS.map((b) => b.id)).size, BOTS.length);
});

test('duel determinism: same seed+bots => identical log and hash, 50 repeats', () => {
  const x = botById('costplus-v2'), y = botById('adaptive');
  const first = E.playDuel('arena-1', x, y);
  for (let i = 0; i < 50; i++) {
    const d = E.playDuel('arena-1', x, y);
    assert.equal(d.hash, first.hash);
    assert.deepEqual(d.log, first.log);
    assert.equal(d.profitX, first.profitX);
    assert.equal(d.profitY, first.profitY);
  }
  // Different seed or swapped pairing must change the hash.
  assert.notEqual(E.playDuel('arena-2', x, y).hash, first.hash);
  assert.notEqual(E.playDuel('arena-1', y, x).hash, first.hash);
});

test('every pairing is deterministic and hash-stable', () => {
  for (const x of BOTS) for (const y of BOTS) {
    if (x.id === y.id) continue;
    const d1 = E.playDuel('seed-7', x, y);
    const d2 = E.playDuel('seed-7', x, y);
    assert.equal(d1.hash, d2.hash, `${x.id} vs ${y.id}`);
    assert.match(d1.hash, /^[0-9a-f]{16}$/);
  }
});

test('duel = same sequence twice, seats swapped', () => {
  const x = botById('sniper'), y = botById('banker');
  const d = E.playDuel('swap-check', x, y);
  assert.equal(d.legs.length, 2);
  assert.equal(d.legs[0].seatA, x.id); assert.equal(d.legs[0].seatB, y.id);
  assert.equal(d.legs[1].seatA, y.id); assert.equal(d.legs[1].seatB, x.id);
  assert.deepEqual(
    d.legs[0].rounds.map((r) => [r.size, r.payout]),
    d.legs[1].rounds.map((r) => [r.size, r.payout]),
  );
  assert.equal(d.profitX, d.legs[0].profitA + d.legs[1].profitB);
  assert.equal(d.profitY, d.legs[0].profitB + d.legs[1].profitA);
});

test('rules hold in every round of every pairing (seeds 1..10)', () => {
  for (const x of BOTS) for (const y of BOTS) {
    if (x.id >= y.id) continue;
    for (let s = 1; s <= 10; s++) {
      const d = E.playDuel(String(s), x, y);
      for (const leg of d.legs) {
        let capA = 24, capB = 24, profA = 0, profB = 0;
        for (const r of leg.rounds) {
          for (const bid of [r.bidA, r.bidB]) {
            assert.ok(Number.isInteger(bid) && bid >= 0 && bid <= r.payout);
          }
          if (r.bidA > 0) assert.ok(r.size <= capA, 'A bid beyond capacity');
          if (r.bidB > 0) assert.ok(r.size <= capB, 'B bid beyond capacity');
          // Lowest valid bid wins; tie -> Seat A.
          let expect = null;
          if (r.bidA > 0 && r.bidB > 0) expect = r.bidA <= r.bidB ? 'A' : 'B';
          else if (r.bidA > 0) expect = 'A';
          else if (r.bidB > 0) expect = 'B';
          assert.equal(r.winnerSeat, expect);
          if (expect) {
            assert.equal(r.price, expect === 'A' ? r.bidA : r.bidB);
            assert.equal(r.profitDelta, r.price - 3 * r.size);
            if (expect === 'A') { capA -= r.size; profA += r.profitDelta; }
            else { capB -= r.size; profB += r.profitDelta; }
          } else {
            assert.equal(r.price, 0); assert.equal(r.profitDelta, 0);
          }
          assert.equal(r.capacityA, capA); assert.equal(r.capacityB, capB);
          assert.equal(r.profitA, profA); assert.equal(r.profitB, profB);
          assert.ok(capA >= 0 && capB >= 0);
        }
        assert.equal(leg.profitA, profA); assert.equal(leg.profitB, profB);
      }
    }
  }
});

test('tie priority: identical bots, Seat A wins every tied round', () => {
  const twin = () => E.makeParametricBot({
    id: 'twin', name: 'Twin', params: { margin: 3 },
  });
  const d = E.playDuel('tie-seed', twin(), twin());
  let ties = 0;
  for (const leg of d.legs) {
    for (const r of leg.rounds) {
      if (r.bidA > 0 && r.bidA === r.bidB) { ties++; assert.equal(r.winnerSeat, 'A'); }
    }
  }
  assert.ok(ties > 0, 'expected some tied rounds');
  // Seat swap makes the identical-bot duel a perfect draw.
  assert.equal(d.profitX, d.profitY);
  assert.equal(d.winner, null);
});

test('invalid bids count as pass (over cap, negative, NaN, throwing bot)', () => {
  const bad = (bid) => ({ id: 'bad', name: 'Bad', version: '0', blurb: '', bid: () => bid });
  const good = botById('undercutter');
  for (const bid of [999, -5, NaN, undefined, null, 'x']) {
    const leg = E.playLeg('invalid', bad(bid), good, 1);
    for (const r of leg.rounds) assert.equal(r.bidA, 0);
  }
  const thrower = { id: 'boom', name: 'Boom', version: '0', blurb: '', bid: () => { throw new Error('x'); } };
  const leg = E.playLeg('invalid', thrower, good, 1);
  for (const r of leg.rounds) assert.equal(r.bidA, 0);
});

test('capacity: a bot that always bids cost+1 never exceeds 24', () => {
  const leg = E.playLeg('cap', botById('undercutter'), botById('undercutter'), 1);
  assert.ok(leg.capacityLeftA >= 0 && leg.capacityLeftB >= 0);
  assert.ok(24 - leg.capacityLeftA <= RULES.capacity);
});

test('round-robin: points, matrix symmetry, determinism', () => {
  const rr1 = E.roundRobin(BOTS, 1, 10);
  const rr2 = E.roundRobin(BOTS, 1, 10);
  assert.deepEqual(rr1.rows, rr2.rows);
  assert.equal(rr1.rows.length, BOTS.length);
  for (const r of rr1.rows) {
    assert.equal(r.duels, (BOTS.length - 1) * 10);
    assert.equal(r.points, r.wins * 3 + r.draws);
    assert.equal(r.wins + r.draws + r.losses, r.duels);
  }
  for (const a of BOTS) for (const b of BOTS) {
    if (a.id === b.id) continue;
    const ab = rr1.matrix[a.id][b.id], ba = rr1.matrix[b.id][a.id];
    assert.equal(ab.wins, ba.losses);
    assert.equal(ab.diff, -ba.diff);
  }
  // Sorted by points desc.
  for (let i = 1; i < rr1.rows.length; i++) {
    assert.ok(rr1.rows[i - 1].points >= rr1.rows[i].points);
  }
});

test('version comparison: same seeds for both, head-to-head adds up', () => {
  const cmp = E.compareVersions(botById('costplus-v1'), botById('costplus-v2'), BOTS, 1, 10);
  assert.equal(cmp.a.duels, cmp.b.duels);
  assert.equal(
    cmp.headToHead.aWins + cmp.headToHead.bWins + cmp.headToHead.draws, 10,
  );
  const again = E.compareVersions(botById('costplus-v1'), botById('costplus-v2'), BOTS, 1, 10);
  assert.deepEqual(cmp, again);
});

test('JSON bot config validation + import round-trip', () => {
  const cfg = {
    id: 'my-bot', name: 'My Bot', version: '1.0', blurb: 'test',
    params: { margin: 3, marginShare: 0.2, minDensity: 4, reserve: 4, lateDumpAt: 6 },
  };
  assert.equal(E.validateBotConfig(cfg).ok, true);
  assert.equal(E.validateBotConfig({ id: 'BAD ID!', name: '' }).ok, false);
  assert.equal(E.validateBotConfig({ id: 'ok-bot', name: 'Ok', params: { margin: 99 } }).ok, false);
  assert.equal(E.validateBotConfig(null).ok, false);
  const bot = E.makeParametricBot(cfg);
  const exported = E.botConfigJson(bot);
  const reimported = E.makeParametricBot(exported);
  const d1 = E.playDuel('rt', bot, botById('banker'));
  const d2 = E.playDuel('rt', reimported, botById('banker'));
  assert.equal(d1.hash, d2.hash);
});
