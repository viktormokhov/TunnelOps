/** Снимок GET /api/boot. */

export type Boot = {
  enable_lan_access: boolean;
  adguard_ui_url: string;
  dns_primary: string;
  dns_secondary: string;
};
