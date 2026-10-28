"""Export seriated Robinson matrices to JSON for the interactive page.

Writes web/data/matrices.json with one entry per (year, quarter, k):
the AR-optimized order, the similarities it was seriated on, and the
directed observed / expected collaboration weights (row -> column), with
expected = out_i * in_j / E over all economies, as in expected_normalize.

--order deviation (default) seriates on what the page colours: the mean of
log2(observed / expected) over both directions, clamped to +-3 doublings
and shifted to [0, 6] (the spectral start needs non-negative weights).
--order cosine seriates on robvis' cosine similarity of PPMI profiles.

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


MAX_DOUBLINGS = 3


def deviation_similarity(A: pd.DataFrame, E: pd.DataFrame,
                         labels) -> pd.DataFrame:
    """Symmetric log2(observed / expected) for `labels`, shifted to [0, 6].

    Observed 0 and expected 0 both count as the minimum, as on the page.
    """
    obs = A.loc[labels, labels].values
    exp = E.loc[labels, labels].values
    with np.errstate(divide="ignore", invalid="ignore"):
        dev = np.where((obs > 0) & (exp > 0), np.log2(obs / exp),
                       -MAX_DOUBLINGS)
    dev = np.clip(dev, -MAX_DOUBLINGS, MAX_DOUBLINGS)
    S = (dev + dev.T) / 2 + MAX_DOUBLINGS
    np.fill_diagonal(S, 2 * MAX_DOUBLINGS)  # loss never reads the diagonal
    return pd.DataFrame(S, index=labels, columns=labels)


def export(df: pd.DataFrame, year: int, quarter: int, ks, **kw) -> list:
    edges = filter_economies(load_slice(df, year, quarter),
                             kw["eu_mode"], kw["drop"])
    A, E = observed_expected(edges)
    out = []
    for k in ks:
        S = build_similarity(df, year, quarter, k,
                             kw["eu_mode"], kw["drop"], kw["normalize"])
        if kw["order"] == "deviation":
            S = deviation_similarity(A, E, list(S.index))
        S_ann, labels, loss = seriate(S, n_iter=kw["iters"],
                                      restarts=kw["restarts"],
                                      seed=kw["seed"], orient=kw["orient"])
        out.append({
            "year": year, "quarter": quarter, "k": k,
            "eu_mode": kw["eu_mode"], "normalize": kw["normalize"],
            "order": kw["order"],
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
    p.add_argument("--order", choices=["deviation", "cosine"],
                   default="deviation")
    p.add_argument("--orient", nargs=2, default=None)
    p.add_argument("--out", default="web/data/matrices.json")
    a = p.parse_args()

    df = pd.read_csv(a.csv)
    entries = export(df, a.year, a.quarter, a.ks, iters=a.iters,
                     restarts=a.restarts, seed=a.seed, eu_mode=a.eu_mode,
                     drop=a.drop, normalize=a.normalize, order=a.order,
                     orient=tuple(a.orient) if a.orient else None)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"matrices": entries}))
    print(f"Wrote {len(entries)} matrices to {out}")


if __name__ == "__main__":
    main()
