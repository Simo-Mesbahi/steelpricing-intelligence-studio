# SteelPricing Intelligence Studio

B2B steel pricing laboratory using deterministic synthetic commercial data. The browser runs exported models for quote recommendations and displays their held-out evaluation. All figures come from the simulation defined in the training script.

[Public demo](https://steelpricing-intelligence-studio.pages.dev) · [MLOps consumer](https://github.com/Simo-Mesbahi/enterprise-mlops-control-platform)

| Component | Method | Evaluation |
| --- | --- | --- |
| Demand | Ridge with seasonality, trend and lagged demand | Last 18 months, seasonal persistence reference |
| Price elasticity | Log-log regression with randomized price variation and market covariate | Last 900 generated observations, known elasticity and log RMSE |
| Quote acceptance | Logistic regression on market premium, volume, lead time and customer profile | 2,400 ordered held-out records, ranking and Brier metrics |
| Segmentation | K-means on normalized volume, frequency and sensitivity | Disjoint 90-customer holdout and silhouette |
| Price optimization | Search over feasible prices in cents plus the reference quote | 2,400 scenarios, modeled contribution and constraint checks |

The commercial policy uses an 8% margin floor and a price band from 15% below to 20% above the market quote. Infeasible scenarios return an explicit status. Customer profiles used by the quote model are simulated features. They are defined independently of the clustering evaluation.

## Reproduce

~~~sh
python -m pip install -r requirements.txt
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python scripts/train.py --commit "$(git rev-parse HEAD)"
node scripts/package.mjs
node --test tests/release.mjs
~~~

The exchange publishes five candidate manifests with the dataset digest, producer commit, evaluation protocol and exact artifact bytes. The browser runs numeric JSON artifacts. The app uses public read-only assets and computes scenario inputs in the browser.

The elasticity result characterizes the designed experiment. The optimizer benchmark estimates expected contribution with the quote model. Commercial impact and calibration on actual customer decisions require business data.

The public read-only pricing API accepts a JSON POST at /api/v1/price. The fields are market_price, unit_cost, volume_tonnes, lead_days and profile (0, 1 or 2). The response includes the artifact SHA-256, recommendation, constraints and comparison quote.
