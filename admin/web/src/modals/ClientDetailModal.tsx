/** Карточка клиента: алиас, выход, доступ и переходы к политикам. */

import { useState, type ReactNode } from "react";

import { api } from "../api";
import { t } from "../i18n";
import type { RoutingSnapshot } from "../routing/types";
import { useShell } from "../shell/ShellContext";
import { exitInfo, rateSummary, type ProtoCfg } from "../tabs/clients/facets";
import { cloneDraft } from "../tabs/clients/draft";
import type { AccessPolicy, ClientIcon, ClientsDraft, ClientsSnapshot } from "../tabs/clients/types";
import { withBusy } from "../ui/busy";
import { Modal } from "../ui/Modal";

export type DetailTarget = {
  vpnIp: string;
  name: string;
  clientId: string;
  reserved: boolean;
  tunnelType: string;
};

export type SubKind = "block" | "sites-block" | "rate" | "routes" | "sites" | "dest";

type Props = {
  snap: ClientsSnapshot;
  routing: RoutingSnapshot | null;
  draft: ClientsDraft;
  target: DetailTarget;
  vlessCfg: ProtoCfg;
  awgCfg: ProtoCfg;
  wgCfg: ProtoCfg;
  patchSnap: (patch: Partial<ClientsSnapshot>) => void;
  onOpen: (kind: SubKind, key: string) => void;
  onConfig: () => void;
  onDeleted: (label: string) => void;
  onStatus: (msg: string) => void;
  onDone: (source: ClientsDraft) => void;
  onClose: () => void;
};

const CLIENT_ICON_VALUES = ["computer", "server", "router", "phone"] as const;

const ico = (children: ReactNode) => (
  <svg className="cd-ico" viewBox="0 0 24 24" aria-hidden="true">
    {children}
  </svg>
);

const ICONS = {
  routes: ico(
    <>
      <circle cx="6" cy="6" r="2.25" />
      <circle cx="6" cy="18" r="2.25" />
      <circle cx="18" cy="12" r="2.25" />
      <path d="M8.3 7.3 15.4 11.1M8.3 16.7 15.4 12.9" />
    </>,
  ),
  block: ico(
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M7.2 7.2 16.8 16.8" />
    </>,
  ),
  sites: ico(
    <>
      <path d="M9.5 14.5a4 4 0 0 1 0-5.7l1.8-1.8a4 4 0 0 1 5.7 5.7l-.9.9" />
      <path d="M14.5 9.5a4 4 0 0 1 0 5.7l-1.8 1.8a4 4 0 1 1-5.7-5.7l.9-.9" />
    </>,
  ),
  rate: ico(
    <>
      <circle cx="12" cy="13" r="7" />
      <path d="M12 13V9.5M12 4.5v1.2M9.5 5.3l.7 1.1M14.5 5.3l-.7 1.1" />
    </>,
  ),
  top: ico(<path d="M5 19V11M10.5 19V7M16 19v-5M21 19H3" />),
  dest: ico(
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16M12 4a14 14 0 0 1 0 16M12 4a14 14 0 0 0 0 16" />
    </>,
  ),
  cfg: ico(
    <>
      <rect x="6" y="4" width="12" height="16" rx="2" />
      <path d="M9 9h6M9 12.5h6M9 16h4" />
    </>,
  ),
};

type NavProps = {
  icon: ReactNode;
  label: string;
  hint?: string;
  badge?: string;
  badgeClass?: string;
  extraClass?: string;
  onClick: () => void;
};

function NavItem({ icon, label, hint, badge, badgeClass, extraClass, onClick }: NavProps) {
  return (
    <button
      type="button"
      className={`cd-nav-item${extraClass ? ` ${extraClass}` : ""}`}
      onClick={onClick}
    >
      <span className="cd-nav-ico" aria-hidden="true">
        {icon}
      </span>
      <span className="cd-nav-main">
        <span className="cd-nav-label">{label}</span>
        {hint ? <span className="cd-nav-hint">{hint}</span> : null}
      </span>
      {badge != null ? (
        <span className={`cd-nav-badge${badgeClass ? ` ${badgeClass}` : ""}`}>{badge}</span>
      ) : null}
    </button>
  );
}

function NavGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="cd-nav-group">
      <h4 className="client-detail-section-title">{title}</h4>
      <div className="client-detail-nav">{children}</div>
    </div>
  );
}

function Toggle({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="client-detail-all-traffic">
      <input
        type="checkbox"
        className="ui-toggle"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="toggle-ui" aria-hidden="true" />
      <span className="client-detail-all-traffic-text">{label}</span>
    </label>
  );
}

function badgeOf(count: number, warn = true): { badge: string; badgeClass: string } {
  return {
    badge: String(count),
    badgeClass: count ? `has-value${warn ? " is-warn" : ""}` : "",
  };
}

function ClientIconGlyph({ icon }: { icon: ClientIcon }) {
  if (icon === "server") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M4 4h16v6H4V4zm0 10h16v6H4v-6zm3 2a1.25 1.25 0 1 0 0 2.5A1.25 1.25 0 0 0 7 16zm0-10a1.25 1.25 0 1 0 0 2.5A1.25 1.25 0 0 0 7 6zm3 1h7v1.5h-7V7zm0 10h7v1.5h-7V17z" />
      </svg>
    );
  }
  if (icon === "router") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M5 9.5h14a3 3 0 0 1 3 3V16h-2v-1H4v1H2v-3.5a3 3 0 0 1 3-3ZM6.5 12a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm4 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm6-6h2.2A3.3 3.3 0 0 0 12 2.8 3.3 3.3 0 0 0 5.3 6h2.2a5.3 5.3 0 0 1 9 0Zm-3.5 0h-2A1.8 1.8 0 0 1 12 4.8c.4 0 .76.13 1.05.35.42.32.74.76.95 1.25Z" />
      </svg>
    );
  }
  if (icon === "phone") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M7 2.75h10A2.25 2.25 0 0 1 19.25 5v14A2.25 2.25 0 0 1 17 21.25H7A2.25 2.25 0 0 1 4.75 19V5A2.25 2.25 0 0 1 7 2.75Zm0 1.5A.75.75 0 0 0 6.25 5v14c0 .41.34.75.75.75h10c.41 0 .75-.34.75-.75V5a.75.75 0 0 0-.75-.75H7Zm4.25 13.5h1.5v.75h-1.5v-.75Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M4 5.25A2.25 2.25 0 0 1 6.25 3h11.5A2.25 2.25 0 0 1 20 5.25v8.5A2.25 2.25 0 0 1 17.75 16H13v2h3v1.5H8V18h3v-2H6.25A2.25 2.25 0 0 1 4 13.75v-8.5Zm2.25-.75a.75.75 0 0 0-.75.75v8.5c0 .41.34.75.75.75h11.5c.41 0 .75-.34.75-.75v-8.5a.75.75 0 0 0-.75-.75H6.25Z" />
    </svg>
  );
}

