/** Вкладка Firewall: host UFW + обзор Docker/NAT. */

import { useEffect, useRef, useState, type FormEvent } from "react";

import { api } from "../../api";
import { t } from "../../i18n";
import { useShell } from "../../shell/ShellContext";
import { withBusy } from "../../ui/busy";

type FwRule = {
  num: number;
  to: string;
  action: string;
  from: string;
  comment?: string;
};

type IptRule = {
  num: number;
  target: string;
  proto: string;
  source: string;
  destination: string;
  extra?: string;
};

type Policy = { chain: string; policy: string };

type FwStatus = {
  enabled: boolean;
  rules: FwRule[];
  policies?: Policy[];
  docker?: IptRule[];
  nat?: IptRule[];
};

type FormState = {
  action: string;
  proto: string;
  port: string;
  source: string;
  comment: string;
};

type Props = {
  active: boolean;
};

const EMPTY_FORM: FormState = {
  action: "allow",
  proto: "tcp",
  port: "",
  source: "",
  comment: "",
};

const ACTION_OPTS = [
  { value: "allow", label: "allow" },
  { value: "deny", label: "deny" },
];

const PROTO_OPTS = [
  { value: "tcp", label: "tcp" },
  { value: "udp", label: "udp" },
  { value: "any", label: "any" },
];

function ruleToForm(r: FwRule): FormState {
  const action = /deny|reject/i.test(r.action) ? "deny" : "allow";
  const to = r.to.replace(/\s*\(v6\)\s*$/i, "").trim();
  let port = to;
  let proto = "any";
  const m = to.match(/^(\d+(?::\d+)?)(?:\/(tcp|udp))?$/i);
  if (m) {
    port = m[1];
    proto = (m[2] || "any").toLowerCase();
  }
  const from = r.from.replace(/\s*\(v6\)\s*$/i, "").trim();
  const source = !from || /^anywhere$/i.test(from) ? "" : from;
  return { action, proto, port, source, comment: r.comment || "" };
}

