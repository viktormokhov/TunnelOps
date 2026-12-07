/** Синхронизация Maps черновика из снимка /api/clients. */

import { clientPolicyKey, emptyRateLimit, isVlessPolicyKey } from "./payload";
import type { ClientsDraft, ClientsSnapshot } from "./types";

export function emptyDraft(): ClientsDraft {
  return {
    blocks: new Map(),
    siteBlocks: new Map(),
    exits: new Map(),
    allTraffic: new Set(),
    rateLimits: new Map(),
    enabled: new Map(),
    routes: new Map(),
    aliases: new Map(),
    icons: new Map(),
  };
}

/** Порт syncClientStateFromSettings. */
export function draftFromSnapshot(snap: ClientsSnapshot): ClientsDraft {
  const draft = emptyDraft();

  for (const row of snap.client_meta || []) {
    if (row.key && row.icon) draft.icons.set(row.key, row.icon);
  }
  for (const row of snap.clients || []) {
    const isVless = row.tunnel_type === "vless";
    const key = clientPolicyKey(row);
    if (!key) continue;
    draft.blocks.set(key, new Set(row.blocked_protocols || []));
    if (!isVless) {
      draft.rateLimits.set(key, {
        download_mbit: row.rate_limit_download ?? "",
        upload_mbit: row.rate_limit_upload ?? "",
      });
    }
    draft.siteBlocks.set(key, [...(row.blocked_sites || [])]);
    draft.exits.set(key, row.client_exit || "");
    // VLESS routes живут на клиенте; AWG — в snap.client_routes (ниже), иначе дубль.
    if (isVless && Array.isArray(row.client_routes)) {
      draft.routes.set(key, row.client_routes.map((r) => ({ ...r })));
    }
    draft.enabled.set(key, row.enabled !== false);
    if (row.alias) draft.aliases.set(key, row.alias);
    if (row.client_icon) draft.icons.set(key, row.client_icon);
  }

  for (const block of snap.blocks || []) {
    if (block.vpn_ip) {
      draft.blocks.set(block.vpn_ip, new Set(block.protocols || []));
    }
  }
  for (const block of snap.site_blocks || []) {
    if (block.vpn_ip) {
      draft.siteBlocks.set(block.vpn_ip, [...(block.domains || [])]);
    }
  }
  for (const ex of snap.client_exits || []) {
    if (!ex.vpn_ip) continue;
    draft.exits.set(ex.vpn_ip, ex.exit || "");
    if (ex.all_traffic) draft.allTraffic.add(ex.vpn_ip);
  }
  for (const row of snap.clients || []) {
    if (row.vpn_ip && row.client_exit_all_traffic) {
      draft.allTraffic.add(row.vpn_ip);
    }
    if (
      row.tunnel_type === "vless" &&
      row.client_id &&
      row.client_exit_all_traffic
    ) {
      draft.allTraffic.add(row.client_id);
    }
  }
  for (const row of snap.client_routes || []) {
    if (!row.vpn_ip || isVlessPolicyKey(row.vpn_ip)) continue;
    const list = draft.routes.get(row.vpn_ip) || [];
    list.push({ ...row });
    draft.routes.set(row.vpn_ip, list);
  }
  for (const lim of snap.rate_limits || []) {
    if (!lim.vpn_ip) continue;
    draft.rateLimits.set(lim.vpn_ip, {
      download_mbit: lim.download_mbit ?? "",
      upload_mbit: lim.upload_mbit ?? "",
    });
  }
  for (const ip of snap.disabled || []) {
    if (ip) draft.enabled.set(ip, false);
  }
  for (const a of snap.aliases || []) {
    if (a.vpn_ip && a.alias) draft.aliases.set(a.vpn_ip, a.alias);
  }

  return draft;
}

export function cloneDraft(draft: ClientsDraft): ClientsDraft {
  return {
    blocks: new Map(
      [...draft.blocks.entries()].map(([k, v]) => [k, new Set(v)]),
    ),
    siteBlocks: new Map(
      [...draft.siteBlocks.entries()].map(([k, v]) => [k, [...v]]),
    ),
    exits: new Map(draft.exits),
    allTraffic: new Set(draft.allTraffic),
    rateLimits: new Map(
      [...draft.rateLimits.entries()].map(([k, v]) => [
        k,
        { ...v },
      ]),
    ),
    enabled: new Map(draft.enabled),
    routes: new Map(
      [...draft.routes.entries()].map(([k, v]) => [
        k,
        v.map((r) => ({ ...r, domains: [...(r.domains || [])], cidrs: [...(r.cidrs || [])] })),
      ]),
    ),
    aliases: new Map(draft.aliases),
    icons: new Map(draft.icons),
  };
}

export { emptyRateLimit };
