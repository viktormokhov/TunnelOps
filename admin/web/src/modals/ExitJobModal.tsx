/** Модалка прогресса exit-джоба. */

import { useEffect, useRef, useState } from "react";

import { api } from "../api";
import { t } from "../i18n";
import { fetchRoutingSettings } from "../routing/save";
import { removeCustomExitLocal } from "../routing/state";
import type { ExitJob } from "../routing/types";
import { useShell } from "../shell/ShellContext";
import { confirmDialog } from "../ui/confirmDialog";

const STEP_MARK: Record<string, string> = {
  done: "✓",
  running: "…",
  error: "✗",
  pending: "·",
};

const ADVICE_CAT: Record<string, string> = {
  ssh: "SSH",
  firewall: "Firewall",
  ids: "IDS",
  updates: "Updates",
  docker: "Docker",
  network: "Network",
  kernel: "Kernel",
  audit: "Audit",
  general: "Misc",
};

const ADVICE_PRI: Record<string, string> = {
  high: t("priority.high"),
  medium: t("priority.medium"),
  low: t("priority.low"),
};

function localizeJobError(msg: string): string {
  const raw = String(msg || "");
  if (raw === "interrupted (admin restarted)" || raw === "прервано (админка перезапущена)") {
    return t("apply.interrupted_error");
  }
  if (raw === "FAIL (interrupted — admin restarted)" || raw === "FAIL (прервано — админка перезапущена)") {
    return t("apply.interrupted_line");
  }
  return raw;
}

type Props = {
  jobId: string | null;
  onClose: () => void;
  onInProgress: (busy: boolean) => void;
};

