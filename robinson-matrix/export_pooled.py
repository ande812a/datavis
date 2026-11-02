"""Export one Robinson matrix per K that pools every quarter in the CSV.

Writes web/data/pooled.json with two variants per K:

  mean  per directed pair, the average over all quarters of
        log2(observed / expected), each quarter clamped to +-3 doublings
        (observed 0 counts as -3; quarters with expected 0 are skipped).
        Skipping unreported quarters instead inflates small pairs: they
        tend to be reported only in quarters when they were unusually high.
  sum   log2(sum of observed / sum of expected) over all quarters, clamped

Expected is computed per quarter as out_i * in_j / total, as in
robvis.expected_normalize, so every quarter is compared with its own totals.
The top K economies are ranked on raw volume summed over all quarters.
Each variant is seriated on its own symmetric deviation, shifted to [0, 6]
(the spectral start needs non-negative weights). The exported "deviation"
(cell colour) is the same measure without the +-3 clamp, so the page can
fit its colour range to the data; missing quarters still count as -3.

The (method, K) seriations run in parallel, one per CPU core; install
numba for a compiled AR loss (see robvis.anti_robinson_loss).

Usage:
    uv run --with pandas --with numpy --with numba \
        python export_pooled.py --csv ../economy_collaborators.csv
"""
from __future__ import annotations

import argparse
import json
import os
import warnings
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from robvis import build_directed, filter_economies, seriate

MAX_DOUBLINGS = 3


def quarterly(df: pd.DataFrame, eu_mode: str, drop):
    """Observed and expected weights per quarter, on one shared index."""
    periods = (df[["year", "quarter"]].drop_duplicates()
               .sort_values(["year", "quarter"]).itertuples(index=False))
    periods = list(periods)
    mats = [build_directed(filter_economies(
        df[(df["year"] == y) & (df["quarter"] == q)], eu_mode, drop))
        for y, q in periods]
    codes = sorted(set().union(*(A.index for A in mats)))
    obs, exp = [], []
    for A in mats:
        A = A.reindex(index=codes, columns=codes, fill_value=0.0).values
        obs.append(A)
        exp.append(np.outer(A.sum(axis=1), A.sum(axis=0)) / A.sum())
    return [f"{y} Q{q}" for y, q in periods], codes, np.array(obs), np.array(exp)


def log_ratio(obs: np.ndarray, exp: np.ndarray, clamp: bool = True) -> np.ndarray:
    """log2(obs / exp), optionally clamped to +-3; observed 0 -> -3,
    expected 0 -> nan."""
    with np.errstate(divide="ignore", invalid="ignore"):
        dev = np.where(obs > 0, np.log2(obs / exp), -MAX_DOUBLINGS)
    if clamp:
        dev = np.clip(dev, -MAX_DOUBLINGS, MAX_DOUBLINGS)
    return np.where(exp > 0, dev, np.nan)


def pooled_deviation(obs, exp, method: str, clamp: bool = True) -> np.ndarray:
    if method == "sum":
        dev = log_ratio(obs.sum(axis=0), exp.sum(axis=0), clamp)
    else:
        with warnings.catch_warnings():  # all-nan pairs stay nan
            warnings.simplefilter("ignore", RuntimeWarning)
            dev = np.nanmean(log_ratio(obs, exp, clamp), axis=0)
    np.fill_diagonal(dev, np.nan)
    return dev


def seriation_input(dev: np.ndarray, labels) -> pd.DataFrame:
    """Symmetric deviation shifted to [0, 6]; pairs never observed count as
    the minimum (the loss needs a value in every cell)."""
    d = np.nan_to_num(dev, nan=-MAX_DOUBLINGS)
    S = (d + d.T) / 2 + MAX_DOUBLINGS
    np.fill_diagonal(S, 2 * MAX_DOUBLINGS)  # loss never reads the diagonal
    return pd.DataFrame(S, index=labels, columns=labels)


def rounded(M: np.ndarray, digits: int) -> list:
    return [[None if np.isnan(v) else round(float(v), digits) for v in row]
            for row in M]


def seriate_job(S: pd.DataFrame, kw: dict) -> tuple[list, float]:
    """Worker: one seriation (top-level so it can run in a process pool)."""
    _, order, loss = seriate(S, **kw)
    return order, loss


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--csv", default="collaborators.csv")
    p.add_argument("--ks", type=int, nargs="+",
                   default=list(range(10, 101, 10)))
    p.add_argument("--methods", nargs="+", choices=["mean", "sum"],
                   default=["mean", "sum"])
    p.add_argument("--iters", type=int, default=20000)
    p.add_argument("--restarts", type=int, default=3)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--eu-mode", choices=["group", "members", "both"],
                   default="members")
    p.add_argument("--drop", nargs="*", default=[])
    # flip each order so a comes before b; keeps the variants comparable
    p.add_argument("--orient", nargs=2, default=["DE", "US"])
    p.add_argument("--jobs", type=int, default=os.cpu_count())
    p.add_argument("--out", default="web/data/pooled.json")
    a = p.parse_args()

    periods, codes, obs, exp = quarterly(pd.read_csv(a.csv), a.eu_mode, a.drop)
    obs_sum, exp_sum = obs.sum(axis=0), exp.sum(axis=0)
    volume = obs_sum.sum(axis=0) + obs_sum.sum(axis=1)  # in + out, all quarters
    ranked = np.argsort(-volume)

    devs, jobs = {}, []
    for method in a.methods:
        dev = pooled_deviation(obs, exp, method)  # clamped: for the order
        devs[method] = pooled_deviation(obs, exp, method, clamp=False)
        for k in a.ks:
            top = ranked[:min(k, len(codes))]
            labels = [codes[i] for i in top]
            jobs.append((method, k, seriation_input(dev[np.ix_(top, top)], labels)))

    kw = dict(n_iter=a.iters, restarts=a.restarts, seed=a.seed,
              orient=tuple(a.orient))
    with ProcessPoolExecutor(max_workers=a.jobs) as pool:
        # largest K first, so the slow jobs don't end up last in the queue
        futures = {(m, k): pool.submit(seriate_job, S, kw)
                   for m, k, S in sorted(jobs, key=lambda j: -j[1])}
        entries = []
        for method, k, _ in jobs:
            order, loss = futures[(method, k)].result()
            dev = devs[method]
            idx = [codes.index(c) for c in order]
            sub = np.ix_(idx, idx)
            entries.append({
                "k": k, "method": method, "eu_mode": a.eu_mode,
                "labels": order,
                "loss": round(float(loss), 4),
                "deviation": rounded(dev[sub], 3),
                "observed": rounded(obs_sum[sub], 0),
                "expected": rounded(exp_sum[sub], 1),
            })
            print(f"{method} k={k}: AR loss {loss:.3f}", flush=True)

    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"periods": periods, "matrices": entries},
                              separators=(",", ":")))
    print(f"Wrote {len(entries)} matrices over {len(periods)} quarters to {out}")


if __name__ == "__main__":
    main()
