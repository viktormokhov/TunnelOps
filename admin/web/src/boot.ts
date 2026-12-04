/** Снимок GET /api/boot. */

import { api } from "./api";

export type Boot = {
  enable_lan_access: boolean;
  adguard_ui_url: string;
  dns_primary: string;
  dns_secondary: string;
};

export async function loadBoot(): Promise<Boot | null> {
  return (await api("/api/boot")) as Boot | null;
}
