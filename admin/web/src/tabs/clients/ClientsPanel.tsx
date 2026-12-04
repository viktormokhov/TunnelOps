/** Вкладка «Клиенты»: таблица, один черновик политик, единое сохранение. */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import {
  ClientConfigModal,
  type ClientConfigData,
} from "../../modals/ClientConfigModal";
import {
  ClientDetailModal,
  type DetailTarget,
  type SubKind,
} from "../../modals/ClientDetailModal";
import { ClientRoutesModal } from "../../modals/ClientRoutesModal";
import {
  BlockModal,
  RateLimitModal,
  SiteBlockModal,
} from "../../modals/ClientPolicyModals";
import { ClientDestModal, ClientSitesModal } from "../../modals/ClientStatsModals";
import { ClientsHelpModal } from "../../modals/ClientsHelpModal";
import { CreateClientModal } from "../../modals/CreateClientModal";
import { fetchClients, qk } from "../../queryClient";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";
import { ClientTable } from "./ClientTable";
import { cloneDraft, draftFromSnapshot, emptyDraft } from "./draft";
import { emptyFilters, protoCfg, type Filters } from "./facets";
import { buildPutClientsBody, clientPolicyKey, isVlessPolicyKey } from "./payload";
import type { ClientRow, ClientsDraft, ClientsSnapshot } from "./types";

type Props = {
  active: boolean;
};

type Sub = { kind: SubKind; key: string; name: string };

type ConfigState = { clientId: string; name: string; initial?: ClientConfigData };

type SaveResponse = Partial<
  Pick<
    ClientsSnapshot,
    | "clients"
    | "aliases"
    | "blocks"
    | "site_blocks"
    | "client_exits"
    | "client_routes"
    | "rate_limits"
  >
> & { ok?: boolean; steps?: string[] };

function errText(err: unknown): string {
  return String(err instanceof Error ? err.message : err);
}

