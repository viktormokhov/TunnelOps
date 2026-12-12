/** Модалка speedtest exit-пути. */

import { useEffect, useRef, useState } from "react";

import { api } from "../api";
import { t } from "../i18n";
import { fallbackExitId } from "../routing/state";
import type { RoutingSnapshot } from "../routing/types";
import { useShell } from "../shell/ShellContext";
import { withBusy } from "../ui/busy";

const PING_HOST = "1.1.1.1";
const SPEED_HOST = "speed.cloudflare.com";

function setGauge(
  arc: SVGPathElement | null,
  needle: SVGLineElement | null,
  ratio: number,
  animate: boolean,
) {
  const r = Math.max(0, Math.min(1, Number(ratio) || 0));
  const apply = () => {
    if (arc) arc.style.strokeDasharray = `${(r * 100).toFixed(1)} 100`;
    if (needle) needle.style.transform = `rotate(${(-90 + r * 180).toFixed(1)}deg)`;
  };
  if (!animate) {
    [arc, needle].forEach((el) => el?.classList.add("is-instant"));
    apply();
    requestAnimationFrame(() => {
      [arc, needle].forEach((el) => el?.classList.remove("is-instant"));
    });
    return;
  }
  apply();
}

function freezeGauge(
  arc: SVGPathElement | null,
  needle: SVGLineElement | null,
) {
  /** Зафиксировать текущий кадр анимации в inline — без рывка при снятии is-running. */
  if (needle) {
    const t = getComputedStyle(needle).transform;
    needle.classList.add("is-instant");
    if (t && t !== "none") needle.style.transform = t;
  }
  if (arc) {
    const dash = getComputedStyle(arc).strokeDasharray;
    arc.classList.add("is-instant");
    if (dash) arc.style.strokeDasharray = dash;
  }
}

type Props = {
  open: boolean;
  onClose: () => void;
};

