#!/usr/bin/env python3
"""
Convert HistData XAUUSD M1 CSV to 5-minute bars.

Input format (semicolon-separated, no header):
    YYYYMMDD HHMMSS;open;high;low;close;volume

Timezone: HistData uses fixed EST (UTC-5, no daylight saving).
All timestamps are shifted +5 hours to UTC.

Aggregation (clock-aligned 5m buckets, never across day boundaries):
    open  = first M1 bar's open in the bucket
    high  = max of highs in the bucket
    low   = min of lows in the bucket
    close = last M1 bar's close in the bucket
    volume= sum (always 0 in HistData source)

Output: server/data/XAUUSD_M5_2025.csv  (same semicolon format, UTC times)
"""

import csv
import os
from datetime import datetime, timedelta

INPUT = "/workspace/aurisor-street/attachments/34535c4f-de77-4835-84ea-2fa1d3e553db/DAT_ASCII_XAUUSD_M1_2025.csv"
OUTPUT = "/workspace/aurisor-street/server/data/XAUUSD_M5_2025.csv"

EST_TO_UTC = timedelta(hours=5)  # HistData fixed EST = UTC-5, no DST


def parse_m1_line(line):
    """Parse 'YYYYMMDD HHMMSS;open;high;low;close;volume' → dict or None."""
    parts = line.strip().split(";")
    if len(parts) < 5:
        return None
    dt_str = parts[0].strip()
    try:
        naive = datetime.strptime(dt_str, "%Y%m%d %H%M%S")
    except ValueError:
        return None
    utc_time = naive + EST_TO_UTC
    return {
        "time": utc_time,
        "open": float(parts[1]),
        "high": float(parts[2]),
        "low": float(parts[3]),
        "close": float(parts[4]),
    }


def main():
    os.makedirs(os.path.dirname(OUTPUT), exist_ok=True)

    buckets = {}  # key = UTC datetime floored to 5m -> list of candles
    m1_count = 0
    skipped = 0

    with open(INPUT, "r") as f:
        for line in f:
            candle = parse_m1_line(line)
            if candle is None:
                skipped += 1
                continue
            m1_count += 1
            # Floor to 5-minute bucket (clock-aligned, UTC)
            bucket_key = candle["time"].replace(
                minute=(candle["time"].minute // 5) * 5,
                second=0,
                microsecond=0,
            )
            buckets.setdefault(bucket_key, []).append(candle)

    # Emit 5m bars sorted by time
    with open(OUTPUT, "w", newline="") as f:
        writer = csv.writer(f, delimiter=";")
        for bucket_time in sorted(buckets.keys()):
            group = buckets[bucket_time]
            o = group[0]["open"]
            h = max(g["high"] for g in group)
            l = min(g["low"] for g in group)
            c = group[-1]["close"]
            v = 0
            writer.writerow(
                [
                    bucket_time.strftime("%Y%m%d %H%M%S"),
                    f"{o:.6f}",
                    f"{h:.6f}",
                    f"{l:.6f}",
                    f"{c:.6f}",
                    f"{v}",
                ]
            )

    print(f"M1 rows read: {m1_count} (skipped {skipped})")
    print(f"5m bars written: {len(buckets)}")
    first = min(buckets.keys())
    last = max(buckets.keys())
    print(f"First 5m bar (UTC): {first.strftime('%Y-%m-%d %H:%M:%S')}")
    print(f"Last 5m bar (UTC):  {last.strftime('%Y-%m-%d %H:%M:%S')}")
    print(f"Output: {OUTPUT}")


if __name__ == "__main__":
    main()
