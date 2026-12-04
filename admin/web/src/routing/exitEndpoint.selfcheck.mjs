function exitEndpointRaw(ex) {
  if (ex.tunnel?.endpoint) return String(ex.tunnel.endpoint);
  if (ex.tunnel_status?.endpoint) return String(ex.tunnel_status.endpoint);
  return String(ex.endpoint || "");
}
function exitEndpointHost(ex) {
  const s = exitEndpointRaw(ex).trim();
  if (!s) return "—";
  if (s.startsWith("[")) {
    const m = s.match(/^\[([^\]]+)\]/);
    return m ? m[1] : s;
  }
  const idx = s.lastIndexOf(":");
  return idx > 0 ? s.slice(0, idx) : s;
}
function exitEndpointPort(ex) {
  const explicit = ex.listen_port || ex.port || ex.tunnel?.listen_port;
  if (explicit) return String(explicit);
  const s = exitEndpointRaw(ex).trim();
  if (!s) return "—";
  const idx = s.lastIndexOf(":");
  if (idx <= 0) return "—";
  const port = s.slice(idx + 1);
  return /^\d+$/.test(port) ? port : "—";
}

const awg = {
  protocol: "awg",
  tunnel: {},
  tunnel_status: { endpoint: "94.250.252.11:45123", up: true },
};
console.assert(exitEndpointHost(awg) === "94.250.252.11", exitEndpointHost(awg));
console.assert(exitEndpointPort(awg) === "45123", exitEndpointPort(awg));
console.log("exitEndpoint.selfcheck: ok");