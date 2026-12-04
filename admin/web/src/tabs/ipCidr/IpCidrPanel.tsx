/** Редактор маршрутов IP/CIDR. */

import { useEffect, useState } from "react";

import { lang, t, uiSortLocale } from "../../i18n";
import { RouteBadge, exitColor, routeBadgeClass } from "../../routing/badges";
import { fetchRoutingSettings, putRoutingSettings } from "../../routing/save";
import { draftFromSnapshot, fallbackExitId } from "../../routing/state";
import type { IpCidrRoute, RoutingSnapshot } from "../../routing/types";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";

function parseIpCidrInput(raw: string): string[] {
  return [
    ...new Set(
      String(raw || "")
        .split(/[\n,;]+/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}

export function IpCidrPanel() {
  const { routing, setRouting } = useShell();
  const [draft, setDraft] = useState<RoutingSnapshot | null>(null);
  const [name, setName] = useState("");
  const [cidrsText, setCidrsText] = useState("");
  const [selectedRoute, setSelectedRoute] = useState("");
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (routing) {
      const next = draftFromSnapshot(routing);
      setDraft(next);
      setSelectedRoute(next.default_exit || fallbackExitId(next) || "direct");
    }
  }, [routing]);

  const snapshot = draft || routing;
  const choices = snapshot?.route_choices || [];
  const rows = snapshot?.ip_cidr_routes || [];

  const resetForm = () => {
    setEditIdx(null);
    setName("");
    setCidrsText("");
    setSelectedRoute(snapshot?.default_exit || fallbackExitId(snapshot!) || "direct");
  };

  const onAdd = () => {
    if (!snapshot) return;
    const route = selectedRoute || fallbackExitId(snapshot) || "direct";
    const cidrs = parseIpCidrInput(cidrsText);
    const trimmed = name.trim();
    if (!trimmed || !cidrs.length) return;
    const row: IpCidrRoute = { name: trimmed, route, cidrs };
    setDraft((prev) => {
      if (!prev) return prev;
      const ip_cidr_routes = [...(prev.ip_cidr_routes || [])];
      if (editIdx != null) {
        ip_cidr_routes[editIdx] = row;
      } else {
        const existing = ip_cidr_routes.findIndex(
          (item) => item.name.toLowerCase() === trimmed.toLowerCase(),
        );
        if (existing >= 0) ip_cidr_routes[existing] = row;
        else ip_cidr_routes.push(row);
      }
      ip_cidr_routes.sort((a, b) => a.name.localeCompare(b.name, uiSortLocale()));
      return { ...prev, ip_cidr_routes };
    });
    resetForm();
  };

  const startEdit = (idx: number) => {
    const row = rows[idx];
    if (!row) return;
    setEditIdx(idx);
    setName(row.name || "");
    setCidrsText((row.cidrs || []).join("\n"));
    setSelectedRoute(row.route || fallbackExitId(snapshot!) || "direct");
  };

  const removeAt = (idx: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const ip_cidr_routes = [...(prev.ip_cidr_routes || [])];
      ip_cidr_routes.splice(idx, 1);
      return { ...prev, ip_cidr_routes };
    });
    if (editIdx === idx) resetForm();
    else if (editIdx != null && editIdx > idx) setEditIdx(editIdx - 1);
  };

  const onSave = async () => {
    if (!draft) return;
    await withBusy(busy, setBusy, async () => {
      setStatus(t("common.applying"));
      try {
        const data = await putRoutingSettings(draft);
        const loaded = await fetchRoutingSettings(false, routing);
        if (loaded) setRouting(loaded);
        setStatus((data?.steps || []).join("; ") || t("common.saved"));
      } catch (err) {
        setStatus(String(err instanceof Error ? err.message : err));
      }
    });
  };

  if (!snapshot) return null;

  const editLabel = lang() === "en" ? "Edit" : "Изменить";

  return (
    <>
      <h2 className="panel-title">{t("nav.ip_cidr")}</h2>
      <p className="hint">{t("ip.lead")}</p>
      <div className="ip-cidr-form-card">
        <div className="ip-cidr-form-grid">
          <label className="ui-field">
            <span className="ui-field-label">{t("ip.group_name")}</span>
            <input
              type="text"
              id="ip-cidr-route-name"
              placeholder="Meta / WhatsApp"
              autoComplete="off"
              spellCheck={false}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="ui-field ip-cidr-field-cidrs">
            <span className="ui-field-label">{t("ip.prefixes")}</span>
            <textarea
              id="ip-cidr-route-cidrs"
              rows={8}
              spellCheck={false}
              placeholder={"157.240.0.0/16\n31.13.64.0/18"}
              value={cidrsText}
              onChange={(e) => setCidrsText(e.target.value)}
            />
            <span className="ui-field-hint">{t("ip.one_per_line")}</span>
          </label>
          <div className="ui-field ip-cidr-field-exit">
            <span className="ui-field-label">{t("exits.node")}</span>
            <div id="ip-cidr-exit-options" className="ip-cidr-exit-options">
              {choices.map((c) => {
                const cls = routeBadgeClass(c.id);
                const color = exitColor(snapshot, c.id);
                return (
                  <label
                    key={c.id}
                    className={`ip-cidr-exit-option ${cls}`}
                    style={color ? { ["--exit-color" as string]: color } : undefined}
                  >
                    <input
                      type="radio"
                      name="ip-cidr-route-exit"
                      value={c.id}
                      checked={selectedRoute === c.id}
                      onChange={() => setSelectedRoute(c.id)}
                    />
                    <span className="ip-cidr-exit-option-body">
                      <span className="ip-cidr-exit-label">{c.label}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="ip-cidr-form-actions">
            <button
              id="ip-cidr-route-add"
              type="button"
              className="primary"
              onClick={onAdd}
            >
              {editIdx != null ? t("common.save") : t("common.add")}
            </button>
            <button
              id="ip-cidr-route-cancel"
              type="button"
              className={editIdx != null ? "" : "hidden"}
              onClick={resetForm}
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      </div>
      <div className="table-scroll">
        <table className="routing-table domain-routes-table ip-cidr-routes-table">
          <thead>
            <tr>
              <th>{t("common.title")}</th>
              <th>{t("common.prefixes")}</th>
              <th>{t("common.route")}</th>
              <th />
            </tr>
          </thead>
          <tbody id="ip-cidr-routes-body">
            {!rows.length ? (
              <tr>
                <td colSpan={4} className="muted">
                  {t("s.dd6b2ae8d5").replace(/<[^>]+>/g, "")}
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => {
                const preview = (row.cidrs || []).slice(0, 2);
                const more = (row.cidrs || []).length > 2 ? (
                  <span className="muted"> +{row.cidrs.length - 2}</span>
                ) : null;
                return (
                  <tr key={`${row.name}-${idx}`}>
                    <td>
                      <span className="ip-cidr-rule-name">{row.name || "—"}</span>
                    </td>
                    <td className="ip-cidr-preview" title={(row.cidrs || []).join("\n")}>
                      {preview.map((c, i) => (
                        <span key={c}>
                          {i > 0 ? ", " : null}
                          <code>{c}</code>
                        </span>
                      ))}
                      {more}
                    </td>
                    <td>
                      <RouteBadge snapshot={snapshot} route={row.route} />
                    </td>
                    <td className="ip-cidr-actions">
                      <button
                        type="button"
                        className="edit-ip-cidr-route"
                        data-idx={idx}
                        onClick={() => startEdit(idx)}
                      >
                        {editLabel}
                      </button>
                      <button
                        type="button"
                        className="remove-ip-cidr-route"
                        data-idx={idx}
                        onClick={() => removeAt(idx)}
                      >
                        {t("common.delete")}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <div className="actions">
        <button
          id="save-ip-cidr"
          type="button"
          className={`primary${busy ? " is-saving" : ""}`}
          disabled={busy}
          onClick={onSave}
        >
          {t("common.save_apply")}
        </button>
        <span id="ip-cidr-status" className="hint" role="status">
          {status}
        </span>
      </div>
    </>
  );
}