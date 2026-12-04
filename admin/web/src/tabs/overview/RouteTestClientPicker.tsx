/** Кастомный выбор клиента для теста маршрута. */

import { useEffect, useRef, useState } from "react";

import { t } from "../../i18n";
import type { DashboardClient } from "./types";

type Props = {
  clients: DashboardClient[];
  value: string;
  onChange: (vpnIp: string) => void;
};

export function RouteTestClientPicker({ clients, value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const rows = clients.filter((r) => r.vpn_ip);
  const currentRow = rows.find((r) => r.vpn_ip === value);
  const label = currentRow
    ? `${currentRow.name || currentRow.display_name || currentRow.amnezia_name || currentRow.vpn_ip} · ${currentRow.vpn_ip}`
    : t("routes.no_client");

  const items = [
    {
      value: "",
      name: t("routes.no_client"),
      meta: t("routes.global_rules_lower"),
      type: "",
    },
    ...rows.map((r) => ({
      value: r.vpn_ip,
      name: r.name || r.display_name || r.amnezia_name || r.vpn_ip,
      meta: r.vpn_ip,
      type: r.tunnel_type === "wireguard" ? "WG" : "Amnezia",
    })),
  ];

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
    <>
      <select
        id="route-test-client"
        className="rt-select-native"
        aria-hidden
        tabIndex={-1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{t("routes.no_client_opt")}</option>
        {rows.map((r) => {
          const name =
            r.name || r.display_name || r.amnezia_name || r.vpn_ip;
          return (
            <option key={r.vpn_ip} value={r.vpn_ip}>
              {name} · {r.vpn_ip}
            </option>
          );
        })}
      </select>
      <div
        ref={rootRef}
        className={`rt-select${open ? " is-open" : ""}`}
        id="route-test-client-picker"
      >
        <button
          type="button"
          className="rt-select-trigger"
          id="route-test-client-trigger"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen((v) => !v);
          }}
        >
          <span className="rt-select-label">{label}</span>
          <span className="rt-select-caret" aria-hidden />
        </button>
        <div
          className={`rt-select-menu${open ? "" : " hidden"}`}
          id="route-test-client-menu"
          role="listbox"
        >
          {items.map((it) => (
            <button
              key={it.value || "__global"}
              type="button"
              className={`rt-select-option${it.value === value ? " is-active" : ""}`}
              role="option"
              aria-selected={it.value === value}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onChange(it.value);
                setOpen(false);
              }}
            >
              <span className="rt-select-option-main">
                {it.type ? (
                  <span
                    className={`health-pill health-pill-sm ${it.type === "WG" ? "tunnel-wg" : "tunnel-awg"}`}
                  >
                    {it.type}
                  </span>
                ) : (
                  <span className="rt-select-globe">◎</span>
                )}
                <span className="rt-select-name">{it.name}</span>
              </span>
              <span className="rt-select-meta">{it.meta}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}