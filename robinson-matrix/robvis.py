"""Robinson-style seriation of GitHub Innovation Graph collaborators.

Pipeline: filter -> (normalize) -> symmetrize -> top-K -> cosine affinity
-> spectral init -> simulated annealing on the Anti-Robinson (AR) loss
-> heatmap.

Expected CSV columns: weight, source, destination, year, quarter (int).
"""
from __future__ import annotations

import argparse
import sys
from functools import lru_cache
from typing import Iterable, Sequence

import numpy as np
import pandas as pd

EU_MEMBERS = {
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR",
    "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK",
    "SI", "ES", "SE",
}


# ----------------------------------------------------------------- data
def load_slice(df: pd.DataFrame, year: int, quarter: int) -> pd.DataFrame:
    """Return edges for one (year, quarter)."""
    sub = df[(df["year"] == year) & (df["quarter"] == quarter)]
    if sub.empty:
        raise ValueError(f"No rows for year={year}, quarter={quarter}")
    return sub


def filter_economies(
    edges: pd.DataFrame, eu_mode: str = "members", drop: Iterable[str] = (),
) -> pd.DataFrame:
    """Remove economies from the edge list before any matrix is built.

    eu_mode:
      "group"   -> keep the aggregate 'EU', drop the member states
      "members" -> keep the member states, drop the aggregate 'EU'
      "both"    -> keep everything (EU double-counts its members)
    drop: extra economy codes to remove (e.g. ["US"]).
    """
    remove = set(drop)
    if eu_mode == "group":
        remove |= EU_MEMBERS
    elif eu_mode == "members":
        remove.add("EU")
    elif eu_mode != "both":
        raise ValueError(f"eu_mode must be group/members/both, got {eu_mode}")
    keep = ~(edges["source"].isin(remove) | edges["destination"].isin(remove))
    out = edges[keep]
    if out.empty:
        raise ValueError("No edges left after filtering (check --drop and "
                         "--eu-mode).")
    return out


def build_directed(edges: pd.DataFrame) -> pd.DataFrame:
    """Directed weighted adjacency (source rows, destination columns)."""
    A = edges.pivot_table(
        index="source", columns="destination", values="weight",
        aggfunc="sum", fill_value=0.0,
    )
    nodes = A.index.union(A.columns)
    A = A.reindex(index=nodes, columns=nodes, fill_value=0.0)
    vals = A.values.copy()
    np.fill_diagonal(vals, 0.0)
    return pd.DataFrame(vals, index=nodes, columns=nodes)


def build_adjacency(edges: pd.DataFrame) -> pd.DataFrame:
    """Directed edge list -> symmetrized (A + A.T) / 2 square DataFrame.

    Missing reverse edges count as 0; duplicate rows are summed.
    """
    A = build_directed(edges)
    sym = (A.values + A.values.T) / 2.0
    return pd.DataFrame(sym, index=A.index, columns=A.columns)


def expected_normalize(A: pd.DataFrame, log: bool = True) -> pd.DataFrame:
    """Observed / expected, with expected = out_i * in_j / E.

    log=True returns log(ratio) clipped at 0 (PPMI).
    """
    out_w, in_w = A.sum(axis=1).values, A.sum(axis=0).values
    expected = np.outer(out_w, in_w) / A.values.sum()
    ratio = np.divide(A.values, expected, out=np.zeros_like(expected),
                      where=expected > 0)
    if log:
        ratio = np.log(np.maximum(ratio, 1.0))
    return pd.DataFrame(ratio, index=A.index, columns=A.columns)


def cosine_similarity(adj: pd.DataFrame) -> pd.DataFrame:
    """Row-wise cosine similarity. The diagonal is forced to 1.

    All-zero rows get similarity 0 to everything else (and are reported).
    """
    M = adj.values.astype(float)
    norms = np.linalg.norm(M, axis=1, keepdims=True)
    zero_rows = list(adj.index[norms[:, 0] == 0])
    if zero_rows:
        print(f"Warning: all-zero profile (no similarity to others): "
              f"{', '.join(map(str, zero_rows))}", file=sys.stderr)
    norms[norms == 0] = 1.0
    U = M / norms
    S = np.clip(U @ U.T, 0.0, 1.0)
    np.fill_diagonal(S, 1.0)  # loss never reads the diagonal
    return pd.DataFrame(S, index=adj.index, columns=adj.columns)


# ----------------------------------------------------------------- loss
@lru_cache(maxsize=None)
def _triple_mask(n: int) -> np.ndarray:
    """Boolean n x n x n mask selecting i < j < k."""
    i = np.arange(n)
    return (i[:, None, None] < i[None, :, None]) & (
        i[None, :, None] < i[None, None, :]
    )


try:  # optional: a compiled loop is ~10x faster than the numpy version
    import numba
except ImportError:
    numba = None

