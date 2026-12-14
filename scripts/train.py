"""Generate a deterministic commercial steel simulation, fit models and export a release."""
import argparse
import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.cluster import KMeans
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score, silhouette_score

SEED = 711
PROTOCOL = "synthetic-b2b-steel-v1"
SCHEMA = "steelpricing-numeric-v1"
TASKS = {
    "demand-forecast": "forecasting", "price-elasticity": "regression",
    "quotation-acceptance": "classification", "customer-segmentation": "clustering",
    "pricing-optimization": "optimization",
}


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def linear(model, features, kind):
    return {
        "kind": kind, "features": features, "weights": model.coef_.ravel().tolist(),
        "intercept": float(np.asarray(model.intercept_).item()),
    }


def wape(actual, prediction):
    return float(np.abs(actual - prediction).sum() / np.abs(actual).sum())


def fit(seed):
    rng = np.random.default_rng(seed)
    month = np.arange(96)
    phase = month % 12 * math.tau / 12
    demand = 580 + month * 2.3 + 73 * np.sin(phase) + 32 * np.cos(phase) + rng.normal(0, 15, len(month))
    x = np.column_stack([month[12:] / 100, np.sin(phase[12:]), np.cos(phase[12:]), demand[:-12] / 1000])
    y = demand[12:]
    demand_model = Ridge(alpha=0.1).fit(x[:66], y[:66])
    demand_art = linear(demand_model, ["trend", "season_sin", "season_cos", "last_year_tons_div_1000"], "linear")
    demand_examples = [{
        "month_index": int(m), "observed_tons": round(float(t), 2), "forecast_tons": round(float(pred), 2),
    } for m, t, pred in zip(month[78:], y[66:], demand_model.predict(x[66:]), strict=True)]
    demand_metrics = {"wape": wape(y[66:], demand_model.predict(x[66:])), "seasonal_baseline_wape": wape(y[66:], demand[66:84]), "holdout_rows": 18}

    n = 4500
    premium = rng.uniform(-0.15, 0.19, n)
    log_ratio = np.log1p(premium)
    energy = rng.uniform(-1, 1, n)
    log_orders = 5.2 - 1.65 * log_ratio + 0.22 * energy + rng.normal(0, 0.1, n)
    ex = np.column_stack([log_ratio, energy])
    elasticity = LinearRegression().fit(ex[:3600], log_orders[:3600])
    elasticity_art = linear(elasticity, ["log_price_ratio", "market_signal"], "linear")
    elasticity_metrics = {
        "elasticity": float(elasticity.coef_[0]), "generator_elasticity": -1.65,
        "elasticity_absolute_error": abs(float(elasticity.coef_[0]) + 1.65),
        "log_rmse": float(np.sqrt(np.mean((elasticity.predict(ex[3600:]) - log_orders[3600:]) ** 2))),
        "holdout_rows": 900,
    }

    n = 12000
    group = rng.integers(0, 3, n)
    qx = np.column_stack([rng.uniform(-0.20, 0.25, n), rng.uniform(0.1, 2, n),
                          rng.uniform(0.2, 1.8, n), group == 1, group == 2])
    prob = 1 / (1 + np.exp(-(.9 + qx @ np.array([-11.5, .42, -.85, .42, -.32]))))
    qy = rng.binomial(1, prob)
    quote = LogisticRegression(alpha=.2, max_iter=500).fit(qx[:9600], qy[:9600])
    quote_art = linear(quote, ["price_premium", "volume_100t", "lead_time_10d", "segment_1", "segment_2"], "logistic")
    qpred = quote.predict_proba(qx[9600:])[:, 1]
    quote_metrics = {"roc_auc": float(roc_auc_score(qy[9600:], qpred)), "average_precision": float(average_precision_score(qy[9600:], qpred)),
                     "brier": float(brier_score_loss(qy[9600:], qpred)),
                     "baseline_brier": float(brier_score_loss(qy[9600:], np.full(len(qpred), qy[:9600].mean()))),
                     "holdout_rows": 2400}

    true_centers = np.array([[.15, .20, .79], [.52, .48, .44], [.84, .83, .21]])
    cohort = np.clip(np.repeat(true_centers, 120, axis=0) + rng.normal(0, .07, (360, 3)), 0, 1)
    rng.shuffle(cohort)
    clustering = KMeans(n_clusters=3, n_init=12, random_state=seed).fit(cohort[:270])
    centers = sorted(clustering.cluster_centers_.tolist(), key=lambda center: center[0])
    clustering_art = {"kind": "centroids", "features": ["volume_index", "frequency_index", "sensitivity_index"], "centers": centers}
    clustering_metrics = {"holdout_silhouette": float(silhouette_score(cohort[270:], clustering.predict(cohort[270:]))), "holdout_rows": 90}

    opt_art = {
        "kind": "grid", "features": ["market_price", "unit_cost", "volume_100t", "lead_time_10d", "segment_1", "segment_2"],
        "quote": quote_art, "steps": 101, "min_margin_rate": .08, "min_premium": -.15, "max_premium": .20,
    }
    rng = np.random.default_rng(seed + 11)
    market = rng.uniform(500, 1400, 2400)
    cost = market * rng.uniform(.68, .96, len(market))
    floor = np.ceil(np.maximum(market * .85, cost / .92) * 100) / 100
    ceiling = np.floor(market * 1.20 * 100) / 100
    candidates = np.floor((floor[:, None] + (ceiling - floor)[:, None] * np.linspace(0, 1, 101)) * 100 + .5) / 100
    holdout = qx[9600:]
    offsets = float(quote.intercept_[0]) + holdout[:, 1:] @ quote.coef_[0, 1:]
    values = (candidates - cost[:, None]) / (1 + np.exp(-(offsets[:, None] + quote.coef_[0, 0] * (candidates / market[:, None] - 1))))
    baseline = np.maximum(np.floor(market * 100 + .5) / 100, floor)
    baseline_value = (baseline - cost) / (1 + np.exp(-(offsets + quote.coef_[0, 0] * (baseline / market - 1))))
    opt_metrics = {"modeled_gain": float(np.maximum(values.max(axis=1), baseline_value).sum() / baseline_value.sum() - 1),
                   "constraint_violations": int(np.count_nonzero((candidates + 1e-8 < floor[:, None]) | (candidates - 1e-8 > ceiling[:, None]))),
                   "holdout_rows": len(market)}

    data_sha = digest(encoded([demand.tolist(), ex.tolist(), log_orders.tolist(), qx.tolist(), qy.tolist(), cohort.tolist(), market.tolist(), cost.tolist()]))
    return data_sha, demand_examples, {
        "demand-forecast": (demand_art, demand_metrics, x[-1].tolist()),
        "price-elasticity": (elasticity_art, elasticity_metrics, [0.08, 0.2]),
        "quotation-acceptance": (quote_art, quote_metrics, [0.04, 0.72, 0.8, 1., 0.]),
        "customer-segmentation": (clustering_art, clustering_metrics, [.75, .70, .29]),
        "pricing-optimization": (opt_art, opt_metrics, [880, 710, .72, .8, 1., 0.]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True, help="Producer Git commit")
    parser.add_argument("--output", type=Path, default=Path("build/bundle.json"))
    parser.add_argument("--timestamp", default=None, help="Optional fixed UTC timestamp for reproducible packaging")
    args = parser.parse_args()
    if len(args.commit) != 40 or any(char not in "0123456789abcdef" for char in args.commit):
        parser.error("--commit must be a full lowercase Git SHA")
    timestamp = args.timestamp or datetime.now(timezone.utc).isoformat()
    dataset, demand_chart, models = fit(SEED)
    entries = []
    for model_id, (artifact, metrics, example) in models.items():
        raw = encoded(artifact).decode()
        manifest = {
            "contract_version": "1.0.0", "model_id": model_id, "project": "steelpricing",
            "model_version": 1, "task": TASKS[model_id], "dataset_version": dataset,
            "git_commit": args.commit, "feature_schema_version": SCHEMA, "artifact_sha256": digest(raw.encode()),
            "artifact_format": "steelpricing-portable/1", "training_timestamp": timestamp,
            "evaluation_protocol": PROTOCOL, "metrics": metrics,
            "approval_status": "candidate", "deployment_status": "undeployed",
        }
        entries.append({"manifest": manifest, "artifact_json": raw, "example": example})
    bundle = {"release_version": 1, "dataset": {"kind": "synthetic", "seed": SEED, "sha256": dataset},
              "models": entries, "demand_chart": demand_chart}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(encoded(bundle) + b"\n")
    for item in entries:
        print(item["manifest"]["model_id"], item["manifest"]["metrics"])


if __name__ == "__main__":
    main()
