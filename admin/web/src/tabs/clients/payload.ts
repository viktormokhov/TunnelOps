/** Сборщики тела PUT /api/clients из черновика. */

import type {
  ClientRow,
  ClientRouteRow,
  ClientsDraft,
  PutClientsBody,
  RateLimitDraft,
} from "./types";

const VLESS_KEY = /^c_[0-9a-f]{12}$/;

export function isVlessPolicyKey(key: string | undefined | null): boolean {
  return VLESS_KEY.test(String(key || ""));
}

export function clientPolicyKey(row: ClientRow | null | undefined): string {
  if (!row) return "";
  if (row.tunnel_type === "vless") return row.client_id || "";
  return row.vpn_ip || "";
}

export function collectAliases(
  draft: ClientsDraft,
  clients: ClientRow[],
): PutClientsBody["aliases"] {
  const out: PutClientsBody["aliases"] = [];
  for (const row of clients) {
    if (row.tunnel_type === "vless") continue;
    const vpn = row.vpn_ip || "";
    if (!vpn) continue;
    const alias = (draft.aliases.get(vpn) ?? row.alias ?? "").trim();
    if (alias) out.push({ vpn_ip: vpn, alias });
  }
  return out.sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

export function collectBlocksPayload(
  draft: ClientsDraft,
): PutClientsBody["blocks"] {
  return [...draft.blocks.entries()]
    .filter(([key]) => !isVlessPolicyKey(key))
    .map(([vpn_ip, protos]) => ({
      vpn_ip,
      protocols: [...protos].sort(),
    }))
    .filter((row) => row.protocols.length)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

export function collectClientMetaPayload(
  draft: ClientsDraft,
): PutClientsBody["client_meta"] {
  return [...draft.icons.entries()]
    .map(([key, icon]) => ({ key, icon }))
    .filter((row) => !!row.key && !!row.icon)
    .sort((a, b) => a.key.localeCompare(b.key));
}

export function collectSiteBlocksPayload(
  draft: ClientsDraft,
): PutClientsBody["site_blocks"] {
  return [...draft.siteBlocks.entries()]
    .filter(([key]) => !isVlessPolicyKey(key))
    .map(([vpn_ip, domains]) => ({
      vpn_ip,
      domains: [...domains].sort(),
    }))
    .filter((row) => row.domains.length)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

export function collectClientExitsPayload(
  draft: ClientsDraft,
): PutClientsBody["client_exits"] {
  const ips = new Set([...draft.exits.keys(), ...draft.allTraffic]);
  return [...ips]
    .filter((vpn_ip) => !isVlessPolicyKey(vpn_ip))
    .map((vpn_ip) => {
      const exit = draft.exits.get(vpn_ip) || "";
      const all_traffic = draft.allTraffic.has(vpn_ip);
      if (!exit && !all_traffic) return null;
      const row: PutClientsBody["client_exits"][number] = { vpn_ip, exit };
      if (all_traffic) row.all_traffic = true;
      return row;
    })
    .filter((row): row is PutClientsBody["client_exits"][number] => !!row)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

export function collectRateLimitsPayload(
  draft: ClientsDraft,
): PutClientsBody["rate_limits"] {
  return [...draft.rateLimits.entries()]
    .map(([vpn_ip, lim]) => {
      const row: PutClientsBody["rate_limits"][number] = { vpn_ip };
      if (lim.download_mbit) row.download_mbit = lim.download_mbit;
      if (lim.upload_mbit) row.upload_mbit = lim.upload_mbit;
      return row;
    })
    .filter((row) => row.download_mbit || row.upload_mbit)
    .sort((a, b) => a.vpn_ip.localeCompare(b.vpn_ip));
}

export function collectClientRoutesPayload(
  draft: ClientsDraft,
): PutClientsBody["client_routes"] {
  const out: ClientRouteRow[] = [];
  for (const [vpn_ip, rows] of draft.routes.entries()) {
    if (isVlessPolicyKey(vpn_ip)) continue;
    for (const row of rows || []) {
      out.push({ ...row, vpn_ip });
    }
  }
  return out;
}

export function collectVlessPoliciesPayload(
  draft: ClientsDraft,
  clients: ClientRow[],
): PutClientsBody["vless_policies"] {
  const ids = new Set<string>();
  for (const row of clients) {
    if (row.tunnel_type === "vless" && row.client_id) ids.add(row.client_id);
  }
  for (const key of draft.exits.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of draft.siteBlocks.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of draft.allTraffic) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of draft.routes.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of draft.enabled.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of draft.blocks.keys()) if (isVlessPolicyKey(key)) ids.add(key);
  for (const key of draft.aliases.keys()) if (isVlessPolicyKey(key)) ids.add(key);

  return [...ids]
    .map((client_id) => {
      const row = clients.find((c) => c.client_id === client_id);
      const alias =
        (draft.aliases.get(client_id) ?? row?.alias ?? "").trim() ||
        row?.alias ||
        "";
      return {
        client_id,
        alias,
        enabled: draft.enabled.get(client_id) !== false,
        exit: draft.exits.get(client_id) || "",
        all_traffic: draft.allTraffic.has(client_id),
        routes: [...(draft.routes.get(client_id) || [])].map((r) => ({
          route: r.route || r.exit || "",
          domains: [...(r.domains || [])],
          cidrs: [...(r.cidrs || [])],
        })),
        site_blocks: [...(draft.siteBlocks.get(client_id) || [])],
        blocks: [...(draft.blocks.get(client_id) || new Set())],
      };
    })
    .sort((a, b) => a.client_id.localeCompare(b.client_id));
}

export function buildPutClientsBody(
  draft: ClientsDraft,
  clients: ClientRow[],
): PutClientsBody {
  return {
    aliases: collectAliases(draft, clients),
    client_meta: collectClientMetaPayload(draft),
    blocks: collectBlocksPayload(draft),
    site_blocks: collectSiteBlocksPayload(draft),
    client_exits: collectClientExitsPayload(draft),
    client_routes: collectClientRoutesPayload(draft),
    rate_limits: collectRateLimitsPayload(draft),
    vless_policies: collectVlessPoliciesPayload(draft, clients),
  };
}

export function emptyRateLimit(): RateLimitDraft {
  return { download_mbit: "", upload_mbit: "" };
}