if numba is not None:
    @numba.njit(cache=True)
    def _ar_loss_loop(S: np.ndarray) -> float:
        n = S.shape[0]
        total = 0.0
        for i in range(n):
            for j in range(i + 1, n):
                sij = S[i, j]
                for k in range(j + 1, n):
                    sik = S[i, k]
                    if sik > sij:
                        total += sik - sij
                    if sik > S[j, k]:
                        total += sik - S[j, k]
        return total


def anti_robinson_loss(S: np.ndarray) -> float:
    """Weighted AR loss: sum over i<j<k of violations of
    S[i,j] >= S[i,k] and S[j,k] >= S[i,k].  O(n^3); uses a numba loop
    when numba is installed, else vectorized numpy.
    """
    if numba is not None:
        return float(_ar_loss_loop(np.ascontiguousarray(S, dtype=np.float64)))
    n = S.shape[0]
    Sij = S[:, :, None]
    Sik = S[:, None, :]
    Sjk = S[None, :, :]
    pen = np.maximum(0.0, Sik - Sij) + np.maximum(0.0, Sik - Sjk)
    return float(pen[_triple_mask(n)].sum())


def _loss_for_order(S: np.ndarray, order: np.ndarray) -> float:
    return anti_robinson_loss(S[np.ix_(order, order)])


# --------------------------------------------------------- optimization
def spectral_order(S: np.ndarray) -> np.ndarray:
    """Initial order from the Fiedler vector of L = D - W (W = S, no diag)."""
    W = S.copy()
    np.fill_diagonal(W, 0.0)
    L = np.diag(W.sum(axis=1)) - W
    _, vecs = np.linalg.eigh(L)
    return np.argsort(vecs[:, 1])  # 2nd-smallest eigenvalue


def anneal(
    S: np.ndarray,
    init: np.ndarray,
    n_iter: int = 20000,
    t_start: float | None = None,
    t_end: float = 1e-3,
    rng: np.random.Generator | None = None,
) -> tuple[np.ndarray, float]:
    """Simulated annealing with swap and segment-reversal (2-opt) moves."""
    rng = rng or np.random.default_rng(0)
    n = len(init)
    cur = init.copy()
    cur_loss = _loss_for_order(S, cur)
    best, best_loss = cur.copy(), cur_loss
    if n < 3:
        return best, best_loss

    def propose(order: np.ndarray) -> np.ndarray:
        i, j = sorted(rng.choice(n, size=2, replace=False))
        new = order.copy()
        if rng.random() < 0.5:
            new[i], new[j] = new[j], new[i]            # swap
        else:
            new[i:j + 1] = new[i:j + 1][::-1]          # 2-opt reversal
        return new

    if t_start is None:  # scale temperature to typical move cost
        deltas = [abs(_loss_for_order(S, propose(cur)) - cur_loss)
                  for _ in range(30)]
        t_start = max(float(np.mean(deltas)), 1e-6)

    t_end_eff = min(t_end, t_start * 1e-3)  # always cool, never heat
    alpha = (t_end_eff / t_start) ** (1.0 / max(n_iter - 1, 1))
    T = t_start
    for _ in range(n_iter):
        cand = propose(cur)
        cand_loss = _loss_for_order(S, cand)
        d = cand_loss - cur_loss
        if d <= 0 or rng.random() < np.exp(-d / T):
            cur, cur_loss = cand, cand_loss
            if cur_loss < best_loss:
                best, best_loss = cur.copy(), cur_loss
        T *= alpha
    return best, best_loss


def seriate(
    S: pd.DataFrame,
    init_order: Sequence[str] | None = None,
    n_iter: int = 20000,
    restarts: int = 3,
    seed: int = 42,
    orient: tuple[str, str] | None = None,
) -> tuple[pd.DataFrame, list[str], float]:
    """Reorder S toward a Robinson form.

    init_order: optional labels (e.g. previous quarter's order) used as an
    additional starting point; the spectral order is always tried too.
    orient: optional (a, b); the final order is flipped, if needed, so that
    a comes before b. The loss is unchanged by flipping.
    Each start has its own RNG derived from `seed`, so the result of the
    first start does not depend on `restarts`.
    Returns (reordered_matrix, labels_in_order, final_loss).
    """
    M = S.values
    labels = list(S.index)
    children = np.random.SeedSequence(seed).spawn(restarts + 2)
    perm_rng = np.random.default_rng(children[0])

    starts = [spectral_order(M)]
    if init_order is not None:
        pos = {l: i for i, l in enumerate(labels)}
        known = [pos[l] for l in init_order if l in pos]
        known_set = set(known)
        rest = [i for i in range(len(labels)) if i not in known_set]
        starts.append(np.array(known + rest))
    for _ in range(max(restarts - 1, 0)):
        starts.append(perm_rng.permutation(len(labels)))

    best, best_loss = None, np.inf
    for s, child in zip(starts, children[1:]):
        order, loss = anneal(M, s, n_iter=n_iter,
                             rng=np.random.default_rng(child))
        if loss < best_loss:
            best, best_loss = order, loss

    if orient is not None:
        a, b = orient
        if a in labels and b in labels:
            names = [labels[i] for i in best]
            if names.index(a) > names.index(b):
                best = best[::-1]
        else:
            print(f"Warning: orient codes {orient} not both present; "
                  f"orientation left as is.", file=sys.stderr)

    ordered = S.iloc[best, best]
    return ordered, list(ordered.index), best_loss


