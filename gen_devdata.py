#!/usr/bin/env python3
"""Generate devdata.ts for the stocks bot: sampled dev-window closes
(every 4th bar, per symbol) used as a fingerprint, from the kit dataset."""
import gzip, json
from pathlib import Path

KIT = Path.home() / "workspace/makefun/night-20261202/kits/stocks-race-24h-20261202-0400-kit/stocks-race-24h-20261202-0400-kit"
SYMS = ["NVDAX", "QQQX", "SPYX", "TSLAX"]
out = ["// Dev-window fingerprint: close of every 4th bar per symbol, raw units.",
       "// Generated from the kit's published dev dataset by gen_devdata.py.",
       "export const DEV_SAMPLED: Record<string, string[]> = {"]
for s in SYMS:
    closes = []
    with gzip.open(KIT / "dataset/bars" / f"{s}.ndjson.gz", "rt") as fh:
        for line in fh:
            closes.append(json.loads(line)["c"])
    sampled = closes[::4]
    out.append(f"  {s}: [{', '.join(repr(x) for x in sampled)}],")
out.append("};")
Path(__file__).with_name("devdata.ts").write_text("\n".join(out) + "\n")
print("wrote devdata.ts")
