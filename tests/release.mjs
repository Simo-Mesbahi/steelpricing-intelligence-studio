import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import test from "node:test";
import {score} from "../web/scoring.mjs";

const bundle = JSON.parse(readFileSync("build/bundle.json", "utf8"));
const entries = new Map(bundle.models.map(item => [item.manifest.model_id, item]));
const optimize = JSON.parse(entries.get("pricing-optimization").artifact_json);

test("all artifacts verify and execute with representative features", () => {
  assert.equal(entries.size,5);
  for (const {manifest,artifact_json,example} of entries.values()) {
    assert.equal(createHash("sha256").update(artifact_json).digest("hex"), manifest.artifact_sha256);
    assert.equal(manifest.dataset_version,bundle.dataset.sha256);
    assert.ok(Object.keys(score(JSON.parse(artifact_json),example)).length > 0);
  }
});

test("backtest and holdout checks", () => {
  const demand = entries.get("demand-forecast").manifest.metrics;
  const quote = entries.get("quotation-acceptance").manifest.metrics;
  assert.ok(demand.wape < demand.seasonal_baseline_wape);
  assert.ok(quote.brier < quote.baseline_brier && quote.roc_auc > .7);
  assert.ok(entries.get("price-elasticity").manifest.metrics.elasticity_absolute_error < .1);
  assert.ok(entries.get("customer-segmentation").manifest.metrics.holdout_silhouette > .4);
  assert.equal(entries.get("pricing-optimization").manifest.metrics.constraint_violations,0);
});

test("all feasible recommendations respect constraints and beat the feasible baseline", () => {
  for (const market of [400,880,1450]) for (const ratio of [.65,.8,1,1.3]) {
    const result = score(optimize,[market,market*ratio,.72,.8,1,0]);
    if (ratio > 1.2) { assert.equal(result.feasible,false); continue; }
    assert.ok(result.price >= result.price_floor && result.price <= result.price_ceiling);
    assert.ok(result.margin_rate >= .08 - 1e-10);
    assert.ok(result.expected_contribution >= result.baseline.expected_contribution - 1e-8);
  }
});

test("the public pricing endpoint returns the same score and rejects invalid bodies", async () => {
  const {default: worker} = await import("../build/worker.mjs");
  const url = "https://steelpricing.test/api/v1/price";
  const request = body => new Request(url, {method:"POST", headers:{"Content-Type":"application/json"}, body});
  const payload = {market_price:880,unit_cost:710,volume_tonnes:72,lead_days:8,profile:1};
  const response = await worker.fetch(request(JSON.stringify(payload)));
  assert.equal(response.status,200);
  const output = await response.json();
  assert.equal(output.artifact_sha256,entries.get("pricing-optimization").manifest.artifact_sha256);
  assert.deepEqual(output.result,score(optimize,[880,710,.72,.8,1,0]));
  assert.equal((await worker.fetch(request(JSON.stringify({...payload,profile:9})))).status,422);
  assert.equal((await worker.fetch(request("x".repeat(1025)))).status,413);
  assert.equal((await worker.fetch(new Request(url))).status,405);
});
