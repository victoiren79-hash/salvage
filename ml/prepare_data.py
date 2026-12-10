"""Build the batch-held-out tomato split for Salvage.

Reads the extracted tomato classes of AgriFreshNET and produces:
  - a manifest CSV (path, stage, group_id, split, role)
  - a summary JSON with provenance, block table, counts and a leakage audit

Why this grouping
-----------------
AgriFreshNET is a LONGITUDINAL shelf-life dataset. The class folders carry day
ranges (Fresh 1-10, Semi fresh 10-24, Rotten 24-35) and the filenames carry
capture timestamps: the same tomatoes were photographed day after day as they
aged, and every photo from one shooting day usually shows the same few tomatoes
on the same cloth. The January photos are of other tomatoes, two months later.

So a split by image, by filename family or even by calendar day would put the
same physical tomatoes in train and test, and the score would measure
recognition of individual tomatoes, not freshness. The unit held out here is
the BATCH: the January batch is the test set, the last shooting days of the
November batch are the validation set, and everything else is training data.

`aug_N_<name>` files are augmented copies of the original photo `<name>`. Fresh
has none while the other two classes have hundreds, so copies are used for
training only and never for validation or testing.

The test split is touched once: the script refuses to overwrite an existing
manifest without --force.

Usage (from the repo root, isolated mode so nothing from the data dir is imported):
  ml/.venv/Scripts/python.exe -I ml/prepare_data.py --force
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

STAGES = ("fresh", "deteriorating", "severe")
SPLITS = ("train", "val", "test")

CLASS_DIRS = {
    "Fresh Tomato(1-10)": "fresh",
    "Semi fresh Tomato(10-24)": "deteriorating",
    "Rotten Tomato(24-35)": "severe",
}

AUG_PREFIX = re.compile(r"^aug_\d+_(.+)$")
PHONE_NAME = re.compile(r"^(?:IMG|PXL|MVIMG)[_-](\d{4})(\d{2})(\d{2})[_-]\d{6}")
WHATSAPP_NAME = re.compile(r"^IMG-(\d{4})(\d{2})(\d{2})-WA\d+")

# block id, split, first day, last day. A phone photo belongs to the block whose
# range contains its capture date. Every range must be covered on purpose: a date
# outside all of them stops the script instead of being assigned silently.
BLOCKS: tuple[tuple[str, str, date, date], ...] = (
    ("nov_batch_early", "train", date(2025, 11, 2), date(2025, 11, 17)),
    ("nov_batch_train", "train", date(2025, 11, 18), date(2025, 11, 25)),
    ("nov_batch_val", "val", date(2025, 11, 26), date(2025, 12, 4)),
    ("jan_batch_test", "test", date(2026, 1, 20), date(2026, 1, 28)),
)
WHATSAPP_BLOCK = "whatsapp_{day}"
UNDATED_BLOCK = "undated"

DATASET_DOI = "10.17632/42m5tb7yv9.1"
DATASET_CITATION = (
    "Risdin, F.; Salauddin, H.; Tufa, T. A.; Hossain, M. J. (2026), "
    "AgriFreshNET Freshness and Shelf-Life Image Dataset, Mendeley Data, V1, "
    "doi: 10.17632/42m5tb7yv9.1. Licence: CC BY 4.0."
)
EXPECTED_ZIP_SHA256 = "6607a48bf2817f9dfc8d4a1c32ce663c1d8308b4b1251e9bf65f074fcac53f11"

AUDIT_THRESHOLDS = (0, 2, 4, 6)


@dataclass(frozen=True)
class Photo:
    path: str
    stage: str
    filename: str
    base: str
    """The original photo's filename, with any `aug_N_` prefix removed."""
    is_copy: bool


def base_name(filename: str) -> str:
    match = AUG_PREFIX.match(filename)
    return match.group(1) if match else filename


def capture_day(base: str) -> tuple[str, date | None]:
    """('phone' | 'whatsapp' | 'undated', capture day if known)."""
    match = PHONE_NAME.match(base)
    if match:
        return "phone", date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
    match = WHATSAPP_NAME.match(base)
    if match:
        return "whatsapp", date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
    return "undated", None


def block_for(base: str) -> str:
    source, day = capture_day(base)
    if source == "phone":
        assert day is not None
        for block_id, _, first, last in BLOCKS:
            if first <= day <= last:
                return block_id
        raise SystemExit(
            f"{base}: capture day {day} is outside every known batch range. "
            "Add it to BLOCKS on purpose before rebuilding the split."
        )
    if source == "whatsapp":
        assert day is not None
        return WHATSAPP_BLOCK.format(day=day.isoformat())
    return UNDATED_BLOCK


