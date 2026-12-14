import {readFileSync, writeFileSync} from "node:fs";

const [bundle = "build/bundle.json", destination = "build/worker.mjs"] = process.argv.slice(2);
const assets = {};
for (const [route,file,type] of [
  ["/","web/index.html","text/html"],["/style.css","web/style.css","text/css"],
  ["/app.mjs","web/app.mjs","text/javascript"],["/scoring.mjs","web/scoring.mjs","text/javascript"],
  ["/evidence/bundle.json",bundle,"application/json"]
]) {
  assets[route] = [type,readFileSync(file,"utf8")];
}
const scorer = readFileSync("web/scoring.mjs","utf8").replace("export function score(", "function score(");
writeFileSync(destination, "const assets = " + JSON.stringify(assets) + ";\n" + scorer + "\n" + readFileSync("web/worker.mjs","utf8"));
