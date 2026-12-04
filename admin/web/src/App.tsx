import { LoginPage } from "./LoginPage";
import { Shell } from "./shell/Shell";

export function App() {
  if (location.pathname === "/login") return <LoginPage />;
  return <Shell />;
}