def collect_images(raw: Path) -> list[Photo]:
    images: list[Photo] = []
    for class_dir, stage in CLASS_DIRS.items():
        folder = raw / class_dir
        if not folder.is_dir():
            raise SystemExit(f"missing class folder: {folder}")
        for path in sorted(folder.iterdir()):
            if path.is_file() and path.suffix.lower() in (".jpg", ".jpeg"):
                images.append(
                    Photo(
                        path=path.relative_to(raw).as_posix(),
                        stage=stage,
                        filename=path.name,
                        base=base_name(path.name),
                        is_copy=path.name != base_name(path.name),
                    )
                )
    if not images:
        raise SystemExit(f"no jpg images found under {raw}")
    return images


def split_of_block() -> dict[str, str]:
    mapping = {block_id: split for block_id, split, _, _ in BLOCKS}
    mapping[UNDATED_BLOCK] = "train"
    return mapping


def assign(images: list[Photo]) -> list[dict[str, str]]:
    """One row per image. Copies inherit the block and split of their original.

    A copy is a transformed view of its original, so it must never land in a
    different split: that would train on a perturbed test photo. Val and test
    copies are therefore present in the manifest but excluded from both
    training and evaluation downstream (the `role` column drives the filter),
    which also keeps evaluation original-only: fresh has no copies.
    """
    by_original = {(image.stage, image.base): image for image in images if not image.is_copy}
    block_split = split_of_block()
    rows: list[dict[str, str]] = []
    for image in images:
        original = by_original.get((image.stage, image.base))
        if original is None:
            raise SystemExit(f"{image.path}: augmented copy with no original photo in the same class")
        # The copy takes the block of its original photo, never a guess from
        # its own filename.
        block = block_for(original.base)
        split = block_split.get(block, "train") if block.startswith("whatsapp_") else block_split[block]
        rows.append(
            {
                "path": image.path,
                "stage": image.stage,
                "group_id": block,
                "split": split,
                "role": "aug_copy" if image.is_copy else "original",
            }
        )
    return sorted(rows, key=lambda row: (row["path"]))


def phashes(images: list[Photo], raw: Path) -> Any:
    """64-bit perceptual hash per image, as a boolean matrix (n, 64)."""
    import imagehash
    import numpy as np
    from PIL import Image

    bits = []
    for image in images:
        with Image.open(raw / image.path) as handle:
            bits.append(imagehash.phash(handle).hash.flatten())
    return np.array(bits, dtype=bool)


