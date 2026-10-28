"""Export seriated Robinson matrices to JSON for the interactive page.

Writes web/data/matrices.json with one entry per (year, quarter, k):
the AR-optimized order, the cosine similarities (cell colour), and the
directed observed / expected collaboration weights (row -> column), with
expected = out_i * in_j / E over all economies, as in expected_normalize.

Usage:
    python export_json.py --csv collaborators.csv --ks 10 20 30 40 50
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from robvis import (build_directed, build_similarity, filter_economies,
                    load_slice, seriate)


def rounded(M: np.ndarray, digits: int) -> list:
    return [[round(float(v), digits) for v in row] for row in M]


def observed_expected(edges: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Directed observed weights and their expected values (source rows)."""
    A = build_directed(edges)
    out_w, in_w = A.sum(axis=1).values, A.sum(axis=0).values
    E = pd.DataFrame(np.outer(out_w, in_w) / A.values.sum(),
                     index=A.index, columns=A.columns)
    return A, E


def export(df: pd.DataFrame, year: int, quarter: int, ks, **kw) -> list:
    edges = filter_economies(load_slice(df, year, quarter),
                             kw["eu_mode"], kw["drop"])
    A, E = observed_expected(edges)
    out = []
    for k in ks:
        S = build_similarity(df, year, quarter, k,
                             kw["eu_mode"], kw["drop"], kw["normalize"])
        S_ann, labels, loss = seriate(S, n_iter=kw["iters"],
                                      restarts=kw["restarts"],
                                      seed=kw["seed"], orient=kw["orient"])
        out.append({
            "year": year, "quarter": quarter, "k": k,
            "eu_mode": kw["eu_mode"], "normalize": kw["normalize"],
            "labels": labels,
            "loss": round(float(loss), 4),
            "values": rounded(S_ann.values, 4),
            "observed": rounded(A.loc[labels, labels].values, 0),
            "expected": rounded(E.loc[labels, labels].values, 1),
        })
        print(f"{year} Q{quarter} k={k}: AR loss {loss:.3f}", flush=True)
    return out


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--csv", default="collaborators.csv")
    p.add_argument("--year", type=int, default=2026)
    p.add_argument("--quarter", type=int, default=1)
    p.add_argument("--ks", type=int, nargs="+",
                   default=list(range(10, 101, 10)))
    p.add_argument("--iters", type=int, default=20000)
    p.add_argument("--restarts", type=int, default=3)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--eu-mode", choices=["group", "members", "both"],
                   default="members")
    p.add_argument("--drop", nargs="*", default=[])
    p.add_argument("--normalize",
                   choices=["none", "expected", "expected-ratio"],
                   default="expected")
    p.add_argument("--orient", nargs=2, default=None)
    p.add_argument("--out", default="web/data/matrices.json")
    a = p.parse_args()

    df = pd.read_csv(a.csv)
    entries = export(df, a.year, a.quarter, a.ks, iters=a.iters,
                     restarts=a.restarts, seed=a.seed, eu_mode=a.eu_mode,
                     drop=a.drop, normalize=a.normalize,
                     orient=tuple(a.orient) if a.orient else None)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"matrices": entries}))
    print(f"Wrote {len(entries)} matrices to {out}")


if __name__ == "__main__":
    main()
