/** Clients parity — только на стенде с пирами. */

import { test } from "@playwright/test";

test("clients peer checklist", async () => {
  test.skip(
    !process.env.TUNNELOPS_E2E_CLIENTS,
    "Set TUNNELOPS_E2E_CLIENTS=1 on a stand with peers",
  );
  // alias без Save → no PUT; AWG enabled → POST /enabled; VLESS Save → vless_policies
  test.skip(true, "peer fixtures not wired yet");
});