export function SpeedtestModal({ open, onClose }: Props) {
  const { routing } = useShell();
  const [exitId, setExitId] = useState("direct");
  const [sizeMb, setSizeMb] = useState(5);
  const [running, setRunning] = useState(false);
  const [settling, setSettling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [down, setDown] = useState<string>(t("exits.speed_na"));
  const [up, setUp] = useState<string>(t("exits.speed_na"));
  const [ping, setPing] = useState<string>(t("exits.speed_na"));
  const [targetText, setTargetText] = useState("");
  const [howText, setHowText] = useState("");
  const [metaHtml, setMetaHtml] = useState("");

  const arcDown = useRef<SVGPathElement>(null);
  const arcUp = useRef<SVGPathElement>(null);
  const arcPing = useRef<SVGPathElement>(null);
  const needleDown = useRef<SVGLineElement>(null);
  const needleUp = useRef<SVGLineElement>(null);
  const needlePing = useRef<SVGLineElement>(null);

  const exits = routing?.exits || [];

  useEffect(() => {
    if (!open || !routing) return;
    const def = routing.default_exit || fallbackExitId(routing) || "direct";
    setExitId(exits.some((e) => e.id === def) ? def : "direct");
    resetGauges(false);
    updateTarget(routing, def, sizeMb);
  }, [open, routing]);

  function resetGauges(animate: boolean) {
    setGauge(arcDown.current, needleDown.current, 0, animate);
    setGauge(arcUp.current, needleUp.current, 0, animate);
    setGauge(arcPing.current, needlePing.current, 0, animate);
    const na = t("exits.speed_na");
    setDown(na);
    setUp(na);
    setPing(na);
    setMetaHtml("");
    setStatus("");
  }

  function updateTarget(
    snap: RoutingSnapshot,
    id: string,
    size: number,
    probe?: { ping_target?: string; speed_host?: string },
  ) {
    const pingT = probe?.ping_target || PING_HOST;
    const speedT = probe?.speed_host || SPEED_HOST;
    if (id === "direct") {
      setTargetText(t("exits.speed_target_direct", { ping: pingT, speed: speedT }));
    } else {
      const ex = (snap.exits || []).find((row) => row.id === id);
      setTargetText(
        t("exits.speed_target_exit", {
          label: (ex && (ex.label || ex.id)) || id,
          ping: pingT,
          speed: speedT,
        }),
      );
    }
    setHowText(t("exits.speed_how", { n: size }));
  }

  function methodLabel(method: string): string {
    const key = `exits.speed_method_${String(method || "").toLowerCase()}`;
    const label = t(key);
    return label === key ? String(method || "") : label;
  }

  async function onRun() {
    if (!exitId || !routing) return;
    await withBusy(busy, setBusy, async () => {
      resetGauges(false);
      setSettling(false);
      setRunning(true);
      setStatus(t("exits.speedtest_running"));
      let data: Record<string, unknown> | null = null;
      try {
        data = (await api(`/api/exits/${encodeURIComponent(exitId)}/path-check`, {
          method: "POST",
          body: JSON.stringify({ size_mb: sizeMb }),
        })) as Record<string, unknown> | null;
      } catch {
        data = null;
      }
      if (!data) {
        setRunning(false);
        setSettling(false);
        setStatus(t("common.error"));
        return;
      }
      if (!data.ok) {
        setRunning(false);
        setSettling(false);
        setStatus(t("exits.speedtest_fail", { error: String(data.error || "fail") }));
        return;
      }
      setStatus("");
      const dMb = data.download_mbps as number | null | undefined;
      const uMb = data.upload_mbps as number | null | undefined;
      const lat = data.latency_ms as number | null | undefined;
      const downRatio = dMb == null ? 0 : Math.min(1, Number(dMb) / 200);
      const upRatio = uMb == null ? 0 : Math.min(1, Number(uMb) / 100);
      const pingRatio = lat == null ? 0 : Math.min(1, Number(lat) / 300);
      const na = t("exits.speed_na");

      // Freeze animated frame → stop sweep → ease to final values.
      freezeGauge(arcDown.current, needleDown.current);
      freezeGauge(arcUp.current, needleUp.current);
      freezeGauge(arcPing.current, needlePing.current);
      setSettling(true);
      setRunning(false);
      requestAnimationFrame(() => {
        [arcDown, arcUp, arcPing, needleDown, needleUp, needlePing].forEach((ref) => {
          ref.current?.classList.remove("is-instant");
        });
        setGauge(arcDown.current, needleDown.current, downRatio, true);
        setGauge(arcUp.current, needleUp.current, upRatio, true);
        setGauge(arcPing.current, needlePing.current, pingRatio, true);
        setDown(dMb == null ? na : t("exits.speed_mbps", { n: Number(dMb).toFixed(1) }));
        setUp(uMb == null ? na : t("exits.speed_mbps", { n: Number(uMb).toFixed(1) }));
        setPing(lat == null ? na : t("exits.speed_ms", { n: Math.round(Number(lat)) }));
      });

      const chips: string[] = [];
      const jitter = data.jitter_ms;
      if (jitter != null) {
        chips.push(
          `<div class="speedtest-chip"><span class="speedtest-chip-label">${t("exits.speed_jitter")}</span><span class="speedtest-chip-value">${t("exits.speed_ms", { n: Math.round(Number(jitter)) })}</span></div>`,
        );
      }
      if (data.min_ms != null && data.max_ms != null) {
        chips.push(
          `<div class="speedtest-chip"><span class="speedtest-chip-label">${t("exits.speed_range")}</span><span class="speedtest-chip-value">${Math.round(Number(data.min_ms))}–${Math.round(Number(data.max_ms))} ms</span></div>`,
        );
      }
      if (data.method) {
        chips.push(
          `<div class="speedtest-chip"><span class="speedtest-chip-label">${t("exits.speed_latency_via")}</span><span class="speedtest-chip-value">${methodLabel(String(data.method))}</span></div>`,
        );
      }
      if (data.size_mb != null) {
        chips.push(
          `<div class="speedtest-chip"><span class="speedtest-chip-label">${t("exits.speed_size")}</span><span class="speedtest-chip-value">${Number(data.size_mb)} MB</span></div>`,
        );
      }
      window.setTimeout(() => {
        setMetaHtml(chips.join(""));
        setSettling(false);
      }, 220);
      updateTarget(routing, exitId, sizeMb, {
        ping_target: String(data.ping_target || PING_HOST),
        speed_host: String(data.speed_host || SPEED_HOST),
      });
    });
  }

  if (!open) return null;

  return (
    <div
      id="speedtest-modal"
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="speedtest-modal-title"
    >
      <div className="modal-backdrop" data-close-speedtest-modal onClick={onClose} />
      <div
        className={`modal-card speedtest-card${running ? " is-running" : ""}${settling ? " is-settling" : ""}`}
      >
        <header className="modal-header">
          <h3 id="speedtest-modal-title">{t("exits.speedtest")}</h3>
          <button
            type="button"
            className="modal-close"
            data-close-speedtest-modal
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="speedtest-body">
          <div className="speedtest-controls">
            <label className="ui-field speedtest-exit-field">
              <span className="ui-field-label">{t("exits.speed_route")}</span>
              <select
                id="speedtest-exit"
                className="ui-select"
                value={exitId}
                onChange={(e) => {
                  setExitId(e.target.value);
                  if (routing) updateTarget(routing, e.target.value, sizeMb);
                }}
              >
                <option value="direct">{t("exits.speed_direct")}</option>
                {exits.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.label || ex.id} ({ex.id})
                  </option>
                ))}
              </select>
            </label>
            <label className="ui-field speedtest-size-field">
              <span className="ui-field-label">{t("exits.speed_size")}</span>
              <select
                id="speedtest-size"
                className="ui-select"
                value={sizeMb}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setSizeMb(n);
                  if (routing) updateTarget(routing, exitId, n);
                }}
              >
                {[5, 10, 25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n} MB
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="speedtest-target hint" id="speedtest-target">
            {targetText}
          </p>
          <p className="speedtest-how hint" id="speedtest-how">
            {howText}
          </p>
          <div className="speedtest-gauges" aria-live="polite">
            {(["down", "up", "ping"] as const).map((kind) => (
              <div key={kind} className="speedtest-gauge" data-kind={kind}>
                <svg viewBox="0 0 200 130" className="speedtest-dial" aria-hidden="true">
                  <path
                    className="speedtest-arc-bg"
                    d="M20 110 A80 80 0 0 1 180 110"
                    fill="none"
                  />
                  <path
                    ref={
                      kind === "down"
                        ? arcDown
                        : kind === "up"
                          ? arcUp
                          : arcPing
                    }
                    className="speedtest-arc-fg"
                    id={`speedtest-arc-${kind}`}
                    d="M20 110 A80 80 0 0 1 180 110"
                    fill="none"
                    pathLength={100}
                  />
                  <line
                    ref={
                      kind === "down"
                        ? needleDown
                        : kind === "up"
                          ? needleUp
                          : needlePing
                    }
                    className="speedtest-needle"
                    id={`speedtest-needle-${kind}`}
                    x1="100"
                    y1="110"
                    x2="100"
                    y2="40"
                  />
                  <circle cx="100" cy="110" r="5" className="speedtest-hub" />
                </svg>
                <div className="speedtest-readout">
                  <strong id={`speedtest-${kind}-value`}>
                    {kind === "down" ? down : kind === "up" ? up : ping}
                  </strong>
                  <span>
                    {kind === "down"
                      ? t("exits.speed_down")
                      : kind === "up"
                        ? t("exits.speed_up")
                        : t("exits.speed_ping")}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div
            className="speedtest-meta"
            id="speedtest-meta"
            dangerouslySetInnerHTML={{ __html: metaHtml }}
          />
        </div>
        <footer className="modal-footer">
          <span id="speedtest-status" className="hint" role="status">
            {status}
          </span>
          <button
            type="button"
            className={`primary${busy ? " is-saving" : ""}`}
            id="speedtest-run"
            disabled={busy}
            onClick={() => void onRun()}
          >
            {t("exits.speedtest_run")}
          </button>
        </footer>
      </div>
    </div>
  );
}