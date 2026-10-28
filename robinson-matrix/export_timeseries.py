"""Export quarterly collaboration time series for the horizon charts.

Writes web/data/timeseries.json for every (year, quarter) in the CSV:
  periods   ["2020 Q1", ...]
  total     grand total weight per period
  out, in   per economy: total outgoing / incoming weight per period
  observed  per directed pair "A|B": weight per period (only pairs that
            appear at least once)
The page computes expected = out[A] * in[B] / total per period, the same
formula as robvis.expected_normalize. Economies are filtered exactly as for
the matrices (eu_mode / drop), so the numbers match the matrix tooltips.

Usage:
    python export_timeseries.py --csv collaborators.csv
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

from robvis import build_directed, filter_economies


def export(df: pd.DataFrame, eu_mode: str, drop) -> dict:
    periods = (df[["year", "quarter"]].drop_duplicates()
               .sort_values(["year", "quarter"]).itertuples(index=False))
    periods = list(periods)
    n = len(periods)
    total, out_w, in_w, observed = [], {}, {}, {}

    for t, (year, quarter) in enumerate(periods):
        sub = df[(df["year"] == year) & (df["quarter"] == quarter)]
        A = build_directed(filter_economies(sub, eu_mode, drop))
        total.append(float(A.values.sum()))
        for code, w in A.sum(axis=1).items():
            out_w.setdefault(code, [0.0] * n)[t] = float(w)
        for code, w in A.sum(axis=0).items():
            in_w.setdefault(code, [0.0] * n)[t] = float(w)
        stacked = A.stack()
        for (src, dst), w in stacked[stacked > 0].items():
            observed.setdefault(f"{src}|{dst}", [0.0] * n)[t] = float(w)

    return {
        "eu_mode": eu_mode,
        "periods": [f"{y} Q{q}" for y, q in periods],
        "total": total,
        "out": out_w,
        "in": in_w,
        "observed": observed,
    }


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--csv", default="collaborators.csv")
    p.add_argument("--eu-mode", choices=["group", "members", "both"],
                   default="members")
    p.add_argument("--drop", nargs="*", default=[])
    p.add_argument("--out", default="web/data/timeseries.json")
    a = p.parse_args()

    data = export(pd.read_csv(a.csv), a.eu_mode, a.drop)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, separators=(",", ":")))
    print(f"Wrote {len(data['periods'])} periods, "
          f"{len(data['observed'])} pairs to {out}")


if __name__ == "__main__":
    main()