def leakage_audit(images: list[Photo], rows: list[dict[str, str]], raw: Path) -> dict[str, Any]:
    """Near-duplicates ACROSS splits, measured rather than assumed.

    Only originals count: copies are training data that inherit their
    original's split. For each pair of splits this reports how many
    original-to-original pairs are within a few perceptual-hash bits, and how
    far the nearest training original is from each validation or test original.
    """
    import numpy as np

    hashes = phashes(images, raw)
    split_of = {row["path"]: row["split"] for row in rows}
    role_of = {row["path"]: row["role"] for row in rows}
    splits = np.array([split_of[image.path] for image in images])
    is_copy = np.array([role_of[image.path] == "aug_copy" for image in images])

    n = len(images)
    distance = np.zeros((n, n), dtype=np.int16)
    for start in range(0, n, 256):
        block = hashes[start:start + 256]
        distance[start:start + 256] = 64 - (block[:, None, :] == hashes[None, :, :]).sum(axis=2)

    audit: dict[str, Any] = {}
    for a, b in (("train", "val"), ("train", "test")):
        from_a = np.where((splits == a) & ~is_copy)[0]
        from_b = np.where((splits == b) & ~is_copy)[0]
        sub = distance[np.ix_(from_b, from_a)]  # rows: b originals, cols: a originals
        nearest = sub.min(axis=1)
        audit[f"{b}_originals_against_{a}_originals"] = {
            "pairs_compared": int(sub.size),
            **{f"pairs_within_{t}_bits": int((sub <= t).sum()) for t in AUDIT_THRESHOLDS},
            "nearest_distance_percentiles": {
                f"p{p}": float(np.percentile(nearest, p)) for p in (0, 5, 25, 50, 75, 100)
            },
        }
    return audit


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the batch-held-out tomato split.")
    parser.add_argument("--raw", type=Path, default=Path("data/raw/agrifreshnet/extracted"))
    parser.add_argument("--zip", type=Path, default=Path("data/raw/agrifreshnet/Processed Data.zip"))
    parser.add_argument("--out", type=Path, default=Path("ml/artifacts/tomato_split_manifest.csv"))
    parser.add_argument("--summary", type=Path, default=Path("ml/artifacts/tomato_split_summary.json"))
    parser.add_argument("--force", action="store_true", help="overwrite an existing manifest")
    args = parser.parse_args()

    for target in (args.out, args.summary):
        if target.exists() and not args.force:
            raise SystemExit(
                f"{target} already exists. The test split is frozen; it is touched once. "
                "Pass --force only if you intend to rebuild the split, and record why."
            )

    images = collect_images(args.raw)
    rows = assign(images)

    # Integrity checks before writing anything.
    paths = [row["path"] for row in rows]
    if len(set(paths)) != len(paths):
        raise SystemExit("duplicate paths in the manifest")
    by_original = {(image.stage, image.base): image for image in images if not image.is_copy}
    for row in rows:
        if row["role"] == "aug_copy":
            original = by_original[(row["stage"], base_name(Path(row["path"]).name))]
            original_split = next(r["split"] for r in rows if r["path"] == original.path)
            if row["split"] != original_split:
                raise SystemExit(f"{row['path']} is not in the same split as its original")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.summary.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["path", "stage", "group_id", "split", "role"], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)

    def count(rows_: list[dict[str, str]]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for split in SPLITS:
            in_split = [row for row in rows_ if row["split"] == split]
            out[split] = {
                "images": len(in_split),
                "by_stage": {stage: sum(1 for row in in_split if row["stage"] == stage) for stage in STAGES},
                "blocks": dict(sorted(Counter(row["group_id"] for row in in_split).items())),
            }
        return out

    originals = [row for row in rows if row["role"] == "original"]
    copies = [row for row in rows if row["role"] == "aug_copy"]

    zip_hash = sha256_of(args.zip) if args.zip.exists() else None
    if zip_hash is not None and zip_hash != EXPECTED_ZIP_SHA256:
        raise SystemExit(f"zip sha256 {zip_hash} does not match the verified {EXPECTED_ZIP_SHA256}")

    import imagehash
    import numpy
    import PIL

    summary = {
        "dataset": {
            "name": "AgriFreshNET Freshness and Shelf-Life Image Dataset (tomato subset)",
            "doi": DATASET_DOI,
            "citation": DATASET_CITATION,
            "zip_sha256": zip_hash,
        },
        "grouping": {
            "unit": "batch (a set of tomatoes photographed over consecutive days)",
            "why": (
                "Longitudinal dataset: the same tomatoes recur across days and across classes "
                "(fresh on one day, deteriorating later). Holding out by image, filename family "
                "or day would put the same tomatoes in train and test."
            ),
            "blocks": [
                {"block": block_id, "split": split, "first_day": first.isoformat(), "last_day": last.isoformat()}
                for block_id, split, first, last in BLOCKS
            ]
            + [
                {"block": "whatsapp_<day>", "split": "train", "note": "WhatsApp photos, severe only"},
                {"block": "undated", "split": "train", "note": "no capture date in the filename; never evaluated on"},
            ],
            "aug_copies": (
                "aug_N_<name> copies inherit their original's block and split (a copy in a "
                "different split would train on a perturbed test photo). Downstream, copies "
                "are used for training only: val/test copies are excluded from both training "
                "and evaluation via the role column, so evaluation is original-only (fresh "
                "has no copies at all)"
            ),
        },
        "images_total": len(rows),
        "known_quirks": [
            "One val original (IMG_20251201_184323919, a Dec-1 evening re-shoot) is a "
            "perceptual duplicate of a Nov-19 train original; val is used for calibration "
            "and thresholds, never for headline claims. The test batch has no pair within "
            "4 bits of any train original (nearest 6).",
            "The test batch is severe-heavy (100 of 154 originals) with 21 fresh originals: "
            "report per-class metrics, do not quote a single accuracy number.",
        ],
        "originals": {"images": len(originals), "per_split": count(originals)},
        "aug_copies": {"images": len(copies), "per_split": count(copies)},
        "leakage_audit": leakage_audit(images, rows, args.raw),
        "library_versions": {
            "python": sys.version.split()[0],
            "pillow": PIL.__version__,
            "imagehash": getattr(imagehash, "__version__", "unknown"),
            "numpy": numpy.__version__,
        },
    }
    with args.summary.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(summary, handle, indent=2, ensure_ascii=False)
        handle.write("\n")

    for label, subset in (("originals", originals), ("aug copies (train only)", copies)):
        print(f"{label}: {len(subset)}")
        for split in SPLITS:
            by_stage = Counter(row["stage"] for row in subset if row["split"] == split)
            print(f"  {split:>5}: {sum(by_stage.values()):>4}  {dict(sorted(by_stage.items()))}")


if __name__ == "__main__":
    main()