export function ClientDetailModal({
  snap,
  routing,
  draft,
  target,
  vlessCfg,
  awgCfg,
  wgCfg,
  patchSnap,
  onOpen,
  onConfig,
  onDeleted,
  onStatus,
  onDone,
  onClose,
}: Props) {
  const { boot, showError } = useShell();
  const [busy, setBusy] = useState(false);

  const clients = snap.clients || [];
  const { clientId, reserved } = target;
  const row =
    clients.find((c) => clientId && c.client_id === clientId) ||
    clients.find((c) => target.vpnIp && c.vpn_ip === target.vpnIp) ||
    null;
  const isVless =
    target.tunnelType === "vless" || row?.tunnel_type === "vless" || (!target.vpnIp && !!clientId);
  const vpnIp = target.vpnIp || (isVless ? row?.vpn_ip || "" : "");
  const policyKey = isVless ? clientId : vpnIp;
  const draftKey = policyKey || vpnIp || clientId;
  const display = target.name || row?.amnezia_name || row?.display_name || vpnIp || clientId;
  const vlessOff = isVless && !vlessCfg.enabled;

  const [alias, setAlias] = useState(draft.aliases.get(draftKey) ?? row?.alias ?? "");
  const [icon, setIcon] = useState<ClientIcon>(draft.icons.get(draftKey) ?? row?.client_icon ?? "computer");
  const [selectedExit, setSelectedExit] = useState(draft.exits.get(policyKey) || "");
  const [allTraffic, setAllTraffic] = useState(draft.allTraffic.has(policyKey));

  const policy = snap.access_policy || {};
  const lanFeature = !!(snap.features?.lan_access ?? boot?.enable_lan_access);
  const lanAllow = new Set(policy.lan_allow || snap.lan_access?.allow || []);
  const adminIps = new Set(policy.admin_ips || []);
  const cidr = policy.lan_cidr || snap.lan_access?.cidr || "";
  const [lanCidr, setLanCidr] = useState(cidr);

  const choices = snap.route_choices || routing?.route_choices || [];
  const defaultId = snap.default_exit || routing?.default_exit || "";
  const defaultLabel = defaultId ? exitInfo(snap, routing, defaultId).label : "default";

  const blockCount = draft.blocks.get(policyKey)?.size || 0;
  const siteCount = draft.siteBlocks.get(policyKey)?.length || 0;
  const routesCount = draft.routes.get(policyKey)?.length || 0;
  const rateKey = vpnIp || policyKey;
  const rate = rateSummary(draft, rateKey);

  const applyPolicyPatch = (
    data: { policy?: AccessPolicy; lan_access?: ClientsSnapshot["lan_access"] } | null,
  ) => {
    if (!data) return;
    const patch: Partial<ClientsSnapshot> = {};
    if (data.policy) patch.access_policy = data.policy;
    if (data.lan_access) patch.lan_access = data.lan_access;
    else if (data.policy) {
      patch.lan_access = { cidr: data.policy.lan_cidr, allow: data.policy.lan_allow };
    }
    patchSnap(patch);
    if (data.policy?.lan_cidr) setLanCidr(data.policy.lan_cidr);
  };

  const toggleAccess = async (kind: "lan-access" | "admin-access", enabled: boolean) => {
    if (!vpnIp) return;
    try {
      const data = (await api(`/api/clients/${encodeURIComponent(vpnIp)}/${kind}`, {
        method: "POST",
        body: JSON.stringify({ enabled }),
      })) as { policy?: AccessPolicy; lan_access?: ClientsSnapshot["lan_access"] } | null;
      applyPolicyPatch(data);
      const key = kind === "lan-access" ? "lan" : "admin";
      onStatus(t(`clients.${key}_${enabled ? "on" : "off"}`));
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    }
  };

  const saveLanCidr = async () => {
    const next = lanCidr.trim();
    if (!next || next === cidr) return;
    try {
      const data = (await api("/api/settings/access-policy", {
        method: "PUT",
        body: JSON.stringify({ lan_cidr: next }),
      })) as { ok?: boolean; policy?: AccessPolicy } | null;
      if (!data?.ok) {
        showError(t("common.error"));
        return;
      }
      applyPolicyPatch(data);
      onStatus(t("common.saved"));
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    }
  };

  const onDelete = () => {
    const label = display || clientId.slice(0, 12);
    const suffix = isVless ? t("clients.delete_vless_suffix") : t("clients.delete_amnezia_suffix");
    if (!window.confirm(`${t("clients.delete_prefix")}${label}${suffix}`)) return;
    withBusy(busy, setBusy, async () => {
      const data = (await api("/api/amnezia/clients/delete", {
        method: "POST",
        body: JSON.stringify({ client_id: clientId }),
      })) as { ok?: boolean; error?: string; message?: string } | null;
      if (!data?.ok) {
        throw new Error(data?.error || data?.message || t("clients.delete_not_confirmed"));
      }
      onDeleted(`${label}${vpnIp ? ` (${vpnIp})` : ""}`);
    }).catch((err) =>
      showError(`${t("clients.delete_failed")}${err instanceof Error ? err.message : err}`),
    );
  };

  const onDoneClick = () => {
    const next = cloneDraft(draft);
    const nextAlias = alias.trim();
    const baseAlias = (draft.aliases.get(draftKey) ?? row?.alias ?? "").trim();
    if (draftKey && nextAlias !== baseAlias) {
      if (nextAlias) next.aliases.set(draftKey, nextAlias);
      else next.aliases.delete(draftKey);
    }
    if (draftKey) {
      next.icons.set(draftKey, icon);
    }
    if (policyKey) {
      if (selectedExit) next.exits.set(policyKey, selectedExit);
      else next.exits.delete(policyKey);
      if (allTraffic) next.allTraffic.add(policyKey);
      else next.allTraffic.delete(policyKey);
    }
    onDone(next);
  };

  const tunnelBadge =
    row?.tunnel_type === "wireguard"
      ? `WG :${wgCfg.listen_port || "—"}`
      : `AWG :${awgCfg.listen_port || "—"}`;

  const meta = isVless ? (
    <div className="cd-meta-stack">
      <div className="cd-meta-ip">
        {vlessCfg.endpoint_host
          ? `${vlessCfg.endpoint_host}:${vlessCfg.listen_port || "—"}`
          : `VLESS :${vlessCfg.listen_port || "—"}`}
      </div>
      <div className="cd-meta-line">
        {vlessOff ? (
          <span className="cd-lan-badge is-danger">{t("clients.proto_off")}</span>
        ) : (
          <span className="cd-lan-badge">VLESS :{vlessCfg.listen_port || "—"}</span>
        )}
        <span className="cd-lan-desc">
          {row?.allow_share ? t("clients.share_on") : t("clients.share_off")}
        </span>
      </div>
    </div>
  ) : (lanFeature && lanAllow.has(vpnIp)) || adminIps.has(vpnIp) ? (
    <div className="cd-meta-stack">
      <div className="cd-meta-ip">{vpnIp}</div>
      <div className="cd-meta-line">
        <span className="cd-lan-badge">{tunnelBadge}</span>
      </div>
      {lanFeature && lanAllow.has(vpnIp) ? (
        <div className="cd-meta-line" title={t("clients.lan_access_short")}>
          <span className="cd-lan-badge">LAN</span>
          <span className="cd-lan-desc">
            {cidr ? `${t("clients.lan_access_sp")}${cidr}` : t("clients.lan_access_short")}
          </span>
        </div>
      ) : null}
      {adminIps.has(vpnIp) ? (
        <div className="cd-meta-line">
          <span className="cd-lan-badge">admin</span>
          <span className="cd-lan-desc">{t("clients.admin_access_slash")}</span>
        </div>
      ) : null}
    </div>
  ) : (
    <div className="cd-meta-stack">
      <div className="cd-meta-ip">{vpnIp}</div>
      <div className="cd-meta-line">
        <span className="cd-lan-badge">{tunnelBadge}</span>
      </div>
    </div>
  );

  const cardClass = `client-detail-card${isVless ? " is-vless-policy" : ""}${vlessOff ? " is-proto-offline" : ""}`;

  return (
    <Modal
      id="client-detail-modal"
      title={display}
      meta={meta}
      cardClass={cardClass}
      onClose={onClose}
    >
      <div className="client-detail-body">
        <section className="client-detail-section">
          <div className="client-detail-grid">
            <label className="ui-field">
              <span className="ui-field-label">{t("common.alias")}</span>
              <input
                type="text"
                placeholder={t("common.optional")}
                autoComplete="off"
                disabled={isVless}
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
              />
            </label>
            <div className="ui-field">
              <span className="ui-field-label">Icon</span>
              <div className="client-icon-picker" role="group" aria-label="Client icon">
                {CLIENT_ICON_VALUES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`client-icon-choice${icon === value ? " is-active" : ""}`}
                    onClick={() => setIcon(value)}
                  >
                    <span className={`client-device-icon is-${value}`} aria-hidden="true">
                      <ClientIconGlyph icon={value} />
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <label className="ui-field">
              <span className="ui-field-label">{t("common.exit")}</span>
              <select
                className="ui-select"
                disabled={!policyKey}
                value={selectedExit}
                onChange={(e) => setSelectedExit(e.target.value)}
              >
                <option value="">{`${t("common.default")} · ${defaultLabel}`}</option>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label || c.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Toggle
            checked={allTraffic}
            label={t("clients.all_traffic")}
            onChange={setAllTraffic}
          />
          {!isVless && lanFeature ? (
            <>
              <Toggle
                checked={lanAllow.has(vpnIp)}
                label={t("clients.lan_access")}
                onChange={(on) => void toggleAccess("lan-access", on)}
              />
              <label className="ui-field" style={{ marginTop: "0.45rem" }}>
                <span className="ui-field-label">{t("settings.home_cidr")}</span>
                <input
                  type="text"
                  value={lanCidr}
                  onChange={(e) => setLanCidr(e.target.value)}
                  onBlur={() => void saveLanCidr()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveLanCidr();
                    }
                  }}
                  placeholder="192.168.0.0/16"
                  autoComplete="off"
                />
              </label>
            </>
          ) : null}
          {!isVless && vpnIp ? (
            <Toggle
              checked={adminIps.has(vpnIp)}
              label={t("clients.admin_access")}
              onChange={(on) => void toggleAccess("admin-access", on)}
            />
          ) : null}
        </section>
        <section className="client-detail-section">
          <h4 className="client-detail-section-title">{t("common.manage")}</h4>
          <div className="client-detail-nav" id="client-detail-actions">
            <NavGroup title={t("common.policy")}>
              <NavItem
                icon={ICONS.routes}
                label={t("nav.routes")}
                hint={t("clients.domains_presets")}
                {...badgeOf(routesCount, false)}
                onClick={() => onOpen("routes", policyKey || vpnIp)}
              />
              <NavItem
                icon={ICONS.block}
                label={t("blocks.title")}
                hint={isVless ? t("clients.vless_blocks_hint") : t("blocks.ndpi")}
                {...badgeOf(blockCount)}
                onClick={() => onOpen("block", policyKey || vpnIp)}
              />
              <NavItem
                icon={ICONS.sites}
                label={t("common.sites")}
                hint={t("blocks.domain_list")}
                {...badgeOf(siteCount)}
                onClick={() => onOpen("sites-block", policyKey || vpnIp)}
              />
              <NavItem
                icon={ICONS.rate}
                label={t("common.limit")}
                hint={rate.limited ? `${rate.text} Mbit/s` : t("clients.no_limit")}
                badge={rate.text}
                badgeClass={rate.limited ? "has-value is-accent" : ""}
                extraClass={`rate-limit-open-btn${rate.limited ? " is-limited" : ""}`}
                onClick={() => rateKey && onOpen("rate", rateKey)}
              />
            </NavGroup>
            <NavGroup title={t("nav.overview")}>
              <NavItem
                icon={ICONS.top}
                label={t("clients.top_sites")}
                hint={t("traffic.by_amount")}
                onClick={() => onOpen("sites", policyKey || vpnIp)}
              />
              <NavItem
                icon={ICONS.dest}
                label={t("common.addresses")}
                hint={t("clients.dest_history")}
                onClick={() => rateKey && onOpen("dest", rateKey)}
              />
            </NavGroup>
            {clientId ? (
              <NavGroup title={t("common.access")}>
                <NavItem
                  icon={ICONS.cfg}
                  label={t("common.config")}
                  hint={vlessOff ? t("clients.vless_cfg_off_hint") : t("config.link_qr")}
                  badge={vlessOff ? "!" : undefined}
                  badgeClass={vlessOff ? "has-value is-warn" : ""}
                  onClick={onConfig}
                />
              </NavGroup>
            ) : null}
          </div>
        </section>
      </div>
      <footer className="modal-footer client-detail-footer">
        <div className="client-detail-danger">
          {clientId && !reserved ? (
            <button type="button" className="cd-danger-btn" disabled={busy} onClick={onDelete}>
              {`${t("common.delete")} ${t("common.client_lower")}`}
            </button>
          ) : null}
        </div>
        <button type="button" className="primary" onClick={onDoneClick}>
          {t("common.done")}
        </button>
      </footer>
    </Modal>
  );
}
