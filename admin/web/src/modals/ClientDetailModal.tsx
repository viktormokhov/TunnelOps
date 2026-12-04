/** Карточка клиента: алиас, выход, доступ и переходы к политикам. */

import { useState, type ReactNode } from "react";

import { api } from "../api";
import { t } from "../i18n";
import { routeBadgeClass } from "../routing/badges";
import type { RoutingSnapshot } from "../routing/types";
import { useShell } from "../shell/ShellContext";
import { CLIENT_ICON_VALUES, ClientIconGlyph } from "../tabs/clients/clientIcons";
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

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

const ico = (children: ReactNode) => (
  <svg className="cd-ico" viewBox="0 0 24 24" aria-hidden="true">
    {children}
  </svg>
);

const ICONS = {
  routes: ico(
    <>
      <circle cx="6" cy="6" r="2.2" {...stroke} />
      <circle cx="6" cy="18" r="2.2" {...stroke} />
      <circle cx="18" cy="12" r="2.2" {...stroke} />
      <path d="M8.2 7.2 15.5 11.1M8.2 16.8 15.5 12.9" {...stroke} />
    </>,
  ),
  block: ico(
    <>
      <circle cx="12" cy="12" r="8" {...stroke} />
      <path d="M7.5 7.5 16.5 16.5" {...stroke} />
    </>,
  ),
  sites: ico(
    <>
      <path d="M10 13a3.5 3.5 0 0 1 0-5l1.5-1.5a3.5 3.5 0 0 1 5 5L15 13" {...stroke} />
      <path d="M14 11a3.5 3.5 0 0 1 0 5L12.5 17.5a3.5 3.5 0 0 1-5-5L9 11" {...stroke} />
    </>,
  ),
  rate: ico(
    <>
      <path d="M12 20a7 7 0 1 0-7-7" {...stroke} />
      <path d="M12 13V8M12 3.5v1.5M9.2 4.5l.8 1.2M14.8 4.5l-.8 1.2" {...stroke} />
    </>,
  ),
  top: ico(<path d="M4 19V10M9.5 19V6M15 19v-7M20 19H3" {...stroke} />),
  dest: ico(
    <>
      <circle cx="12" cy="12" r="8" {...stroke} />
      <path d="M4 12h16M12 4c2.5 2.8 2.5 13.2 0 16M12 4c-2.5 2.8-2.5 13.2 0 16" {...stroke} />
    </>,
  ),
  cfg: ico(
    <>
      <rect x="6" y="3.5" width="12" height="17" rx="2" {...stroke} />
      <path d="M9 8h6M9 12h6M9 16h4" {...stroke} />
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
  const defaultExit = exitInfo(snap, routing, defaultId);
  const defaultLabel = defaultId ? defaultExit.label : "default";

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

  const title = (
    <span className="cd-title-row">
      <span className="cd-title-name">{display}</span>
      {isVless ? (
        vlessOff ? (
          <span className="cd-lan-badge is-danger">{t("clients.proto_off")}</span>
        ) : (
          <span className="cd-lan-badge">VLESS :{vlessCfg.listen_port || "—"}</span>
        )
      ) : (
        <span className="cd-lan-badge">{tunnelBadge}</span>
      )}
      {!isVless && lanFeature && lanAllow.has(vpnIp) ? (
        <span className="cd-lan-badge">LAN</span>
      ) : null}
      {!isVless && adminIps.has(vpnIp) ? <span className="cd-lan-badge">admin</span> : null}
    </span>
  );

  const meta = isVless ? (
    <div className="cd-meta-line">
      <span className="cd-meta-ip">
        {vlessCfg.endpoint_host
          ? `${vlessCfg.endpoint_host}:${vlessCfg.listen_port || "—"}`
          : `VLESS :${vlessCfg.listen_port || "—"}`}
      </span>
      <span className="cd-lan-desc">
        {row?.allow_share ? t("clients.share_on") : t("clients.share_off")}
      </span>
    </div>
  ) : (
    <div className="cd-meta-line">
      <span className="cd-meta-ip">{vpnIp}</span>
      {lanFeature && lanAllow.has(vpnIp) && cidr ? (
        <span className="cd-lan-desc">{cidr}</span>
      ) : null}
    </div>
  );

  const cardClass = `client-detail-card${isVless ? " is-vless-policy" : ""}${vlessOff ? " is-proto-offline" : ""}`;

  return (
    <Modal
      id="client-detail-modal"
      title={title}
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
              <span className="ui-field-label">{t("clients.device")}</span>
              <div className="client-icon-picker" role="group" aria-label={t("clients.device")}>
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
            <div className="ui-field cd-exit-field">
              <span className="ui-field-label">{t("common.exit")}</span>
              <div
                className="domain-exit-options cd-exit-options"
                role="radiogroup"
                aria-label={t("common.exit")}
              >
                <label
                  className={`domain-exit-option ${routeBadgeClass(defaultId || "direct")}`}
                  style={
                    defaultExit.color
                      ? { ["--exit-color" as string]: defaultExit.color }
                      : undefined
                  }
                >
                  <input
                    type="radio"
                    name="client-detail-exit"
                    value=""
                    disabled={!policyKey}
                    checked={!selectedExit}
                    onChange={() => setSelectedExit("")}
                  />
                  <span className="domain-exit-option-body">
                    <span className="domain-exit-label">
                      {`${t("common.default")} · ${defaultLabel}`}
                    </span>
                  </span>
                </label>
                {choices.map((c) => {
                  const info = exitInfo(snap, routing, c.id);
                  return (
                    <label
                      key={c.id}
                      className={`domain-exit-option ${routeBadgeClass(c.id)}`}
                      style={
                        info.color ? { ["--exit-color" as string]: info.color } : undefined
                      }
                    >
                      <input
                        type="radio"
                        name="client-detail-exit"
                        value={c.id}
                        disabled={!policyKey}
                        checked={selectedExit === c.id}
                        onChange={() => setSelectedExit(c.id)}
                      />
                      <span className="domain-exit-option-body">
                        <span className="domain-exit-label">{c.label || c.id}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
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
