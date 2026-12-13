/** Метаданные inbound-протоколов в настройках. */

import { t } from "../../i18n";

export type ProtocolId = "amnezia" | "wireguard" | "vless_reality";

export type ProtocolMeta = {
  title: string;
  descKey: string;
  transport: "udp" | "tcp";
};

export const PROTOCOL_ORDER: ProtocolId[] = [
  "amnezia",
  "wireguard",
  "vless_reality",
];

export const PROTOCOL_META: Record<ProtocolId, ProtocolMeta> = {
  amnezia: {
    title: "AmneziaWG 3.x",
    descKey: "clients.tab_awg",
    transport: "udp",
  },
  wireguard: {
    title: "WireGuard",
    descKey: "clients.tab_wg",
    transport: "udp",
  },
  vless_reality: {
    title: "VLESS + Reality",
    descKey: "clients.tab_vless",
    transport: "tcp",
  },
};

export function protocolDesc(id: ProtocolId): string {
  return t(PROTOCOL_META[id].descKey);
}

export function disableProtocolConfirm(title: string): string {
  return (
    `${t("s.8952d5366d")}${title}?\n\n` +
    t("s.ae5e6ff561") +
    t("s.52ba412df4") +
    t("s.5cbe91e63c") +
    t("s.184a12a2f0") +
    t("common.continue_q")
  );
}
