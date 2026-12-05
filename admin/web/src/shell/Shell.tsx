/** Оболочка: topbar, сайдбар, ворота, панели. */

import { useQuery } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { api } from "../api";
import type { Boot } from "../boot";
import { lang, setLang, t } from "../i18n";
import { fetchBoot, qk } from "../queryClient";
import { ExitAddModal } from "../modals/ExitAddModal";
import { ExitJobModal } from "../modals/ExitJobModal";
import { PasswordModal } from "../modals/PasswordModal";
import { ProtocolModal } from "../modals/ProtocolModal";
import { SpeedtestModal } from "../modals/SpeedtestModal";
import { fetchRoutingSettings } from "../routing/save";
import { ClientsPanel } from "../tabs/clients/ClientsPanel";
import { DomainsPanel } from "../tabs/domains/DomainsPanel";
import { ExitsPanel } from "../tabs/exits/ExitsPanel";
import { FirewallPanel } from "../tabs/firewall/FirewallPanel";
import { GeoPanel } from "../tabs/geo/GeoPanel";
import { HealthPanel } from "../tabs/health/HealthPanel";

const GeoMapPanel = lazy(() =>
  import("../tabs/geomap/GeoMapPanel").then((m) => ({ default: m.GeoMapPanel })),
);
import { IpCidrPanel } from "../tabs/ipCidr/IpCidrPanel";
import { OverviewPanel } from "../tabs/overview/OverviewPanel";
import { RoutingPanel } from "../tabs/routing/RoutingPanel";
import { SettingsPanel } from "../tabs/settings/SettingsPanel";
import { TrafficPanel } from "../tabs/traffic/TrafficPanel";
import type { ProtocolId } from "../tabs/settings/protocolMeta";
import { animatePanelEnter, bindGlassCardMotion } from "../ui/motion";
import { MobileTabBar } from "./MobileTabBar";
import { isMobileMoreTab } from "./mobileNav";
import { MoreSheet } from "./MoreSheet";
import { NAV_GROUPS } from "./navItems";
import {
  ShellContext,
  type ProtocolsMap,
  type RoutingSnapshot,
} from "./ShellContext";
import {
  CLIENT_GATED_TABS,
  EXIT_GATED_TABS,
  parseTabId,
  SIDEBAR_COLLAPSE_KEY,
  TAB_IDS,
  TAB_STORAGE_KEY,
  TAB_TITLE_KEYS,
  type TabId,
} from "./tabs";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function desktopMq(): boolean {
  return window.matchMedia("(min-width: 769px)").matches;
}

function hasEnabledProtocol(protocols: ProtocolsMap): boolean {
  return Object.keys(protocols).some((id) => !!protocols[id]?.enabled);
}

function resolveTab(
  raw: TabId,
  hasExits: boolean,
  hasProto: boolean,
): { tab: TabId; gateError: string } {
  let tab = raw;
  let gateError = "";
  if (EXIT_GATED_TABS.has(tab) && !hasExits) {
    gateError = t("clients.need_exit");
    tab = "exits";
  }
  if (CLIENT_GATED_TABS.has(tab) && !hasProto) {
    gateError = t("clients.enable_proto_settings");
    tab = "settings";
  }
  return { tab, gateError };
}

