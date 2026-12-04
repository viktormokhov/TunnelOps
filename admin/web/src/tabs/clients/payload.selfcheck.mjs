/** Самопроверка сборщиков PUT /api/clients. Запуск: node payload.selfcheck.mjs */

import assert from "node:assert/strict";

const VLESS_KEY = /^c_[0-9a-f]{12}$/;
const isVlessPolicyKey = (key) => VLESS_KEY.test(String(key || ""));

function collectBlocks(blocks) {
  return [...blocks.entries()]
    .filter(([key]) => !isVlessPolicyKey(key))
    .map(([vpn_ip, protos]) => ({ vpn_ip, protocols: [...protos].sort() }))
    .filter((row) => row.protocols.length)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectClientMeta(icons) {
  return [...icons.entries()]
    .map(([key, icon]) => ({ key, icon }))
    .filter((row) => row.key && row.icon)
    .sort((a, b) => a.key.localeCompare(b.key));
}

function collectExits(exits, allTraffic) {
  const ips = new Set([...exits.keys(), ...allTraffic]);
  return [...ips]
    .filter((vpn_ip) => !isVlessPolicyKey(vpn_ip))
    .map((vpn_ip) => {
      const exit = exits.get(vpn_ip) || "";
      const all_traffic = allTraffic.has(vpn_ip);
      if (!exit && !all_traffic) return null;
      const row = { vpn_ip, exit };
      if (all_traffic) row.all_traffic = true;
      return row;
    })
    .filter(Boolean)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

function collectVless(clients, exits, allTraffic, enabled, siteBlocks, blocks, routes, aliases) {
  const ids = new Set();
  for (const row of clients) {
    if (row.tunnel_type === "vless" && row.client_id) ids.add(row.client_id);
  }
  for (const key of exits.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of siteBlocks.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of allTraffic) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of routes.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of enabled.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  return [...ids]
    .map((client_id) => {
      const row = clients.find((c) => c.client_id === client_id);
      return {
        client_id,
        alias: aliases.get(client_id) || row?.alias || "",
        enabled: enabled.get(client_id) !== false,
        exit: exits.get(client_id) || "",
        all_traffic: allTraffic.has(client_id),
        routes: [...(routes.get(client_id) || [])].map((r) => ({
          route: r.route || "",
          domains: [...(r.domains || [])],
          cidrs: [...(r.cidrs || [])],
        })),
        site_blocks: [...(siteBlocks.get(client_id) || [])],
        blocks: [...(blocks.get(client_id) || new Set())],
      };
    })
    .sort((a, b) => a.client_id.localeCompare(b.client_id));
}

assert.equal(isVlessPolicyKey("c_abcdef123456"), true);
assert.equal(isVlessPolicyKey("10.8.1.2"), false);

const blocks = new Map([
  ["10.8.1.2", new Set(["bittorrent", "quic"])],
  ["c_abcdef123456", new Set(["tor"])],
]);
assert.deepEqual(collectBlocks(blocks), [
  { vpn_ip: "10.8.1.2", protocols: ["bittorrent", "quic"] },
]);

const icons = new Map([
  ["10.8.1.2", "router"],
  ["c_abcdef123456", "phone"],
]);
assert.deepEqual(collectClientMeta(icons), [
  { key: "10.8.1.2", icon: "router" },
  { key: "c_abcdef123456", icon: "phone" },
]);

const exits = new Map([
  ["10.8.1.2", "nl"],
  ["c_abcdef123456", "de"],
]);
const allTraffic = new Set(["10.8.1.2", "c_abcdef123456"]);
assert.deepEqual(collectExits(exits, allTraffic), [
  { vpn_ip: "10.8.1.2", exit: "nl", all_traffic: true },
]);

const clients = [
  { tunnel_type: "vless", client_id: "c_abcdef123456", alias: "phone" },
  { tunnel_type: "amnezia", vpn_ip: "10.8.1.2" },
];
const vless = collectVless(
  clients,
  exits,
  allTraffic,
  new Map([["c_abcdef123456", false]]),
  new Map([["c_abcdef123456", [".openai.com"]]]),
  blocks,
  new Map([["c_abcdef123456", [{ route: "nl", domains: ["x.com"], cidrs: [] }]]]),
  new Map([["c_abcdef123456", "phone"]]),
);
assert.equal(vless.length, 1);
assert.equal(vless[0].enabled, false);
assert.equal(vless[0].all_traffic, true);
assert.deepEqual(vless[0].blocks, ["tor"]);
assert.deepEqual(vless[0].site_blocks, [".openai.com"]);

console.log("clients payload selfcheck: ok");
