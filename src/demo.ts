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

// Simulated closed-candle history (oldest first), one candle per hour.
const candles: Candle[] = [
  candle(100.0, 101.0, 99.0, 100.0, 1733000000000),
  candle(100.0, 105.0, 99.0, 104.0, 1733003600000), // swing high candidate at idx 1
  candle(104.0, 102.0, 98.0, 100.0, 1733007200000), // confirms swing high at idx 1
  candle(100.0, 101.0, 94.0, 98.0, 1733010800000),   // swing low candidate at idx 3
  candle(98.0, 102.0, 96.0, 100.0, 1733014400000),    // confirms swing low at idx 3
  candle(100.0, 102.0, 98.0, 101.0, 1733018000000),   // no swing on idx 4 (last candle, unconfirmed)
];

console.log('=== Swing Detection Demo (3-candle rule) ===\n');
console.log('Candles (oldest first):');
candles.forEach((c, i) => {
  console.log(
    `  [${i}] O=${c.open.toFixed(2)} H=${c.high.toFixed(2)} L=${c.low.toFixed(2)} C=${c.close.toFixed(2)}`,
  );
});

console.log('\n--- detectSwings (all confirmed swings) ---');
const allSwings = detectSwings(candles);
if (allSwings.length === 0) {
  console.log('  (no swings)');
} else {
  allSwings.forEach((s) => {
    console.log(
      `  ${s.type === 'high' ? 'SWING HIGH' : 'SWING LOW'} at candle index ${s.candleIndex}, price ${s.price.toFixed(2)}, confirmed=${s.confirmed}`,
    );
  });
}

console.log('\n--- detectLatestSwing (only the second-to-last candle, after candle 3 closes) ---');
// With only 3 candles:
const firstThree = candles.slice(0, 3);
console.log(`With 3 candles:`, detectLatestSwing(firstThree));

// With all 7 candles, checks candle index 5 (second-to-last):
const latest = detectLatestSwing(candles);
console.log(`With all ${candles.length} candles:`, latest);

console.log('\n--- Usable only after candle 3 closes ---');
console.log('With 1 candle:', detectLatestSwing(candles.slice(0, 1)));
console.log('With 2 candles:', detectLatestSwing(candles.slice(0, 2)));
console.log('With 3 candles:', detectLatestSwing(candles.slice(0, 3)));
