const published = JSON.parse(assets["/evidence/bundle.json"][1]);
const model = published.models.find(entry => entry.manifest.model_id === "pricing-optimization");
const optimizer = JSON.parse(model.artifact_json);
const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const BODY_LIMIT = 1024;
const inputRanges = {
  market_price: [100, 5000], unit_cost: [1, 5000], volume_tonnes: [10, 200],
  lead_days: [2, 18], profile: [0, 2],
};

function reply(data, status = 200, extra = {}) {
  return Response.json(data, {status, headers: {...securityHeaders, "Cache-Control":"no-store", ...extra}});
}

async function parseBody(request) {
  const size = Number(request.headers.get("Content-Length") || 0);
  if (size > BODY_LIMIT) return {error: 413};
  const reader = request.body?.getReader();
  if (!reader) return {error: 400};
  const bytes = new Uint8Array(BODY_LIMIT);
  let length = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      if (length + value.length > BODY_LIMIT) {
        await reader.cancel();
        return {error: 413};
      }
      bytes.set(value, length);
      length += value.length;
    }
    return {parsed: JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,length)))};
  } catch {
    return {error: 400};
  } finally {
    reader.releaseLock();
  }
}

async function price(request, url) {
  if (request.method !== "POST") return reply({detail:"POST required"},405,{Allow:"POST"});
  if (request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) {
    return reply({detail:"Origin not allowed"},403);
  }
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reply({detail:"JSON required"},415);
  }
  const {parsed, error} = await parseBody(request);
  if (error) return reply({detail: error === 413 ? "Request body too large" : "Invalid JSON"},error);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)
      || Object.keys(parsed).length !== Object.keys(inputRanges).length
      || Object.entries(inputRanges).some(([key,[lo,hi]]) =>
        !Object.hasOwn(parsed,key) || !Number.isFinite(parsed[key]) || parsed[key] < lo || parsed[key] > hi)
      || !Number.isInteger(parsed.profile)) {
    return reply({detail:"Quote inputs are outside the declared domain"},422);
  }
  const {market_price, unit_cost, volume_tonnes, lead_days, profile} = parsed;
  return reply({
    model_id: model.manifest.model_id, model_version: model.manifest.model_version,
    dataset_kind: published.dataset.kind, artifact_sha256: model.manifest.artifact_sha256,
    result: score(optimizer, [market_price, unit_cost, volume_tonnes / 100, lead_days / 10,
                              Number(profile === 1), Number(profile === 2)]),
  });
}

export default {
  fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/api/v1/price") return price(request,url);
    const headers = {...securityHeaders, "Cache-Control":"public,max-age=60"};
    if (request.method !== "GET" && request.method !== "HEAD") {
      return reply({detail:"Method not allowed"},405,{Allow:"GET, HEAD"});
    }
    if (path === "/healthz") return new Response(request.method === "HEAD" ? null : "ok", {headers});
    if (!Object.hasOwn(assets,path)) return new Response("Not found",{status:404,headers});
    const [type,body] = assets[path];
    return new Response(request.method === "HEAD" ? null : body,{headers:{...headers,"Content-Type":type+"; charset=utf-8"}});
  }
};
