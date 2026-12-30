#!/usr/bin/env python3
"""Write the cleaned rent listings that feed the station rent counts."""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from rent_model import BEDS, LISTING_RADIUS_KM, TARGET_MONTH, load_combined_listings, prepare_listings

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data" / "london" / "rent-listings.json"
SIZES = ["room", "oneBed", "twoBed", "threeBed", "fourBed"]
PRECISIONS = ["point", "postcode", "outcode"]


def main() -> None:
    payload = load_combined_listings()
    cleaned = prepare_listings(payload)
    sources = sorted({row["sourceId"] for row in cleaned})
    source_index = {name: index for index, name in enumerate(sources)}
    size_index = {name: index for index, name in enumerate(SIZES)}
    precision_index = {name: index for index, name in enumerate(PRECISIONS)}
    rows = []
    for row in cleaned:
        precision = row.get("precision") or "outcode"
        if precision not in precision_index:
            precision = "outcode"
        rows.append(
            [
                round(float(row["lat"]), 6),
                round(float(row["lon"]), 6),
                size_index[row["homeSize"]],
                int(row["bedrooms"]),
                round(float(row["rentAdjusted"]), 2),
                round(float(row["rent"]), 2),
                row.get("month") or "",
                source_index[row["sourceId"]],
                precision_index[precision],
                row.get("outcode") or "",
            ]
        )
    bundle = {
        "schemaVersion": 1,
        "builtAt": payload.get("builtAt"),
        "targetMonth": TARGET_MONTH,
        "radiusKm": LISTING_RADIUS_KM,
        "beds": BEDS,
        "sizes": SIZES,
        "precisions": PRECISIONS,
        "sources": sources,
        "fields": [
            "lat",
            "lon",
            "size",
            "bedrooms",
            "rentAdjusted",
            "rent",
            "month",
            "source",
            "precision",
            "outcode",
        ],
        "listings": rows,
        "counts": {
            "raw": len(payload["listings"]),
            "kept": len(rows),
            "point": sum(1 for row in cleaned if row.get("precision") == "point"),
            "postcode": sum(1 for row in cleaned if row.get("precision") == "postcode"),
            "outcode": sum(1 for row in cleaned if row.get("precision") == "outcode"),
        },
    }
    OUT.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT} ({OUT.stat().st_size} bytes)")
    print("counts", bundle["counts"])
    print("precision", Counter(row[8] for row in rows))


if __name__ == "__main__":
    main()