# ------------------------------------------------------------- pipeline
def build_similarity(
    df: pd.DataFrame, year: int, quarter: int, k: int,
    eu_mode: str = "members", drop: Iterable[str] = (),
    normalize: str = "expected",  # "none" | "expected" | "expected-ratio"
) -> pd.DataFrame:
    """Filter -> (normalize) -> symmetrize -> top-K -> cosine."""
    edges = filter_economies(load_slice(df, year, quarter), eu_mode, drop)
    raw = build_adjacency(edges)
    top = raw.sum(axis=1).nlargest(
        min(k, len(raw))).index  # rank on raw volume

    if normalize == "none":
        adj = raw.loc[top, top]
    elif normalize in ("expected", "expected-ratio"):
        R = expected_normalize(build_directed(edges),
                               log=(normalize == "expected"))
        R = (R + R.T) / 2.0  # symmetrize after normalizing
        adj = R.loc[top, top]
    else:
        raise ValueError(f"Unknown normalize option: {normalize}")
    return cosine_similarity(adj)


def run_slice(
    df: pd.DataFrame, year: int = 2026, quarter: int = 1, k: int = 40,
    init_order: Sequence[str] | None = None, n_iter: int = 20000,
    restarts: int = 3, seed: int = 42,
    eu_mode: str = "members", drop: Iterable[str] = (),
    normalize: str = "expected",
    orient: tuple[str, str] | None = None,
) -> tuple[pd.DataFrame, list[str], float]:
    """Full pipeline for one quarter."""
    S = build_similarity(df, year, quarter, k, eu_mode, drop, normalize)
    return seriate(S, init_order, n_iter, restarts, seed, orient)


def run_periods(
    df: pd.DataFrame, periods: Iterable[tuple[int, int]], k: int = 40,
    warm_start: bool = False, **kw,
) -> dict[tuple[int, int], tuple[pd.DataFrame, list[str], float]]:
    """Run several (year, quarter) periods.

    warm_start=True seeds each period with the previous order (stability).
    Extra keyword args (eu_mode, drop, normalize, orient, ...) are forwarded.
    """
    results, prev = {}, None
    for year, q in periods:
        res = run_slice(df, year, q, k,
                        init_order=prev if warm_start else None, **kw)
        results[(year, q)] = res
        prev = res[1]
    return results


# -------------------------------------------------------------- plotting
def plot_heatmap(S: pd.DataFrame, loss: float, title: str = "", path=None):
    import matplotlib.pyplot as plt
    import seaborn as sns

    fig, ax = plt.subplots(figsize=(10, 8))
    sns.heatmap(S, cmap="viridis", square=True, ax=ax, vmin=0.0, vmax=1.0,
                xticklabels=True, yticklabels=True,
                cbar_kws={"label": "Cosine similarity"})
    ax.set_title(f"{title} | AR loss = {loss:.3f}")
    plt.setp(ax.get_xticklabels(), rotation=90, fontsize=7)
    plt.setp(ax.get_yticklabels(), fontsize=7)
    fig.tight_layout()
    if path:
        fig.savefig(path, dpi=200)
        plt.close(fig)
    return fig


# ------------------------------------------------------------------ CLI
def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--csv", default="collaborators.csv",
                   help="path to collaborators.csv")
    p.add_argument("--year", type=int, default=2026)
    p.add_argument("--quarter", type=int, default=1)
    p.add_argument("--k", type=int, default=40)
    p.add_argument("--iters", type=int, default=20000)
    p.add_argument("--restarts", type=int, default=3)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--eu-mode", choices=["group", "members", "both"],
                   default="members")
    p.add_argument("--drop", nargs="*", default=[], help="codes to remove")
    p.add_argument("--normalize",
                   choices=["none", "expected", "expected-ratio"],
                   default="expected")
    p.add_argument("--orient", nargs=2, metavar=("A", "B"), default=None,
                   help="flip final order so economy A comes before B")
    p.add_argument("--out", default=None, help="heatmap image path")
    a = p.parse_args()

    df = pd.read_csv(a.csv)
    S, order, loss = run_slice(
        df, a.year, a.quarter, a.k, n_iter=a.iters, restarts=a.restarts,
        seed=a.seed, eu_mode=a.eu_mode, drop=a.drop,
        normalize=a.normalize, orient=tuple(a.orient) if a.orient else None,
    )
    print(f"Final AR loss: {loss:.4f}")
    print("Order:", ", ".join(order))
    if a.out:
        tag = f"{a.year} Q{a.quarter} | EU:{a.eu_mode} | norm:{a.normalize}"
        tag += f" | drop:{','.join(a.drop)}" if a.drop else ""
        plot_heatmap(S, loss, tag, a.out)
        print(f"Saved heatmap to {a.out}")


if __name__ == "__main__":
    main()
