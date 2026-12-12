import { describe, it, expect } from 'vitest';
import { Candle, detectSwings, detectLatestSwing } from './swing';

function candle(
  open: number,
  high: number,
  low: number,
  close: number,
  timestamp: number,
): Candle {
  return { open, high, low, close, timestamp };
}

describe('detectSwings', () => {
  it('returns empty array for fewer than 3 candles', () => {
    expect(detectSwings([])).toEqual([]);
    expect(detectSwings([candle(1, 2, 0, 1, 1)])).toEqual([]);
    expect(
      detectSwings([
        candle(1, 2, 0, 1, 1),
        candle(1, 3, 0, 2, 2),
      ]),
    ).toEqual([]);
  });

  it('detects a swing high at the middle candle', () => {
    const candles = [
      candle(100, 101, 99, 100, 1),
      candle(100, 105, 99, 104, 2), // high = 105 > 101 and > 102
      candle(104, 102, 100, 101, 3),
    ];
    const swings = detectSwings(candles);
    expect(swings).toEqual([
      { type: 'high', candleIndex: 1, price: 105, confirmed: true },
    ]);
  });

  it('detects a swing low at the middle candle', () => {
    const candles = [
      candle(100, 101, 99, 100, 1),
      candle(100, 101, 95, 96, 2), // low = 95 < 99 and < 97
      candle(96, 100, 97, 99, 3),
    ];
    const swings = detectSwings(candles);
    expect(swings).toEqual([
      { type: 'low', candleIndex: 1, price: 95, confirmed: true },
    ]);
  });

  it('detects no swing when middle candle does not exceed both neighbors', () => {
    const candles = [
      candle(100, 105, 99, 100, 1),
      candle(100, 103, 99, 102, 2), // high 103 not > 105
      candle(102, 104, 100, 103, 3),
    ];
    expect(detectSwings(candles)).toEqual([]);
  });

  it('detects multiple swings across a longer history', () => {
    const candles = [
      candle(100, 101, 99, 100, 1),
      candle(100, 105, 99, 104, 2), // swing high at idx 1 (high 105 > 101 and > 102)
      candle(104, 102, 98, 100, 3),  // confirms swing high at idx 1
      candle(100, 101, 94, 98, 4),  // swing low at idx 3 (low 94 < 98 and < 96)
      candle(98, 102, 96, 100, 5),
    ];
    const swings = detectSwings(candles);
    expect(swings).toEqual([
      { type: 'high', candleIndex: 1, price: 105, confirmed: true },
      { type: 'low', candleIndex: 3, price: 94, confirmed: true },
    ]);
  });

  it('does not treat the last candle as a swing (needs next candle to close)', () => {
    const candles = [
      candle(100, 101, 99, 100, 1),
      candle(100, 105, 99, 104, 2),
      candle(104, 108, 100, 107, 3), // high 108 > 105 but no next candle to confirm
    ];
    // Candle idx 2 cannot be a swing because there's no candle after it.
    expect(detectSwings(candles)).toEqual([]);
  });

  it('uses strict inequalities (equal highs/lows are not swings)', () => {
    const candles = [
      candle(100, 105, 99, 100, 1),
      candle(100, 105, 99, 104, 2), // high 105 == prev high 105, not >
      candle(104, 102, 100, 101, 3),
    ];
    expect(detectSwings(candles)).toEqual([]);
  });
});

describe('detectLatestSwing', () => {
  it('returns null for fewer than 3 candles (not usable before candle 3 closes)', () => {
    expect(detectLatestSwing([])).toBeNull();
    expect(detectLatestSwing([candle(1, 2, 0, 1, 1)])).toBeNull();
    expect(
      detectLatestSwing([
        candle(1, 2, 0, 1, 1),
        candle(1, 3, 0, 2, 2),
      ]),
    ).toBeNull();
  });

  it('detects a swing high on the second-to-last candle after candle 3 closes', () => {
    const candles = [
      candle(100, 101, 99, 100, 1),
      candle(100, 105, 99, 104, 2),
      candle(104, 102, 100, 101, 3),
    ];
    const swing = detectLatestSwing(candles);
    expect(swing).toEqual({
      type: 'high',
      candleIndex: 1,
      price: 105,
      confirmed: true,
    });
  });

  it('detects a swing low on the second-to-last candle after candle 3 closes', () => {
    const candles = [
      candle(100, 101, 99, 100, 1),
      candle(100, 101, 95, 96, 2),
      candle(96, 100, 97, 99, 3),
    ];
    const swing = detectLatestSwing(candles);
    expect(swing).toEqual({
      type: 'low',
      candleIndex: 1,
      price: 95,
      confirmed: true,
    });
  });

  it('returns null when no swing on the second-to-last candle', () => {
    const candles = [
      candle(100, 105, 99, 100, 1),
      candle(100, 103, 99, 102, 2),
      candle(102, 104, 100, 103, 3),
    ];
    expect(detectLatestSwing(candles)).toBeNull();
  });

  it('always returns confirmed: true (only confirmed swings are usable)', () => {
    const candles = [
      candle(100, 101, 99, 100, 1),
      candle(100, 105, 99, 104, 2),
      candle(104, 102, 100, 101, 3),
    ];
    const swing = detectLatestSwing(candles);
    expect(swing?.confirmed).toBe(true);
  });
});
