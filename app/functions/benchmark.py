"""Benchmark MiewID on a labelled CSV before choosing production thresholds.

CSV columns: image_path,fish_id,species. Run from the functions directory:
  python benchmark.py benchmark.csv
"""

from __future__ import annotations

import csv
import sys
from collections import defaultdict

import numpy as np

from fish_model import embedding, species_key


def main(csv_path: str) -> None:
    rows: list[dict[str, str]] = []
    with open(csv_path, newline="", encoding="utf-8") as source:
        for row in csv.DictReader(source):
            row["speciesKey"] = species_key(row["species"])
            row["embedding"] = np.asarray(embedding(row["image_path"]), dtype=np.float32)
            rows.append(row)

    pairs: list[tuple[float, bool]] = []
    per_species = defaultdict(list)
    for row in rows:
        per_species[row["speciesKey"]].append(row)
    for species_rows in per_species.values():
        for left_index, left in enumerate(species_rows):
            for right in species_rows[left_index + 1:]:
                score = float(np.dot(left["embedding"], right["embedding"]))
                pairs.append((score, left["fish_id"] == right["fish_id"]))

    positives = sum(label for _, label in pairs)
    negatives = len(pairs) - positives
    if not positives or not negatives:
        raise SystemExit("The dataset needs both same-fish and different-fish pairs per species")

    print("threshold,precision,recall,false_positive_rate,tp,fp")
    for threshold in np.arange(0.50, 1.001, 0.005):
        tp = sum(score >= threshold and label for score, label in pairs)
        fp = sum(score >= threshold and not label for score, label in pairs)
        precision = tp / (tp + fp) if tp + fp else 1.0
        recall = tp / positives
        false_positive_rate = fp / negatives
        print(f"{threshold:.3f},{precision:.4f},{recall:.4f},{false_positive_rate:.4f},{tp},{fp}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python benchmark.py benchmark.csv")
    main(sys.argv[1])