const ICON_REFRESH = (
  <svg className="clients-action-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M20 12a8 8 0 1 1-2.2-5.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
    <path d="M20 4v5h-5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ICON_CREATE = (
  <svg className="clients-action-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

const ICON_SAVE = (
  <svg className="clients-action-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M6 3h10l4 4v14H6V3z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    <path d="M8 3v6h8V3M8 21v-7h8v7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
  </svg>
);

export function ClientsPanel({ active }: Props) {
  const { protocols, routing, showError } = useShell();
  const qc = useQueryClient();
  const [snap, setSnap] = useState<ClientsSnapshot | null>(null);
  const [draft, setDraft] = useState<ClientsDraft>(emptyDraft);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<DetailTarget | null>(null);
  const [sub, setSub] = useState<Sub | null>(null);
  const [config, setConfig] = useState<ConfigState | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const seeded = useRef(false);

  const fail = useCallback((err: unknown) => showError(errText(err)), [showError]);

  const clientsQ = useQuery({
    queryKey: qk.clients,
    queryFn: fetchClients,
    enabled: active,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (!clientsQ.data || seeded.current) return;
    seeded.current = true;
    setSnap(clientsQ.data);
    setDraft(draftFromSnapshot(clientsQ.data));
  }, [clientsQ.data]);

  useEffect(() => {
    if (!clientsQ.isError) return;
    seeded.current = false;
    fail(clientsQ.error);
  }, [clientsQ.isError, clientsQ.error, fail]);

  const applySnapshot = useCallback((data: ClientsSnapshot) => {
    seeded.current = true;
    setSnap(data);
    setDraft(draftFromSnapshot(data));
    qc.setQueryData(qk.clients, data);
  }, [qc]);

  const load = useCallback(async () => {
    seeded.current = false;
    const data = await qc.fetchQuery({
      queryKey: qk.clients,
      queryFn: fetchClients,
    });
    if (data) applySnapshot(data);
    else seeded.current = false;
  }, [qc, applySnapshot]);

  const edit = useCallback((fn: (d: ClientsDraft) => void) => {
    setDraft((prev) => {
      const next = cloneDraft(prev);
      fn(next);
      return next;
    });
  }, []);

  const patchSnap = useCallback(
    (patch: Partial<ClientsSnapshot>) => setSnap((s) => (s ? { ...s, ...patch } : s)),
    [],
  );

  const cfg = (key: string) => protoCfg(protocols, snap, key);

  const save = (source: ClientsDraft) => {
    if (!snap) return;
    withBusy(busy, setBusy, async () => {
      setStatus(t("common.saving"));
      const body = buildPutClientsBody(source, snap.clients || []);
      const data = (await api("/api/clients", {
        method: "PUT",
        body: JSON.stringify(body),
      })) as SaveResponse | null;
      if (!data) return;
      const next: ClientsSnapshot = {
        ...snap,
        clients: data.clients || snap.clients,
        aliases: data.aliases || body.aliases,
        blocks: data.blocks || body.blocks,
        site_blocks: data.site_blocks || body.site_blocks,
        client_exits: data.client_exits || body.client_exits,
        client_routes: data.client_routes || body.client_routes,
        rate_limits: data.rate_limits || body.rate_limits,
      };
      applySnapshot(next);
      setStatus(data.steps?.join("; ") || (data.ok ? t("common.saved") : t("common.error")));
    }).catch((err) => {
      setStatus(t("common.error"));
      fail(err);
    });
  };

  const onToggle = (row: ClientRow, enabled: boolean) => {
    const key = clientPolicyKey(row);
    if (!key) return;
    if (row.tunnel_type === "vless" || isVlessPolicyKey(key)) {
      const next = cloneDraft(draft);
      next.enabled.set(key, enabled);
      setDraft(next);
      save(next);
      return;
    }
    setStatus(enabled ? t("clients.enabling") : t("clients.disabling"));
    edit((d) => d.enabled.set(key, enabled));
    const revert = () => edit((d) => d.enabled.set(key, !enabled));
    api(`/api/clients/${encodeURIComponent(key)}/enabled`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    })
      .then((raw) => {
        const data = raw as { disabled?: string[]; clients?: ClientRow[] } | null;
        if (!data) return revert();
        setSnap((s) =>
          s
            ? { ...s, disabled: data.disabled || s.disabled, clients: data.clients || s.clients }
            : s,
        );
        setStatus(enabled ? t("clients.enabled") : t("clients.disabled"));
      })
      .catch((err) => {
        revert();
        setStatus(t("common.error"));
        fail(err);
      });
  };

  const onRefresh = () => {
    withBusy(busy, setBusy, load).catch(fail);
  };

  const onOpenRow = (row: ClientRow) =>
    setDetail({
      vpnIp: row.vpn_ip || "",
      name: row.display_name || row.amnezia_name || row.vpn_ip || "",
      clientId: row.client_id || "",
      reserved: !!row.reserved,
      tunnelType: row.tunnel_type || "",
    });

  const onCreated = (data: ClientConfigData, name: string) => {
    const kind =
      data.tunnel_type === "wireguard" ? "WireGuard" : data.tunnel_type === "vless" ? "VLESS" : "Amnezia";
    const where = data.vpn_ip || data.uri || data.client_id || "";
    setCreateOpen(false);
    setConfig({ clientId: data.client_id || "", name: data.client_name || name, initial: data });
    setStatus(`${t("clients.created")}${kind}: ${data.client_name || name} → ${where}`);
    load().catch(fail);
  };

  const onDeleted = (label: string) => {
    setDetail(null);
    setSub(null);
    setConfig(null);
    setStatus(`${t("clients.deleted")}${label}`);
    load().catch(fail);
  };

  const closeSub = () => setSub(null);
  const detailVless =
    !!detail && (detail.tunnelType === "vless" || (!detail.vpnIp && !!detail.clientId));

  return (
    <>
      <div className="panel-title-row">
        <h2 className="panel-title">{t("nav.clients")}</h2>
        <button
          type="button"
          className="clients-help-btn"
          title={t("common.help")}
          aria-label={t("help.clients_title")}
          onClick={() => setHelpOpen(true)}
        >
          ⓘ
        </button>
      </div>
      {snap ? (
        <ClientTable
          snap={snap}
          routing={routing}
          draft={draft}
          filters={filters}
          cfg={cfg}
          onFilters={setFilters}
          onToggle={onToggle}
          onOpen={onOpenRow}
        />
      ) : (
        <p className="hint">{t("common.loading")}</p>
      )}
      <footer className="clients-panel-footer">
        <span className="hint clients-panel-status" role="status">
          {status}
        </span>
        <div className="clients-toolbar-actions" role="group" aria-label={t("clients.actions")}>
          <button
            type="button"
            className="clients-action-btn"
            title={t("clients.refresh_list")}
            disabled={busy}
            onClick={onRefresh}
          >
            {ICON_REFRESH}
            <span>{t("common.refresh")}</span>
          </button>
          <button
            type="button"
            className="clients-action-btn clients-action-btn-primary"
            title={t("clients.create")}
            onClick={() => setCreateOpen(true)}
          >
            {ICON_CREATE}
            <span>{t("common.create")}</span>
          </button>
          <button
            type="button"
            className={`clients-action-btn clients-action-btn-accent${busy ? " is-saving" : ""}`}
            title={t("common.save_apply")}
            disabled={busy || !snap}
            onClick={() => save(draft)}
          >
            {ICON_SAVE}
            <span>{t("common.save")}</span>
          </button>
        </div>
      </footer>

      {snap && detail ? (
        <ClientDetailModal
          snap={snap}
          routing={routing}
          draft={draft}
          target={detail}
          vlessCfg={cfg("vless_reality")}
          edit={edit}
          patchSnap={patchSnap}
          onOpen={(kind, key) => setSub({ kind, key, name: detail.name || key })}
          onConfig={() => setConfig({ clientId: detail.clientId, name: detail.name })}
          onDeleted={onDeleted}
          onStatus={setStatus}
          onClose={() => setDetail(null)}
        />
      ) : null}

      {snap && sub?.kind === "block" ? (
        <BlockModal
          snap={snap}
          name={sub.name}
          policyKey={sub.key}
          initial={draft.blocks.get(sub.key) || new Set()}
          onApply={(next) => {
            edit((d) => d.blocks.set(sub.key, next));
            closeSub();
          }}
          onClose={closeSub}
        />
      ) : null}
      {sub?.kind === "sites-block" ? (
        <SiteBlockModal
          name={sub.name}
          policyKey={sub.key}
          initial={draft.siteBlocks.get(sub.key) || []}
          onApply={(next) => {
            edit((d) => d.siteBlocks.set(sub.key, next));
            closeSub();
          }}
          onClose={closeSub}
        />
      ) : null}
      {sub?.kind === "rate" ? (
        <RateLimitModal
          name={sub.name}
          policyKey={sub.key}
          isVless={detailVless}
          initial={draft.rateLimits.get(sub.key) || { download_mbit: "", upload_mbit: "" }}
          onApply={(lim) => {
            edit((d) => {
              if (lim.download_mbit || lim.upload_mbit) d.rateLimits.set(sub.key, lim);
              else d.rateLimits.delete(sub.key);
            });
            closeSub();
          }}
          onClose={closeSub}
        />
      ) : null}
      {snap && sub?.kind === "routes" ? (
        <ClientRoutesModal
          snap={snap}
          routing={routing}
          policyKey={sub.key}
          suggestKey={detail?.vpnIp || sub.key}
          name={sub.name}
          initial={draft.routes.get(sub.key) || []}
          onApply={(rows) => {
            edit((d) => d.routes.set(sub.key, rows));
            closeSub();
          }}
          onClose={closeSub}
        />
      ) : null}
      {sub?.kind === "sites" ? (
        <ClientSitesModal policyKey={sub.key} name={sub.name} onClose={closeSub} />
      ) : null}
      {sub?.kind === "dest" ? (
        <ClientDestModal policyKey={sub.key} name={sub.name} onClose={closeSub} />
      ) : null}

      {createOpen ? (
        <CreateClientModal cfg={cfg} onCreated={onCreated} onClose={() => setCreateOpen(false)} />
      ) : null}
      {config ? (
        <ClientConfigModal
          key={config.clientId}
          clientId={config.clientId}
          name={config.name}
          initial={config.initial}
          onChanged={() => load().catch(fail)}
          onClose={() => setConfig(null)}
        />
      ) : null}
      {helpOpen ? <ClientsHelpModal onClose={() => setHelpOpen(false)} /> : null}
    </>
  );
}
