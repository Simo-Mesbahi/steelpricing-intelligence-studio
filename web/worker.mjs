export default {
  fetch(request) {
    const path = new URL(request.url).pathname;
    const headers = {
      "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      "Cache-Control":"public,max-age=60"
    };
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null,{status:405,headers:{...headers,Allow:"GET, HEAD"}});
    }
    if (path === "/healthz") return new Response(request.method === "HEAD" ? null : "ok", {headers});
    if (!Object.hasOwn(assets,path)) return new Response("Not found",{status:404,headers});
    const [type,body] = assets[path];
    return new Response(request.method === "HEAD" ? null : body,{headers:{...headers,"Content-Type":type+"; charset=utf-8"}});
  }
};
