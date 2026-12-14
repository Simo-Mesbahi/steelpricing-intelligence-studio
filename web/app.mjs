import {score} from "/scoring.mjs";
const money = new Intl.NumberFormat("en-IE",{style:"currency",currency:"EUR",minimumFractionDigits:2,maximumFractionDigits:2});
const percent = new Intl.NumberFormat("en",{style:"percent",maximumFractionDigits:1});
const byId = id => document.getElementById(id);
const labels = {
  "demand-forecast":"Demand forecast", "price-elasticity":"Price elasticity",
  "quotation-acceptance":"Quote acceptance", "customer-segmentation":"Customer segmentation",
  "pricing-optimization":"Constrained price optimization"
};
const metrics = {
  "demand-forecast": m => "WAPE " + percent.format(m.wape) + " · baseline " + percent.format(m.seasonal_baseline_wape),
  "price-elasticity": m => "Estimated " + m.elasticity.toFixed(2) + " · simulation input " + m.generator_elasticity,
  "quotation-acceptance": m => "ROC AUC " + m.roc_auc.toFixed(3) + " · Brier " + m.brier.toFixed(3),
  "customer-segmentation": m => "Silhouette " + m.holdout_silhouette.toFixed(3),
  "pricing-optimization": m => "Modeled gain " + percent.format(m.modeled_gain) + " · " + m.constraint_violations + " violations"
};

function showChart(rows) {
  const chart = byId("chart");
  const max = Math.max(...rows.flatMap(row => [row.observed_tons, row.forecast_tons]));
  for (const row of rows) {
    const pair = document.createElement("div");
    pair.className = "bar-pair";
    pair.title = "Month " + row.month_index + " | observed " + row.observed_tons + " t | forecast " + row.forecast_tons + " t";
    for (const [value,name] of [[row.observed_tons,"observed"],[row.forecast_tons,"forecast"]]) {
      const bar = document.createElement("span");
      bar.className = name;
      bar.style.height = (100 * value / max) + "%";
      pair.append(bar);
    }
    chart.append(pair);
  }
  chart.setAttribute("aria-label", rows.map(row => "Month " + row.month_index + ": " + row.observed_tons + " observed and " + row.forecast_tons + " forecast").join("; "));
}

function showResults(form, optimizer) {
  const data = new FormData(form);
  const number = name => Number(data.get(name));
  const result = score(optimizer, [number("market"), number("cost"), number("volume") / 100, number("lead") / 10,
                                   Number(number("segment") === 1), Number(number("segment") === 2)]);
  byId("no-quote").hidden = result.feasible;
  byId("quote-results").hidden = !result.feasible;
  if (!result.feasible) return;
  byId("price").textContent = money.format(result.price);
  byId("probability").textContent = percent.format(result.probability);
  byId("margin").textContent = percent.format(result.margin_rate);
  byId("contribution").textContent = money.format(result.expected_contribution);
  byId("baseline").textContent = money.format(result.baseline.expected_contribution);
  byId("constraints").textContent = "Allowed price range " + money.format(result.price_floor) + " to " + money.format(result.price_ceiling) + " per tonne.";
}

async function start() {
  const response = await fetch("/evidence/bundle.json");
  if (!response.ok) throw new Error("bundle unavailable");
  const bundle = await response.json();
  const models = new Map(bundle.models.map(item => [item.manifest.model_id, item]));
  const optimizer = JSON.parse(models.get("pricing-optimization").artifact_json);
  for (const [id,item] of models) {
    const row = byId("evidence").insertRow();
    const meta = item.manifest;
    row.insertCell().textContent = labels[id];
    row.insertCell().textContent = metrics[id](meta.metrics);
    const digest = row.insertCell();
    digest.textContent = meta.artifact_sha256.slice(0,12);
    digest.title = meta.artifact_sha256;
  }
  showChart(bundle.demand_chart);
  byId("demand-label").textContent = metrics["demand-forecast"](models.get("demand-forecast").manifest.metrics);
  const form = byId("quote");
  form.addEventListener("submit", event => { event.preventDefault(); showResults(form, optimizer); });
  showResults(form, optimizer);
  byId("workspace").hidden = false;
  byId("status").hidden = true;
}
start().catch(() => { byId("status").textContent = "Model evidence is temporarily unavailable."; });
