/** Флаги политик под именем клиента. */

import type { CSSProperties, ReactNode } from "react";

import { t } from "../../i18n";
import type { RoutingSnapshot } from "../../routing/types";
import { exitInfo, rateSummary } from "./facets";
import type { ClientsDraft, ClientsSnapshot } from "./types";

type Props = {
  snap: ClientsSnapshot;
  routing: RoutingSnapshot | null;
  draft: ClientsDraft;
  policyKey: string;
  isVless: boolean;
};

export function ClientFlags({ snap, routing, draft, policyKey, isVless }: Props) {
  if (!policyKey) return null;
  const flags: ReactNode[] = [];
  const blocks = draft.blocks.get(policyKey);
  if (blocks?.size) {
    const label = isVless ? "blocks" : "nDPI";
    flags.push(
      <span
        key="blocks"
        className="client-flag client-flag-ndpi"
        title={`${label}: ${[...blocks].join(", ")}`}
      >
        {label} {blocks.size}
      </span>,
    );
  }
  const sites = draft.siteBlocks.get(policyKey) || [];
  if (sites.length) {
    flags.push(
      <span
        key="sites"
        className="client-flag client-flag-sites"
        title={`${t("common.sites")}: ${sites.join(", ")}`}
      >
        sites {sites.length}
      </span>,
    );
  }
  const exitId = draft.exits.get(policyKey) || "";
  const allTraffic = draft.allTraffic.has(policyKey);
  if (exitId) {
    const { label, color } = exitInfo(snap, routing, exitId);
    flags.push(
      <span
        key="exit"
        className={`client-flag client-flag-exit${allTraffic ? " is-all" : ""}`}
        style={color ? ({ "--flag-color": color } as CSSProperties) : undefined}
        title={`Exit: ${label}${allTraffic ? ` · ${t("clients.all_traffic")}` : ""}`}
      >
        {label}
        {allTraffic ? " · all" : ""}
      </span>,
    );
  } else if (allTraffic) {
    flags.push(
      <span
        key="all"
        className="client-flag client-flag-exit is-all"
        title={t("clients.all_traffic")}
      >
        all traffic
      </span>,
    );
  }
  if (!isVless) {
    const { text, limited } = rateSummary(draft, policyKey);
    if (limited) {
      flags.push(
        <span key="rate" className="client-flag client-flag-rate" title={t("clients.rate_limit")}>
          {text}
        </span>,
      );
    }
  }
  const routes = draft.routes.get(policyKey) || [];
  if (routes.length) {
    flags.push(
      <span
        key="routes"
        className="client-flag client-flag-routes"
        title={`${t("nav.routes")}: ${routes.length}`}
      >
        routes {routes.length}
      </span>,
    );
  }
  if (!isVless) {
    const policy = snap.access_policy || {};
    const lans = policy.lans || snap.lan_access?.lans || [];
    const lanAllow = new Set(
      lans.flatMap((l) => l.allow || []).length
        ? lans.flatMap((l) => l.allow || [])
        : policy.lan_allow || snap.lan_access?.allow || [],
    );
    if (snap.features?.lan_access && lanAllow.has(policyKey)) {
      flags.push(
        <span
          key="lan"
          className="client-flag client-flag-lan"
          title={t("clients.lan_access_short")}
        >
          LAN
        </span>,
      );
    }
    if ((policy.admin_ips || []).includes(policyKey)) {
      flags.push(
        <span
          key="admin"
          className="client-flag client-flag-admin"
          title={t("clients.admin_access_slash")}
        >
          admin
        </span>,
      );
    }
  }
  return flags.length ? <span className="client-flags">{flags}</span> : null;
}