export function Shell() {
  const [tab, setTab] = useState<TabId>("overview");
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [accountOpen, setAccountOpen] = useState(false);
  const [error, setError] = useState("");
  const [protocols, setProtocols] = useState<ProtocolsMap>({});
  const [routing, setRouting] = useState<RoutingSnapshot | null>(null);
  const bootQ = useQuery({ queryKey: qk.boot, queryFn: fetchBoot });
  const boot: Boot | null = bootQ.data ?? null;
  const [suggestedEndpoint, setSuggestedEndpoint] = useState("");
  const [listenPorts, setListenPorts] = useState<
    { proto?: string; port: number; process?: string }[]
  >([]);
  const [ready, setReady] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [protocolId, setProtocolId] = useState<ProtocolId | null>(null);
  const [protocolsHint, setProtocolsHint] = useState("");
  const [exitAddOpen, setExitAddOpen] = useState(false);
  const [speedtestOpen, setSpeedtestOpen] = useState(false);
  const [exitJobId, setExitJobId] = useState<string | null>(null);
  const [exitJobBusy, setExitJobBusy] = useState(false);
  const [isPhone, setIsPhone] = useState(
    () => window.matchMedia("(max-width: 768px)").matches,
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const routingRef = useRef<RoutingSnapshot | null>(null);
  routingRef.current = routing;

  const hasExits = (routing?.exits || []).length > 0;
  const hasProto = hasEnabledProtocol(protocols);

  const closeMobileNav = useCallback(() => setNavOpen(false), []);
  const showError = useCallback((msg: string) => setError(msg), []);
  const openPassword = useCallback(() => {
    setAccountOpen(false);
    setPasswordOpen(true);
  }, []);

  const applyCollapsed = useCallback((next: boolean) => {
    if (!desktopMq()) {
      document.body.classList.remove("sidebar-collapsed");
      setCollapsed(false);
      return;
    }
    document.body.classList.toggle("sidebar-collapsed", next);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSE_KEY, next ? "1" : "0");
    } catch {
      /* private mode */
    }
    setCollapsed(next);
  }, []);

  const persistTab = useCallback((next: TabId) => {
    setTab(next);
    try {
      localStorage.setItem(TAB_STORAGE_KEY, next);
    } catch {
      /* private mode */
    }
  }, []);

  const switchTab = useCallback(
    (raw: TabId) => {
      const { tab: next, gateError } = resolveTab(raw, hasExits, hasProto);
      if (gateError) setError(gateError);
      persistTab(next);
      closeMobileNav();
    },
    [closeMobileNav, hasExits, hasProto, persistTab],
  );

  const isGated = useCallback(
    (id: TabId) =>
      (EXIT_GATED_TABS.has(id) && !hasExits) ||
      (CLIENT_GATED_TABS.has(id) && !hasProto),
    [hasExits, hasProto],
  );

  const onMobileTab = useCallback(
    (id: TabId) => {
      switchTab(id);
      setMoreOpen(false);
    },
    [switchTab],
  );

  const onProtocols = useCallback(
    (
      next: ProtocolsMap,
      ports?: { proto?: string; port: number; process?: string }[],
    ) => {
      setProtocols(next);
      if (ports) setListenPorts(ports);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let nextProtocols: ProtocolsMap = {};
      let nextRouting: RoutingSnapshot | null = null;
      let nextSuggested = "";
      let nextPorts: { proto?: string; port: number; process?: string }[] = [];
      try {
        const [protoRaw, routingRaw] = await Promise.all([
          api("/api/settings/protocols"),
          fetchRoutingSettings(true, null),
        ]);
        if (cancelled) return;
        const protoData = protoRaw as {
          protocols?: ProtocolsMap;
          suggested_endpoint?: string;
          listen_ports?: { proto?: string; port: number; process?: string }[];
        } | null;
        if (protoData?.protocols) nextProtocols = protoData.protocols;
        if (protoData?.suggested_endpoint) {
          nextSuggested = String(protoData.suggested_endpoint);
        }
        if (Array.isArray(protoData?.listen_ports)) {
          nextPorts = protoData.listen_ports;
        }
        if (routingRaw) nextRouting = routingRaw;
      } catch (err) {
        if (!cancelled) {
          setError(String(err instanceof Error ? err.message : err));
        }
      }
      if (cancelled) return;
      const saved = parseTabId(localStorage.getItem(TAB_STORAGE_KEY));
      const { tab: start, gateError } = resolveTab(
        saved,
        (nextRouting?.exits || []).length > 0,
        hasEnabledProtocol(nextProtocols),
      );
      setProtocols(nextProtocols);
      setRouting(nextRouting);
      setSuggestedEndpoint(nextSuggested);
      setListenPorts(nextPorts);
      persistTab(start);
      if (gateError) setError(gateError);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [persistTab]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const apply = () => setIsPhone(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!isPhone) setMoreOpen(false);
  }, [isPhone]);

  useEffect(() => {
    document.body.classList.toggle("nav-open", navOpen);
    return () => document.body.classList.remove("nav-open");
  }, [navOpen]);

  useEffect(() => {
    applyCollapsed(readCollapsed());
    const onResize = () => {
      if (!desktopMq()) {
        closeMobileNav();
        document.body.classList.remove("sidebar-collapsed");
      } else {
        applyCollapsed(localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1");
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [applyCollapsed, closeMobileNav]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (moreOpen) {
        setMoreOpen(false);
        return;
      }
      if (navOpen) closeMobileNav();
      if (accountOpen) setAccountOpen(false);
      if (passwordOpen) setPasswordOpen(false);
      if (protocolId) setProtocolId(null);
      if (speedtestOpen) setSpeedtestOpen(false);
      if (exitAddOpen) setExitAddOpen(false);
      if (exitJobId) {
        if (exitJobBusy) return;
        setExitJobId(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [
    accountOpen,
    closeMobileNav,
    exitAddOpen,
    exitJobBusy,
    exitJobId,
    moreOpen,
    navOpen,
    passwordOpen,
    protocolId,
    speedtestOpen,
  ]);

  useEffect(() => {
    if (!ready) return;
    if (tab !== "exits" && tab !== "domains" && tab !== "ip-cidr") return;
    let cancelled = false;
    (async () => {
      const loaded = await fetchRoutingSettings(false, routingRef.current);
      if (!cancelled && loaded) setRouting(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, tab]);

  useEffect(() => {
    if (!ready) return;
    const panel = document.getElementById(`panel-${tab}`);
    animatePanelEnter(panel);
    if (tab !== "overview" || !panel) return;
    bindGlassCardMotion(panel);
    const mo = new MutationObserver(() => bindGlassCardMotion(panel));
    mo.observe(panel, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [ready, tab]);

  useEffect(() => {
    if (!accountOpen) return;
    const onDoc = (e: MouseEvent) => {
      const root = document.getElementById("account-menu");
      if (root && !root.contains(e.target as Node)) setAccountOpen(false);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [accountOpen]);

  const shellValue = useMemo(
    () => ({
      boot,
      protocols,
      setProtocols,
      routing,
      setRouting,
      openPassword,
      showError,
    }),
    [boot, openPassword, protocols, routing, showError],
  );

  if (!ready) return null;

  const collapseLabel = collapsed ? "Развернуть меню" : "Свернуть меню";
  const pageTitle = t(TAB_TITLE_KEYS[tab]);

  return (
    <ShellContext.Provider value={shellValue}>
      <div
        id="app-error"
        className={`app-error${error ? "" : " hidden"}`}
        role="alert"
      >
        {error}
      </div>
      <header className="topbar">
        {!isPhone ? (
          <button
            type="button"
            className="nav-toggle"
            id="nav-toggle"
            aria-label={t("nav.menu")}
            aria-expanded={navOpen}
            aria-controls="sidebar"
            onClick={() => setNavOpen((v) => !v)}
          >
            <span className="nav-toggle-bars" aria-hidden="true" />
          </button>
        ) : null}
        <h1 className="topbar-title">
          <span className="topbar-brand">TunnelOps</span>
          <span className="topbar-sep" aria-hidden="true">
            ·
          </span>
          <span className="topbar-page" id="topbar-page">
            {pageTitle}
          </span>
        </h1>
        <div className="account-menu" id="account-menu">
          <button
            type="button"
            className="account-menu-btn"
            id="account-menu-btn"
            aria-haspopup="menu"
            aria-expanded={accountOpen}
            aria-controls="account-menu-panel"
            title={t("account.menu")}
            aria-label={t("account.menu")}
            onClick={(e) => {
              e.stopPropagation();
              setAccountOpen((v) => !v);
            }}
          >
            <svg
              className="account-menu-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                fill="currentColor"
                d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8V22h19.2v-2.8c0-3.2-6.4-4.8-9.6-4.8z"
              />
            </svg>
          </button>
          <div
            className={`account-menu-panel${accountOpen ? "" : " hidden"}`}
            id="account-menu-panel"
            role="menu"
          >
            <div
              className="lang-switch account-lang"
              role="group"
              aria-label={t("lang.switch")}
            >
              {(["ru", "en"] as const).map((code) => {
                const on = lang() === code;
                return (
                  <button
                    key={code}
                    type="button"
                    className={`lang-switch-btn${on ? " is-active" : ""}`}
                    aria-pressed={on}
                    onClick={(ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();
                      setLang(code);
                    }}
                  >
                    {code.toUpperCase()}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="account-menu-item"
              role="menuitem"
              id="account-change-password"
              onClick={openPassword}
            >
              {t("account.password")}
            </button>
            <a
              className="account-menu-item account-menu-item-danger"
              role="menuitem"
              href="/logout"
            >
              {t("account.logout")}
            </a>
          </div>
        </div>
      </header>
      {!isPhone ? (
        <div
          className="sidebar-backdrop"
          id="sidebar-backdrop"
          aria-hidden={!navOpen}
          onClick={closeMobileNav}
        />
      ) : null}
      <div className="layout">
        {!isPhone ? (
          <aside className="sidebar" id="sidebar">
            <nav className="sidebar-nav">
              {NAV_GROUPS.map((group) => (
                <div className="nav-group" key={group.labelKey}>
                  <div className="nav-label">{t(group.labelKey)}</div>
                  {group.items.map((item) => {
                    if (item.kind === "link") {
                      const href =
                        item.href === "adguard"
                          ? boot?.adguard_ui_url || ""
                          : "";
                      return (
                        <a
                          key={item.labelKey}
                          className={`nav-item${href ? "" : " is-disabled"}`}
                          href={href || undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={collapsed ? t(item.labelKey) : undefined}
                          aria-disabled={!href}
                          onClick={(e) => {
                            if (!href) e.preventDefault();
                            closeMobileNav();
                          }}
                        >
                          {item.icon}
                          <span className="nav-text">{t(item.labelKey)}</span>
                        </a>
                      );
                    }
                    const gated = isGated(item.tab);
                    const exitGate = EXIT_GATED_TABS.has(item.tab) && !hasExits;
                    const clientGate =
                      CLIENT_GATED_TABS.has(item.tab) && !hasProto;
                    const tip = exitGate
                      ? t("clients.need_exit")
                      : clientGate
                        ? t("clients.enable_proto_settings")
                        : collapsed
                          ? t(item.labelKey)
                          : "";
                    return (
                      <button
                        key={item.tab}
                        type="button"
                        data-tab={item.tab}
                        className={`nav-item${tab === item.tab ? " active" : ""}${gated ? " is-disabled" : ""}`}
                        disabled={gated}
                        aria-disabled={gated}
                        title={tip || undefined}
                        onClick={() => switchTab(item.tab)}
                      >
                        {item.icon}
                        <span className="nav-text">{t(item.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
              <button
                type="button"
                className="sidebar-collapse-toggle"
                id="sidebar-collapse-toggle"
                aria-label={collapseLabel}
                aria-pressed={collapsed}
                title={collapseLabel}
                onClick={() => applyCollapsed(!collapsed)}
              >
                <svg
                  className="nav-icon sidebar-collapse-icon"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"
                  />
                </svg>
                <span className="nav-text">{t("nav.collapse_short")}</span>
              </button>
            </nav>
          </aside>
        ) : null}
        <main className="content">
          {TAB_IDS.map((id) => (
            <section
              key={id}
              id={`panel-${id}`}
              className={`panel${tab === id ? " active" : ""}`}
            >
              {id === "settings" ? (
                <SettingsPanel
                  onOpenProtocol={setProtocolId}
                  protocolsHint={protocolsHint}
                />
              ) : id === "exits" ? (
                <ExitsPanel
                  onOpenAdd={() => setExitAddOpen(true)}
                  onOpenSpeedtest={() => setSpeedtestOpen(true)}
                  onJobStarted={(jobId) => setExitJobId(jobId)}
                />
              ) : id === "domains" ? (
                <DomainsPanel />
              ) : id === "ip-cidr" ? (
                <IpCidrPanel />
              ) : id === "overview" ? (
                <OverviewPanel active={tab === "overview"} />
              ) : id === "health" ? (
                <HealthPanel active={tab === "health"} />
              ) : id === "firewall" ? (
                <FirewallPanel active={tab === "firewall"} />
              ) : id === "routing" ? (
                <RoutingPanel active={tab === "routing"} />
              ) : id === "traffic" ? (
                <TrafficPanel active={tab === "traffic"} />
              ) : id === "geomap" ? (
                <Suspense fallback={<p className="hint">{t("geomap.loading")}</p>}>
                  <GeoMapPanel active={tab === "geomap"} />
                </Suspense>
              ) : id === "geo" ? (
                <GeoPanel active={tab === "geo"} />
              ) : id === "clients" ? (
                <ClientsPanel active={tab === "clients"} />
              ) : (
                <h2 className="panel-title">{t(TAB_TITLE_KEYS[id])}</h2>
              )}
            </section>
          ))}
        </main>
      </div>
      {isPhone ? (
        <>
          <MobileTabBar
            tab={tab}
            moreOpen={moreOpen}
            moreActive={isMobileMoreTab(tab)}
            onTab={onMobileTab}
            onMore={() => setMoreOpen(true)}
          />
          <MoreSheet
            open={moreOpen}
            tab={tab}
            onClose={() => setMoreOpen(false)}
            onSelect={onMobileTab}
            isGated={isGated}
          />
        </>
      ) : null}
      <PasswordModal
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
      />
      <ProtocolModal
        protocolId={protocolId}
        protocols={protocols}
        suggestedEndpoint={suggestedEndpoint}
        listenPorts={listenPorts}
        onClose={() => setProtocolId(null)}
        onProtocols={onProtocols}
        onApplied={(ok) =>
          setProtocolsHint(ok ? t("common.saved") : t("apply.err_short"))
        }
      />
      <ExitAddModal
        open={exitAddOpen}
        onClose={() => setExitAddOpen(false)}
        onJobStarted={(jobId) => {
          setExitJobId(jobId);
        }}
      />
      <ExitJobModal
        jobId={exitJobId}
        onClose={() => setExitJobId(null)}
        onInProgress={setExitJobBusy}
      />
      <SpeedtestModal open={speedtestOpen} onClose={() => setSpeedtestOpen(false)} />
    </ShellContext.Provider>
  );
}
