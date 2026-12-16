/** Карточка клиента: алиас, выход, доступ и переходы к политикам. */

import { useRef, useState, type ReactNode } from "react";

import { api } from "../api";
import { t } from "../i18n";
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
  const [deletePhase, setDeletePhase] = useState<"idle" | "confirm" | "working">("idle");
  const [deleteHint, setDeleteHint] = useState("");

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
  const lans = policy.lans || snap.lan_access?.lans || [];
  const lanAllow = new Set(
    lans.flatMap((l) => l.allow || []).length
      ? lans.flatMap((l) => l.allow || [])
      : policy.lan_allow || snap.lan_access?.allow || [],
  );
  const adminIps = new Set(policy.admin_ips || []);
  const myLan = lans.find((l) => l.gateway === vpnIp);
  const accessLans = lans.filter((l) => (l.allow || []).includes(vpnIp));
  const [behindCidr, setBehindCidr] = useState(myLan?.cidr || "");
  const [lanPending, setLanPending] = useState(false);
  const [openSlots, setOpenSlots] = useState(0);
  const lanBusy = useRef(false);
  const lanOn = lanAllow.has(vpnIp);
  const showLanGateways = lanOn || lanPending;
  const canAnnounceLan = icon === "server" || icon === "router";
  const gatewayChoices = lans.filter((l) => l.gateway && l.cidr && l.gateway !== vpnIp);
  const savedGateways = accessLans.map((l) => l.gateway || "").filter(Boolean);
  const gatewayRows = showLanGateways
    ? savedGateways.length || openSlots
      ? [...savedGateways, ...Array.from({ length: Math.max(0, openSlots) }, () => "")]
      : [""]
    : [];
  const unusedGateways = gatewayChoices.filter((l) => !savedGateways.includes(l.gateway || ""));

  const choices = snap.route_choices || routing?.route_choices || [];
  const defaultId = snap.default_exit || routing?.default_exit || "";
  const defaultExit = exitInfo(snap, routing, defaultId);
  const defaultLabel = defaultId ? defaultExit.label : "default";
  // Пункт «Default · …» уже покрывает default_exit — не дублировать ту же ноду ниже.
  const exitOptions = choices.filter((c) => {
    const id = String(c.id || "").trim().toLowerCase();
    if (!id) return false;
    if (defaultId && id === String(defaultId).trim().toLowerCase()) return false;
    return true;
  });
  const selectedExitInfo = selectedExit
    ? exitInfo(snap, routing, selectedExit)
    : defaultExit;

  const blockCount = draft.blocks.get(policyKey)?.size || 0;
  const siteCount = draft.siteBlocks.get(policyKey)?.length || 0;
  const routesCount = draft.routes.get(policyKey)?.length || 0;
  const rateKey = vpnIp || policyKey;
  const rate = rateSummary(draft, rateKey);

  const peerLabel = (ip: string) => {
    const row = (snap.clients || []).find((c) => (c.vpn_ip || "") === ip);
    if (!row) return ip;
    return (
      row.alias ||
      row.display_name ||
      row.amnezia_name ||
      ip
    );
  };

  const applyPolicyPatch = (
    data: { policy?: AccessPolicy; lan_access?: ClientsSnapshot["lan_access"] } | null,
  ) => {
    if (!data) return;
    const patch: Partial<ClientsSnapshot> = {};
    if (data.policy) patch.access_policy = data.policy;
    if (data.lan_access) patch.lan_access = data.lan_access;
    else if (data.policy) {
      patch.lan_access = {
        cidr: data.policy.lan_cidr,
        allow: data.policy.lan_allow,
        lans: data.policy.lans,
      };
    }
    patchSnap(patch);
    const nextLans = data.policy?.lans || data.lan_access?.lans || [];
    const nextMine = nextLans.find((l) => l.gateway === vpnIp);
    setBehindCidr(nextMine?.cidr || "");
  };

  const optimisticLan = (
    ops: { enabled: boolean; gateway?: string }[],
  ) => {
    const base = snap.access_policy || {};
    let nextLans = (base.lans || lans).map((lan) => ({
      ...lan,
      allow: [...(lan.allow || [])],
    }));
    for (const op of ops) {
      const gw = op.gateway || "";
      nextLans = nextLans.map((lan) => {
        const allow = new Set(lan.allow || []);
        if (!op.enabled) {
          if (!gw || lan.gateway === gw) allow.delete(vpnIp);
        } else if (gw && lan.gateway === gw) {
          allow.add(vpnIp);
        }
        return { ...lan, allow: [...allow] };
      });
    }
    const allowAll = [...new Set(nextLans.flatMap((l) => l.allow || []))];
    applyPolicyPatch({
      policy: {
        ...base,
        lans: nextLans,
        lan_allow: allowAll,
        lan_cidr: nextLans[0]?.cidr || base.lan_cidr,
      },
    });
  };

  const toggleAccess = async (
    kind: "lan-access" | "admin-access",
    enabled: boolean,
    gateway?: string,
  ) => {
    if (!vpnIp) return;
    if (kind === "lan-access" && lanBusy.current) return;
    try {
      const body: Record<string, unknown> = { enabled };
      if (kind === "lan-access") {
        let gw = gateway || "";
        if (enabled && !gw) {
          if (gatewayChoices.length === 1) gw = gatewayChoices[0].gateway || "";
          else {
            setLanPending(true);
            setOpenSlots(0);
            return;
          }
        }
        if (!enabled && !gw) {
          setLanPending(false);
          setOpenSlots(0);
        }
        if (gw) body.gateway = gw;
        lanBusy.current = true;
        optimisticLan([{ enabled, gateway: gw || undefined }]);
        if (enabled) {
          setLanPending(false);
          if (gateway) setOpenSlots((n) => Math.max(0, n - 1));
        }
      }
      const data = (await api(`/api/clients/${encodeURIComponent(vpnIp)}/${kind}`, {
        method: "POST",
        body: JSON.stringify(body),
      })) as { policy?: AccessPolicy; lan_access?: ClientsSnapshot["lan_access"] } | null;
      applyPolicyPatch(data);
      const key = kind === "lan-access" ? "lan" : "admin";
      onStatus(t(`clients.${key}_${enabled ? "on" : "off"}`));
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    } finally {
      if (kind === "lan-access") lanBusy.current = false;
    }
  };

  const onLanGatewayPick = (prev: string, next: string) => {
    if (!vpnIp || prev === next || lanBusy.current) return;
    void (async () => {
      lanBusy.current = true;
      try {
        const ops: { enabled: boolean; gateway?: string }[] = [];
        if (prev) ops.push({ enabled: false, gateway: prev });
        if (next) ops.push({ enabled: true, gateway: next });
        if (ops.length) optimisticLan(ops);
        if (next) {
          setLanPending(false);
          setOpenSlots((n) => Math.max(0, n - (prev ? 0 : 1)));
        }
        if (prev) {
          await api(`/api/clients/${encodeURIComponent(vpnIp)}/lan-access`, {
            method: "POST",
            body: JSON.stringify({ enabled: false, gateway: prev }),
          });
        }
        if (next) {
          const data = (await api(`/api/clients/${encodeURIComponent(vpnIp)}/lan-access`, {
            method: "POST",
            body: JSON.stringify({ enabled: true, gateway: next }),
          })) as { policy?: AccessPolicy; lan_access?: ClientsSnapshot["lan_access"] } | null;
          applyPolicyPatch(data);
          onStatus(t("clients.lan_on"));
        }
      } catch (err) {
        showError(String(err instanceof Error ? err.message : err));
      } finally {
        lanBusy.current = false;
      }
    })();
  };

  const saveBehindCidr = async () => {
    if (!vpnIp) return;
    const next = behindCidr.trim();
    const prev = myLan?.cidr || "";
    if (next === prev) return;
    try {
      const data = (await api(`/api/clients/${encodeURIComponent(vpnIp)}/lan-gateway`, {
        method: "PUT",
        body: JSON.stringify({ cidr: next }),
      })) as { ok?: boolean; policy?: AccessPolicy; lan_access?: ClientsSnapshot["lan_access"] } | null;
      if (!data?.ok) {
        showError(t("common.error"));
        return;
      }
      applyPolicyPatch(data);
      onStatus(next ? t("clients.lan_gateway_saved") : t("clients.lan_gateway_cleared"));
    } catch (err) {
      showError(String(err instanceof Error ? err.message : err));
    }
  };

  const onDelete = () => {
    const label = display || clientId.slice(0, 12);
    if (deletePhase === "idle") {
      setDeletePhase("confirm");
      setDeleteHint(
        `${t("clients.delete_prefix")}${label}${
          isVless ? t("clients.delete_vless_suffix") : t("clients.delete_amnezia_suffix")
        }`,
      );
      return;
    }
    if (deletePhase !== "confirm") return;
    setDeletePhase("working");
    setDeleteHint(t("clients.deleting_peer"));
    withBusy(busy, setBusy, async () => {
      setDeleteHint(t("clients.deleting_apply"));
      const data = (await api("/api/amnezia/clients/delete", {
        method: "POST",
        body: JSON.stringify({ client_id: clientId }),
      })) as { ok?: boolean; error?: string; message?: string } | null;
      if (!data?.ok) {
        throw new Error(data?.error || data?.message || t("clients.delete_not_confirmed"));
      }
      setDeleteHint(t("clients.deleting_done"));
      onDeleted(`${label}${vpnIp ? ` (${vpnIp})` : ""}`);
    }).catch((err) => {
      setDeletePhase("confirm");
      setDeleteHint("");
      showError(`${t("clients.delete_failed")}${err instanceof Error ? err.message : err}`);
    });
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
      {lanFeature && lanOn ? (
        <span className="cd-lan-desc">
          {accessLans.map((l) => l.cidr).filter(Boolean).join(" · ") ||
            myLan?.cidr ||
            t("clients.lan_access_short")}
        </span>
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
              <div className="cd-exit-select-row">
                {selectedExitInfo.flag ? (
                  <img
                    className="exit-flag-round"
                    src={`https://flagcdn.com/w80/${selectedExitInfo.flag}.png`}
                    alt=""
                    width={18}
                    height={18}
                    loading="lazy"
                  />
                ) : (
                  <span
                    className={`cd-exit-dot${selectedExitInfo.color ? " is-on" : ""}`}
                    style={
                      selectedExitInfo.color
                        ? { background: selectedExitInfo.color }
                        : undefined
                    }
                    aria-hidden="true"
                  />
                )}
                <select
                  className="ui-select cd-exit-select"
                  disabled={!policyKey}
                  value={selectedExit}
                  onChange={(e) => setSelectedExit(e.target.value)}
                >
                  <option value="">{`${t("common.default")} · ${defaultLabel}`}</option>
                  {exitOptions.map((c) => {
                    const info = exitInfo(snap, routing, c.id);
                    const flag = (info.flag || "").toLowerCase();
                    const prefix = flag ? `${flag.toUpperCase()} · ` : "";
                    return (
                      <option key={c.id} value={c.id}>
                        {prefix}
                        {c.label || c.id}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
          </div>
          <Toggle
            checked={allTraffic}
            label={t("clients.all_traffic")}
            onChange={setAllTraffic}
          />
          {!isVless && vpnIp ? (
            <Toggle
              checked={adminIps.has(vpnIp)}
              label={t("clients.admin_access")}
              onChange={(on) => void toggleAccess("admin-access", on)}
            />
          ) : null}
          {!isVless && lanFeature && vpnIp ? (
            <>
              <Toggle
                checked={showLanGateways}
                label={t("clients.lan_access")}
                onChange={(on) => void toggleAccess("lan-access", on)}
              />
              {showLanGateways ? (
                <div className="cd-lan-gateways">
                  {gatewayRows.map((gw, idx) => {
                    const options = gatewayChoices.filter(
                      (l) => l.gateway === gw || !savedGateways.includes(l.gateway || ""),
                    );
                    const showRemove = Boolean(gw) || gatewayRows.length > 1;
                    return (
                      <div className="cd-lan-gateway-row" key={gw || `new-${idx}`}>
                        <select
                          className="ui-select cd-exit-select"
                          value={gw}
                          aria-label={t("clients.lan_gateway")}
                          onChange={(e) => onLanGatewayPick(gw, e.target.value)}
                        >
                          <option value="">{t("clients.lan_gateway_pick")}</option>
                          {options.map((l) => (
                            <option key={l.gateway} value={l.gateway}>
                              {peerLabel(l.gateway || "")} · {l.cidr}
                            </option>
                          ))}
                        </select>
                        {showRemove ? (
                          <button
                            type="button"
                            className="cd-lan-gw-x"
                            title={t("clients.lan_gateway_remove")}
                            aria-label={t("clients.lan_gateway_remove")}
                            onClick={() => {
                              if (gw) void toggleAccess("lan-access", false, gw);
                              else setOpenSlots((n) => Math.max(0, n - 1));
                            }}
                          >
                            ×
                          </button>
                        ) : (
                          <span className="cd-lan-gw-x-spacer" aria-hidden="true" />
                        )}
                      </div>
                    );
                  })}
                  {unusedGateways.length > openSlots ? (
                    <button
                      type="button"
                      className="cd-lan-gw-add"
                      onClick={() => setOpenSlots((n) => n + 1)}
                    >
                      + {t("clients.lan_gateway_add")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
        </section>
        {!isVless && lanFeature && vpnIp && canAnnounceLan ? (
          <section className="client-detail-section" aria-labelledby="client-lan-title">
            <h4 className="client-detail-section-title" id="client-lan-title">
              {t("clients.lan_block")}
            </h4>
            <label className="ui-field">
              <span className="ui-field-label">{t("clients.lan_behind_peer")}</span>
              <input
                type="text"
                value={behindCidr}
                onChange={(e) => setBehindCidr(e.target.value)}
                onBlur={() => void saveBehindCidr()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveBehindCidr();
                  }
                }}
                placeholder="192.168.0.0/24"
                autoComplete="off"
              />
            </label>
            <p className="hint" style={{ marginTop: "0.35rem" }}>
              {t("clients.lan_behind_peer_hint")}
            </p>
          </section>
        ) : null}
        <section className="client-detail-section">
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
            <div className="cd-delete-flow">
              {deletePhase === "confirm" ? (
                <p className="cd-delete-hint" role="status">
                  {deleteHint}
                </p>
              ) : null}
              {deletePhase === "working" ? (
                <p className="cd-delete-hint is-working" role="status">
                  {deleteHint || t("clients.deleting_peer")}
                </p>
              ) : null}
              <div className="cd-delete-actions">
                {deletePhase === "confirm" ? (
                  <button
                    type="button"
                    className="settings-ghost-btn"
                    disabled={busy}
                    onClick={() => {
                      setDeletePhase("idle");
                      setDeleteHint("");
                    }}
                  >
                    {t("common.cancel")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`cd-danger-btn${busy || deletePhase === "working" ? " is-saving" : ""}`}
                  disabled={busy || deletePhase === "working"}
                  onClick={onDelete}
                >
                  {deletePhase === "idle"
                    ? `${t("common.delete")} ${t("common.client_lower")}`
                    : deletePhase === "confirm"
                      ? t("clients.delete_confirm_btn")
                      : t("clients.deleting_peer")}
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <button type="button" className="primary" disabled={busy || deletePhase === "working"} onClick={onDoneClick}>
          {t("common.done")}
        </button>
      </footer>
    </Modal>
  );
}
