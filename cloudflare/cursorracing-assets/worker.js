// Public, content-addressed model delivery. Range requests always use the original GLB.
function accepted(header, encoding) {
  return (header || "").split(",").some(part => {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    return name === encoding && !params.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const oid = url.searchParams.get("v") || "";
    const headers = new Headers({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "ETag, X-File-Size, Content-Range",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Type": "model/gltf-binary",
      "Vary": "Accept-Encoding",
      "Accept-Ranges": "bytes"
    });
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Range, If-None-Match");
      return new Response(null, {status:204, headers});
    }
    if (!["GET", "HEAD"].includes(request.method) || !url.pathname.endsWith(".glb") || !/^[a-f0-9]{64}$/.test(oid))
      return new Response(null, {status:404});
    const range = request.headers.has("Range");
    let key = "models/" + oid + ".glb";
    let encoding = "";
    if (!range) {
      const accept = request.headers.get("Accept-Encoding");
      for (const [name, suffix] of [["br", ".br"], ["gzip", ".gz"]]) {
        if (accepted(accept, name) && await env.MODELS.head(key + suffix)) {
          key += suffix; encoding = name; break;
        }
      }
    }
    const object = request.method === "HEAD" ? await env.MODELS.head(key) :
      await env.MODELS.get(key, { ...(range ? {range:request.headers} : {}), onlyIf:request.headers });
    if (!object) return new Response(null, {status:404, headers});
    headers.set("ETag", object.httpEtag);
    const original = encoding ? await env.MODELS.head("models/" + oid + ".glb") : object;
    headers.set("X-File-Size", String(original?.size ?? object.size));
    if (encoding) headers.set("Content-Encoding", encoding);
    if (request.method === "HEAD") {
      headers.set("Content-Length", String(object.size));
      return new Response(null, {headers});
    }
    if (!("body" in object)) return new Response(null, {status:304, headers});
    if (range && object.range) {
      const start = object.range.offset ?? object.size - (object.range.suffix ?? 0);
      const length = object.range.length ?? object.size - start;
      headers.set("Content-Range", `bytes ${start}-${start + length - 1}/${object.size}`);
      headers.set("Content-Length", String(length));
      return new Response(object.body, {status:206, headers});
    }
    headers.set("Content-Length", String(object.size));
    return new Response(object.body, {headers, encodeBody:"manual"});
  }
};
