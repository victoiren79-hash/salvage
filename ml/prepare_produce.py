"""Build the produce-held-out manifest for the condition model.

The first model was tomato-only. A tomato classifier labels a red apple or a
green avocado from the wrong visual vocabulary, so the replacement is trained on
several produce types and their decay stages:

    fresh ............ saleable, including unripe fruit
    deteriorating .... overripe, softening, early decay
    severe ........... rotten, mouldy, or unfit to sell

Sources
-------
* AgriFreshNET tomato subset (CC BY 4.0), split by batch as before.
* Fruit Ripeness crops for apple and banana (CC BY 4.0, Roboflow
  "Fruit Ripeness" by Muhammad's Workspace, derived by Carlosmg23 on Hugging
  Face). The derived dataset already splits by photographic session.
* Strawberry/avocado ripeness (CC BY 4.0, Kamat et al., Data in Brief 2025),
  shipped as bounding boxes; this script crops each box and holds out whole
  source photos so two boxes from one photo never land on both sides.

The manifest is `ml/artifacts/produce_manifest.csv` with columns
`path,produce,stage,split,source`. Paths are relative to the repository root.

Run from the repo root:
    .venv/Scripts/python.exe -m ml.prepare_produce --force
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[1]
TOMATO_MANIFEST = REPO_ROOT / "ml" / "artifacts" / "tomato_split_manifest.csv"
TOMATO_RAW = REPO_ROOT / "data" / "raw" / "agrifreshnet" / "extracted"
RIPENESS_ROOT = REPO_ROOT / "data" / "external" / "fruit_ripeness" / "extracted" / "fruit-ripeness-12clases"
AVOCADO_ROOT = REPO_ROOT / "data" / "external" / "avocado_strawberry"
AVOCADO_CROPS = AVOCADO_ROOT / "crops"
OUT = REPO_ROOT / "ml" / "artifacts" / "produce_manifest.csv"
SUMMARY = REPO_ROOT / "ml" / "artifacts" / "produce_manifest_summary.json"

STAGES = ("fresh", "deteriorating", "severe")
SPLITS = ("train", "val", "test")

# The 12-class source uses four ripeness levels per fruit. Unripe fruit is still
# saleable, so it belongs with fresh; overripe is early decay; rotten is severe.
RIPENESS_STAGE = {
    "Unripe": "fresh",
    "Ripe": "fresh",
    "Overripe": "deteriorating",
    "Rotten": "severe",
}
RIPENESS_PRODUCE = {"Apple": "apple", "Banana": "banana"}

# Strawberry/avocado boxes: 0-3 strawberry, 4-7 avocado. Within each fruit the
# four categories run unripe, ripe, overripe, rotten.
AVOCADO_PRODUCE = {0: "strawberry", 1: "strawberry", 2: "strawberry", 3: "strawberry",
                   4: "avocado", 5: "avocado", 6: "avocado", 7: "avocado"}
AVOCADO_STAGE = {0: "fresh", 1: "fresh", 2: "deteriorating", 3: "severe",
                 4: "fresh", 5: "fresh", 6: "deteriorating", 7: "severe"}

# Extra produce types are training-only. They add general decay cues (colour
# shift, wrinkles, mould) without pretending to be one of the advertised five.
EXTRA_PRODUCE = {
    "Fresh Orange(1-9)": ("orange", "fresh"),
    "Semi fresh Orange(9-20)": ("orange", "deteriorating"),
    "Rotten Orange(20-35)": ("orange", "severe"),
    "Fresh Papaya(1-4)": ("papaya", "fresh"),
    "Semi Fresh Papaya(4-7)": ("papaya", "deteriorating"),
    "Rotten Papaya(7-12)": ("papaya", "severe"),
    "Fresh pineapple(1-15)": ("pineapple", "fresh"),
    "Semi fresh Pineapple (15-25)": ("pineapple", "deteriorating"),
    "Rotten Pineapple(25-35)": ("pineapple", "severe"),
    "Fresh Cucumber(1-6)": ("cucumber", "fresh"),
    "Semi Fresh Cucumber(6-12)": ("cucumber", "deteriorating"),
    "Rotten Cucumber(12-20)": ("cucumber", "severe"),
}

TRAIN_CAP_PER_CLASS = 450
EVAL_CAP_PER_CLASS = 120
EXTRA_CAP_PER_CLASS = 40


def _stable_order(paths: list[str]) -> list[str]:
    """Deterministic order, so a rerun caps the same rows on every machine."""
    return sorted(paths, key=lambda p: hashlib.sha1(p.encode("utf-8")).hexdigest())


def _cap(rows: list[dict[str, str]], cap: int) -> list[dict[str, str]]:
    grouped: dict[tuple[str, str, str], list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        grouped[(row["split"], row["produce"], row["stage"])].append(row)
    kept: list[dict[str, str]] = []
    for group in grouped.values():
        ordered = sorted(group, key=lambda r: hashlib.sha1(r["path"].encode("utf-8")).hexdigest())
        kept.extend(ordered[:cap])
    return kept


def tomato_rows() -> list[dict[str, str]]:
    if not TOMATO_MANIFEST.exists():
        raise SystemExit(f"missing {TOMATO_MANIFEST}; run ml/prepare_data.py first")
    rows = []
    with TOMATO_MANIFEST.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            # Augmented copies are tomato-only and add little next to the other
            # produce. Keep the originals so the evaluation stays comparable.
            if row["role"] != "original":
                continue
            rows.append(
                {
                    "path": (TOMATO_RAW / row["path"]).relative_to(REPO_ROOT).as_posix(),
                    "produce": "tomato",
                    "stage": row["stage"],
                    "split": row["split"],
                    "source": f"agrifreshnet:{row['group_id']}",
                }
            )
    return rows


def ripeness_rows() -> list[dict[str, str]]:
    labels = RIPENESS_ROOT / "labels.csv"
    if not labels.exists():
        raise SystemExit(
            f"missing {labels}; download the Fruit Ripeness crops (see README data credit)"
        )
    rows = []
    with labels.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            produce = RIPENESS_PRODUCE.get(row["fruta"])
            stage = RIPENESS_STAGE.get(row["estado"])
            if produce is None or stage is None:
                continue
            rows.append(
                {
                    "path": (RIPENESS_ROOT / row["recorte"]).relative_to(REPO_ROOT).as_posix(),
                    "produce": produce,
                    "stage": stage,
                    "split": {"valid": "val", "test": "test"}.get(row["split"], "train"),
                    "source": f"ripeness:{row['group_id']}",
                }
            )
    return rows


def extract_avocado_crops() -> None:
    """Crop each bounding box once. The parquet files are the downloaded source."""
    parquet_files = sorted(AVOCADO_ROOT.glob("*.parquet"))
    if not parquet_files:
        if AVOCADO_CROPS.exists():
            return
        raise SystemExit(
            "missing avocado/strawberry parquet files under data/external/avocado_strawberry"
        )
    try:
        import pyarrow.parquet as pq
    except ImportError as exc:
        raise SystemExit("pyarrow is required to extract the avocado/strawberry boxes") from exc

    AVOCADO_CROPS.mkdir(parents=True, exist_ok=True)
    for parquet in parquet_files:
        table = pq.read_table(parquet, columns=["image", "objects"])
        for row in table.to_pylist():
            image = Image.open(io.BytesIO(row["image"]["bytes"])).convert("RGB")
            width, height = image.size
            stem = Path(row["image"]["path"]).stem
            for index, (box, category) in enumerate(
                zip(row["objects"]["bbox"], row["objects"]["categories"], strict=True)
            ):
                x, y, box_width, box_height = box
                left = max(0, int(x))
                top = max(0, int(y))
                right = min(width, int(x + box_width))
                bottom = min(height, int(y + box_height))
                if right - left < 8 or bottom - top < 8:
                    continue
                folder = AVOCADO_CROPS / f"cat{category}"
                folder.mkdir(exist_ok=True)
                image.crop((left, top, right, bottom)).save(
                    folder / f"{stem}__{index}.jpg", quality=92
                )



def avocado_rows() -> list[dict[str, str]]:
    rows = []
    for category in range(8):
        folder = AVOCADO_CROPS / f"cat{category}"
        if not folder.exists():
            continue
        for path in sorted(folder.glob("*.jpg")):
            source = path.name.split("__", 1)[0]
            # Whole source photos stay in one split. The hash is stable across
            # machines, and 70/15/15 is close enough for this small set.
            bucket = int(hashlib.sha1(source.encode("utf-8")).hexdigest()[:8], 16) % 100
            split = "train" if bucket < 70 else "val" if bucket < 85 else "test"
            rows.append(
                {
                    "path": path.relative_to(REPO_ROOT).as_posix(),
                    "produce": AVOCADO_PRODUCE[category],
                    "stage": AVOCADO_STAGE[category],
                    "split": split,
                    "source": f"avocado_strawberry:{source}",
                }
            )
    return rows


def extra_rows() -> list[dict[str, str]]:
    raw = REPO_ROOT / "data" / "raw" / "agrifreshnet" / "all" / "Processed Data"
    rows = []
    for folder_name, (produce, stage) in EXTRA_PRODUCE.items():
        folder = raw / folder_name
        if not folder.is_dir():
            continue
        files = sorted(p for p in folder.iterdir() if p.suffix.lower() in (".jpg", ".jpeg"))
        # Keep this small; these rows are a regulariser, not a claim of support.
        files = sorted(files, key=lambda p: hashlib.sha1(p.name.encode("utf-8")).hexdigest())[
            :EXTRA_CAP_PER_CLASS
        ]
        for path in files:
            rows.append(
                {
                    "path": path.relative_to(REPO_ROOT).as_posix(),
                    "produce": produce,
                    "stage": stage,
                    "split": "train",
                    "source": f"agrifreshnet-extra:{folder_name}",
                }
            )
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true", help="overwrite an existing manifest")
    args = parser.parse_args()
    if OUT.exists() and not args.force:
        raise SystemExit(f"{OUT} already exists; pass --force to rebuild it")

    extract_avocado_crops()
    rows = tomato_rows() + ripeness_rows() + avocado_rows() + extra_rows()

    capped = []
    for split in SPLITS:
        if split == "train":
            subset = [
                row
                for row in rows
                if row["split"] == "train" and not row["source"].startswith("agrifreshnet-extra:")
            ]
        else:
            subset = [row for row in rows if row["split"] == split]
        cap = TRAIN_CAP_PER_CLASS if split == "train" else EVAL_CAP_PER_CLASS
        capped.extend(_cap(subset, cap))
    capped.extend(row for row in rows if row["source"].startswith("agrifreshnet-extra:"))

    # Drop duplicates and write deterministically.
    unique = {row["path"]: row for row in capped}
    rows = sorted(unique.values(), key=lambda r: (r["split"], r["produce"], r["stage"], r["path"]))

    missing = [row["path"] for row in rows if not (REPO_ROOT / row["path"]).exists()]
    if missing:
        raise SystemExit(f"{len(missing)} manifest paths do not exist, first: {missing[0]}")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=["path", "produce", "stage", "split", "source"])
        writer.writeheader()
        writer.writerows(rows)

    counts = Counter((row["split"], row["produce"], row["stage"]) for row in rows)
    summary = {
        "rows": len(rows),
        "counts": [
            {"split": split, "produce": produce, "stage": stage, "n": n}
            for (split, produce, stage), n in sorted(counts.items())
        ],
        "produce": sorted(
            {row["produce"] for row in rows if not row["source"].startswith("agrifreshnet-extra:")}
        ),
        "sources": {
            "agrifreshnet": "CC BY 4.0, doi:10.17632/42m5tb7yv9.1",
            "fruit_ripeness": "CC BY 4.0, Roboflow Fruit Ripeness by Muhammad's Workspace; derived by Carlosmg23",
            "avocado_strawberry": "CC BY 4.0, Kamat et al., Data in Brief 60 (2025) 111663",
        },
        "caps": {
            "train_per_produce_stage": TRAIN_CAP_PER_CLASS,
            "eval_per_produce_stage": EVAL_CAP_PER_CLASS,
            "extra_train_per_stage": EXTRA_CAP_PER_CLASS,
        },
    }
    SUMMARY.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {OUT} ({len(rows)} rows)")
    for key, n in sorted(counts.items()):
        print(f"  {key[0]:5} {key[1]:10} {key[2]:13} {n}")


if __name__ == "__main__":
    main()
