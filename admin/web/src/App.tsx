import { useEffect, useState } from "react";

import { LoginPage } from "./LoginPage";
import { subscribeLang } from "./i18n";
import { Shell } from "./shell/Shell";

export function App() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeLang(() => setTick((n) => n + 1)), []);

  if (location.pathname === "/login") return <LoginPage />;
  return <Shell />;
}
