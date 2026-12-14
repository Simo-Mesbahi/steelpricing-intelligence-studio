function linear(artifact, input) {
  return artifact.weights.reduce((value, weight, i) => value + weight * input[i], artifact.intercept);
}

export function score(artifact, input) {
  if (input.length !== artifact.features.length || input.some(value => !Number.isFinite(value))) {
    throw new RangeError("Invalid feature vector");
  }
  switch (artifact.kind) {
    case "linear":
      return {value: linear(artifact, input)};
    case "logistic":
      return {probability: 1 / (1 + Math.exp(-Math.max(-60, Math.min(60, linear(artifact, input)))))};
    case "centroids": {
      const distances = artifact.centers.map(center => center.reduce((sum, value, i) => sum + (value-input[i]) ** 2, 0));
      return {segment: distances.indexOf(Math.min(...distances)) + 1};
    }
    case "grid": {
      const [market, cost, ...inputs] = input;
      if (market <= 0 || cost < 0 || inputs[0] <= 0) throw new RangeError("Invalid commercial inputs");
      const lower = Math.ceil(Math.max(market * (1 + artifact.min_premium), cost / (1 - artifact.min_margin_rate)) * 100) / 100;
      const upper = Math.floor(market * (1 + artifact.max_premium) * 100) / 100;
      if (lower > upper) return {feasible: false};
      const evaluate = price => {
        const {probability} = score(artifact.quote, [price / market - 1, ...inputs]);
        return {price, probability, expected_contribution: (price - cost) * probability * inputs[0] * 100};
      };
      const baseline = evaluate(Math.min(upper, Math.max(lower, Math.round(market * 100) / 100)));
      let best = baseline;
      for (let i = 0; i < artifact.steps; i += 1) {
        const item = evaluate(Math.round((lower + (upper - lower) * i / (artifact.steps - 1)) * 100) / 100);
        if (item.expected_contribution > best.expected_contribution) best = item;
      }
      return {feasible: true, ...best, baseline,
              margin_rate: (best.price - cost) / best.price, price_floor: lower, price_ceiling: upper};
    }
    default:
      throw new Error("Unsupported artifact");
  }
}