function FwSelect({
  value,
  options,
  onChange,
  disabled,
  id,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const label = options.find((o) => o.value === value)?.label ?? value;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={`fw-select${open ? " is-open" : ""}`}
      id={id}
    >
      <button
        type="button"
        className="fw-select-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!disabled) setOpen((v) => !v);
        }}
      >
        <span className="fw-select-label">{label}</span>
        <span className="fw-select-caret" aria-hidden />
      </button>
      <div
        className={`fw-select-menu${open ? "" : " hidden"}`}
        role="listbox"
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className={`fw-select-option${o.value === value ? " is-active" : ""}`}
            role="option"
            aria-selected={o.value === value}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onChange(o.value);
              setOpen(false);
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FirewallPanel({ active }: Props) {
  const { showError } = useShell();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<FwStatus | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editNum, setEditNum] = useState<number | null>(null);
  const [hint, setHint] = useState("");

  const load = async () => {
    const data = (await api("/api/firewall")) as FwStatus | null;
    if (data) setStatus(data);
  };

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setBusy(true);
    load()
      .catch((err) => {
        if (!cancelled) showError(String(err instanceof Error ? err.message : err));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, showError]);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditNum(null);
  };

  const onRefresh = () => {
    withBusy(busy, setBusy, async () => {
      setHint("");
      await load();
      setHint(t("firewall.refreshed"));
    }).catch((err) => showError(String(err instanceof Error ? err.message : err)));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    withBusy(busy, setBusy, async () => {
      setHint("");
      const body = {
        action: form.action,
        proto: form.proto,
        port: form.port.trim(),
        source: form.source.trim() || null,
        comment: form.comment.trim() || null,
      };
      const editing = editNum != null;
      const data = (await api(
        editing ? `/api/firewall/rules/${editNum}` : "/api/firewall/rules",
        {
          method: editing ? "PUT" : "POST",
          body: JSON.stringify(body),
        },
      )) as FwStatus | null;
      if (data) {
        setStatus(data);
        resetForm();
        setHint(editing ? t("firewall.updated") : t("firewall.added"));
      }
    }).catch((err) => showError(String(err instanceof Error ? err.message : err)));
  };

  const onEdit = (r: FwRule) => {
    setForm(ruleToForm(r));
    setEditNum(r.num);
    setHint("");
  };

  const onDelete = (num: number) => {
    if (!confirm(t("firewall.delete_confirm", { num }))) return;
    withBusy(busy, setBusy, async () => {
      setHint("");
      const data = (await api(`/api/firewall/rules/${num}`, {
        method: "DELETE",
      })) as FwStatus | null;
      if (data) {
        setStatus(data);
        if (editNum === num) resetForm();
        setHint(t("firewall.deleted"));
      }
    }).catch((err) => showError(String(err instanceof Error ? err.message : err)));
  };

  const enabledLabel = status
    ? status.enabled
      ? t("firewall.enabled_on")
      : t("firewall.enabled_off")
    : "…";

  const policies = status?.policies || [];
  const docker = status?.docker || [];
  const nat = status?.nat || [];

  return (
    <div className="fw-stack">
      <div>
        <div className="panel-title-row">
          <h2 className="panel-title">{t("nav.firewall")}</h2>
        </div>
        <p className="hint">{t("firewall.lead")}</p>
        <div className="toolbar dashboard-toolbar">
          <button
            type="button"
            className={busy ? "is-saving" : undefined}
            disabled={busy}
            aria-busy={busy}
            onClick={onRefresh}
          >
            {t("common.refresh")}
          </button>
          <span className="hint">{enabledLabel}</span>
          {hint ? <span className="hint">{hint}</span> : null}
        </div>
      </div>

      <div className="dashboard-card dashboard-card-wide">
        <h3>{t("firewall.rules")}</h3>
        <p className="hint fw-section-hint">{t("firewall.ufw_hint")}</p>
        <div className="table-scroll">
          <table className="routing-table fw-rules-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t("firewall.col_to")}</th>
                <th>{t("firewall.col_action")}</th>
                <th>{t("firewall.col_from")}</th>
                <th>{t("firewall.col_comment")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(status?.rules || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="hint">
                    {busy ? t("common.loading") : t("firewall.empty")}
                  </td>
                </tr>
              ) : (
                (status?.rules || []).map((r) => (
                  <tr key={r.num} className={editNum === r.num ? "fw-row-editing" : undefined}>
                    <td>{r.num}</td>
                    <td>{r.to}</td>
                    <td>{r.action}</td>
                    <td>{r.from}</td>
                    <td>{r.comment || ""}</td>
                    <td className="fw-row-actions">
                      <button type="button" disabled={busy} onClick={() => onEdit(r)}>
                        {t("common.edit")}
                      </button>
                      <button type="button" disabled={busy} onClick={() => onDelete(r.num)}>
                        {t("common.delete")}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <form className="dashboard-card dashboard-card-wide fw-add-card" onSubmit={onSubmit}>
        <h3>{editNum != null ? t("firewall.edit") : t("firewall.add")}</h3>
        <div className="fw-form-grid">
          <label className="fw-field">
            <span>{t("firewall.action")}</span>
            <FwSelect
              id="fw-action"
              value={form.action}
              options={ACTION_OPTS}
              disabled={busy}
              onChange={(action) => setForm({ ...form, action })}
            />
          </label>
          <label className="fw-field">
            <span>{t("firewall.proto")}</span>
            <FwSelect
              id="fw-proto"
              value={form.proto}
              options={PROTO_OPTS}
              disabled={busy}
              onChange={(proto) => setForm({ ...form, proto })}
            />
          </label>
          <label className="fw-field">
            <span>{t("firewall.port")}</span>
            <input
              value={form.port}
              onChange={(e) => setForm({ ...form, port: e.target.value })}
              placeholder="443 or 8000:8010"
              required
            />
          </label>
          <label className="fw-field">
            <span>{t("firewall.source")}</span>
            <input
              value={form.source}
              onChange={(e) => setForm({ ...form, source: e.target.value })}
              placeholder="any / 10.0.0.0/8"
            />
          </label>
          <label className="fw-field fw-field-wide">
            <span>{t("firewall.comment")}</span>
            <input
              value={form.comment}
              onChange={(e) => setForm({ ...form, comment: e.target.value })}
              maxLength={80}
            />
          </label>
        </div>
        <div className="fw-form-actions">
          <button
            type="submit"
            className={`primary${busy ? " is-saving" : ""}`}
            disabled={busy || !form.port.trim()}
          >
            {editNum != null ? t("common.save") : t("common.add")}
          </button>
          {editNum != null ? (
            <button type="button" disabled={busy} onClick={resetForm}>
              {t("common.cancel")}
            </button>
          ) : null}
        </div>
      </form>

      <div className="dashboard-card dashboard-card-wide">
        <h3>{t("firewall.iptables")}</h3>
        <p className="hint fw-section-hint">{t("firewall.iptables_hint")}</p>
        {policies.length > 0 ? (
          <div className="fw-policy-row">
            {policies.map((p) => (
              <span key={p.chain} className="fw-policy-chip">
                {p.chain}: <strong>{p.policy}</strong>
              </span>
            ))}
          </div>
        ) : null}

        <h4 className="fw-subhead">{t("firewall.docker")}</h4>
        <IptTable rows={docker} empty={t("firewall.docker_empty")} busy={busy} />

        <h4 className="fw-subhead">{t("firewall.nat")}</h4>
        <IptTable rows={nat} empty={t("firewall.nat_empty")} busy={busy} />
      </div>
    </div>
  );
}

function IptTable({
  rows,
  empty,
  busy,
}: {
  rows: IptRule[];
  empty: string;
  busy: boolean;
}) {
  return (
    <div className="table-scroll">
      <table className="routing-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{t("firewall.col_target")}</th>
            <th>{t("firewall.proto")}</th>
            <th>{t("firewall.col_from")}</th>
            <th>{t("firewall.col_dest")}</th>
            <th>{t("firewall.col_extra")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="hint">
                {busy ? t("common.loading") : empty}
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={`${r.num}-${r.target}-${r.destination}-${r.extra || ""}`}>
                <td>{r.num}</td>
                <td>{r.target}</td>
                <td>{r.proto}</td>
                <td>{r.source}</td>
                <td>{r.destination}</td>
                <td>{r.extra || ""}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
