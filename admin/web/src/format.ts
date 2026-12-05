/** Форматирование байтов, битрейта, uptime. */

import { t, uiLocale } from "./i18n";

export function formatBytes(n: number): string {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(1)} KB`;
  if (v < 1024 ** 3) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (v < 1024 ** 4) return `${(v / 1024 ** 3).toFixed(2)} GB`;
  return `${(v / 1024 ** 4).toFixed(2)} TB`;
}

export function formatBitrate(bps: number): string {
  const n = Number(bps) || 0;
  if (n < 1000) return `${n.toFixed(0)} B/s`;
  if (n < 1e6) return `${(n / 1000).toFixed(1)} KB/s`;
  if (n < 1e9) return `${(n / 1e6).toFixed(2)} MB/s`;
  return `${(n / 1e9).toFixed(2)} GB/s`;
}

export function formatUptime(sec: number | null | undefined): string {
  if (sec == null || Number.isNaN(Number(sec))) return "—";
  const s = Math.max(0, Math.floor(Number(sec)));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days > 0) return `${days}${t("time.day_sp")}${hours}${t("time.hour_suf")}`;
  if (hours > 0) return `${hours}${t("time.hour_sp")}${mins}${t("time.min_suf")}`;
  if (mins > 0) return `${mins}${t("time.min_suf")}`;
  return `${s}${t("time.sec_suf")}`;
}

export function formatHandshakeAge(sec: number | null | undefined): {
  text: string;
  cls: string;
} {
  if (sec == null || sec === undefined) {
    return { text: t("time.none"), cls: "off" };
  }
  if (sec <= 180) {
    if (sec < 60) return { text: `${sec}${t("time.sp_sec")}`, cls: "ok" };
    return { text: `${Math.floor(sec / 60)}${t("time.sp_min")}`, cls: "ok" };
  }
  if (sec < 3600) {
    return { text: `${Math.floor(sec / 60)}${t("time.sp_min")}`, cls: "stale" };
  }
  if (sec < 86400) {
    return { text: `${Math.floor(sec / 3600)}${t("time.sp_hour")}`, cls: "stale" };
  }
  return { text: `${Math.floor(sec / 86400)}${t("time.sp_day")}`, cls: "stale" };
}

export function containerDisplayName(name: string): string {
  if (name === "vpn-core") return "vpn-core";
  if (name === "sing-box-router") return "sing-box";
  if (name === "amnezia-awg2") return "Amnezia";
  if (name === "adguardhome") return "AdGuard";
  if (name === "tunnel-ops" || name === "tunnel_ops") return "Admin";
  if (name === "vless-tcp-map") return "VLESS map";
  return name;
}

export function formatLocaleDateTime(iso: string | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(uiLocale());
  } catch {
    return "—";
  }
}

export function formatLocaleTime(iso: string | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleTimeString(uiLocale());
  } catch {
    return "—";
  }
}