export function ExitJobModal({ jobId, onClose, onInProgress }: Props) {
  const { routing, setRouting, showError } = useShell();
  const [job, setJob] = useState<ExitJob | null>(null);
  const [logOpen, setLogOpen] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logPreRef = useRef<HTMLPreElement | null>(null);
  const failures = useRef(0);
  const routingRef = useRef(routing);
  routingRef.current = routing;

  useEffect(() => {
    if (!jobId) {
      setJob(null);
      onInProgress(false);
      return;
    }
    setLogOpen(true);
    setJob({
      status: "pending",
      steps: [],
      log_tail: [],
    });
    failures.current = 0;

    const poll = async () => {
      let next: ExitJob | null = null;
      try {
        next = (await api(`/api/exits/jobs/${jobId}`)) as ExitJob | null;
        failures.current = 0;
      } catch (err) {
        failures.current += 1;
        if (failures.current < 5) {
          timer.current = setTimeout(poll, 1000);
          return;
        }
        showError(String(err instanceof Error ? err.message : err));
        onInProgress(false);
        return;
      }
      if (!next) return;
      setJob(next);
      const running = next.status === "pending" || next.status === "running";
      onInProgress(running);
      if (running) {
        timer.current = setTimeout(poll, 1000);
        return;
      }
      const snap = routingRef.current;
      const loaded = await fetchRoutingSettings(false, snap);
      if (loaded) setRouting(loaded);
      if (next.status === "done") {
        onInProgress(false);
        return;
      }
      if (next.error) {
        showError(localizeJobError(next.error));
        if (
          next.type === "delete" &&
          /secrets missing/.test(next.error) &&
          (await confirmDialog(t("exit.delete_manual_confirm"), { danger: true }))
        ) {
          const id = next.exit_id || "";
          if (snap) setRouting(removeCustomExitLocal(snap, id));
        }
      }
      onInProgress(false);
    };

    void poll();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // routing в deps давал рестарт poll → модалка дёргалась на ошибке
  }, [jobId, onInProgress, setRouting, showError]);

  useEffect(() => {
    const el = logPreRef.current;
    if (!el || !logOpen) return;
    el.scrollTop = el.scrollHeight;
  }, [job?.log_tail, job?.error, job?.status, logOpen]);

  if (!jobId) return null;

  const statusText =
    job?.status === "done"
      ? t("common.done")
      : job?.status === "error"
        ? t("common.error")
        : t("common.in_progress");

  const title =
    job?.type === "delete"
      ? `${t("exit.job_delete")}${job.exit_id || ""}`
      : `${t("exit.job_install")}${job?.exit_id || ""}`;

  const lines = [...(job?.log_tail || [])];
  if (job?.status === "error" && job.error) {
    lines.push(`ERROR: ${localizeJobError(job.error)}`);
  }

  const rec = job?.recommendations;
  const items = rec?.items || [];
  const digest = rec?.facts_digest || [];
  const hasAdvice = !!(items.length || rec?.summary);

  return (
    <div id="exit-job-modal" className="modal" role="dialog" aria-modal="true" aria-labelledby="exit-job-title">
      <div className="modal-backdrop" data-close-exit-job onClick={onClose} />
      <div className={`modal-card exit-job-card${hasAdvice ? " has-advice" : ""}`}>
        <header className="modal-header">
          <div className="modal-header-stack">
            <h3 id="exit-job-title">{title}</h3>
            <p className="modal-header-meta" id="exit-job-status">
              {statusText}
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            data-close-exit-job
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="exit-job-body">
          <div className="exit-job-main">
            <ol id="exit-job-steps" className="exit-job-steps">
              {(job?.steps || []).map((s, i) => {
                const mark = STEP_MARK[s.status || ""] || "·";
                const detail = s.detail ? ` — ${s.detail}` : "";
                return (
                  <li key={s.id || i} data-status={s.status || ""}>
                    {mark} {s.label || s.id}
                    {detail}
                  </li>
                );
              })}
            </ol>
            <details
              id="exit-job-log-wrap"
              className="exit-job-log-wrap"
              open={logOpen}
              onToggle={(e) => setLogOpen((e.target as HTMLDetailsElement).open)}
            >
              <summary>{t("exit.install_log")}</summary>
              <pre id="exit-job-log" className="exit-job-log" ref={logPreRef}>
                {lines.length ? lines.join("\n") : t("common.starting")}
              </pre>
            </details>
          </div>
          <aside
            id="exit-job-advice"
            className={`exit-job-advice${hasAdvice ? "" : " hidden"}`}
          >
            <div className="exit-job-advice-head">
              <div className="exit-job-advice-label">Hardening</div>
              <span id="exit-job-advice-meta" className="exit-job-advice-meta">
                {rec
                  ? `${items.length}${t("exit.items_mid")}${rec.source === "llm" ? "LLM" : "fallback"}${rec.warning ? ` · ${rec.warning}` : ""}`
                  : ""}
              </span>
            </div>
            <p id="exit-job-advice-summary" className="exit-job-advice-summary">
              {rec?.summary || ""}
            </p>
            <div id="exit-job-advice-chips" className="exit-job-advice-chips">
              {digest.map((c) => (
                <span key={c.key} className="exit-job-chip" data-key={c.key || ""}>
                  <b>{c.key}</b> {c.value}
                </span>
              ))}
            </div>
            <ul id="exit-job-advice-list" className="exit-job-advice-list">
              {[...items]
                .sort((a, b) => {
                  const order = { high: 0, medium: 1, low: 2 };
                  return (order[a.priority as keyof typeof order] ?? 9) -
                    (order[b.priority as keyof typeof order] ?? 9);
                })
                .map((it, i) => (
                  <li key={i} data-priority={it.priority || "medium"}>
                    <div className="exit-job-advice-row">
                      <span className="exit-job-pri" data-priority={it.priority || "medium"}>
                        {ADVICE_PRI[it.priority || "medium"] || it.priority}
                      </span>
                      <span className="exit-job-cat">
                        {ADVICE_CAT[it.category || ""] || it.category || "Misc"}
                      </span>
                    </div>
                    <strong>{it.title}</strong>
                    <span>{it.detail}</span>
                  </li>
                ))}
            </ul>
          </aside>
        </div>
        <footer className="modal-footer">
          <button type="button" data-close-exit-job id="exit-job-close-btn" onClick={onClose}>
            {t("common.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}