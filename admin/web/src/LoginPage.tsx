/** Страница входа: нативный POST /login, язык через setLang. */

import { useEffect } from "react";

import { lang, setLang, t } from "./i18n";

export function LoginPage() {
  const error = new URLSearchParams(location.search).has("error");
  const code = lang();

  useEffect(() => {
    document.body.classList.add("login-page");
    return () => document.body.classList.remove("login-page");
  }, []);

  useEffect(() => {
    document.title = t("login.title");
  }, [code]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch("/api/boot");
        if (!cancelled && r.ok) location.replace("/");
      } catch {
        /* not authed */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <div className="login-bg" aria-hidden="true" />
      <main className="login-shell">
        <section className="login-card">
          <header className="login-card-header">
            <div
              className="lang-switch login-lang"
              role="group"
              aria-label={t("lang.switch")}
            >
              {(["ru", "en"] as const).map((c) => {
                const on = code === c;
                return (
                  <button
                    key={c}
                    type="button"
                    className={`lang-switch-btn${on ? " is-active" : ""}`}
                    aria-pressed={on}
                    onClick={() => setLang(c)}
                  >
                    {c.toUpperCase()}
                  </button>
                );
              })}
            </div>
            <div className="login-logo" aria-hidden="true">
              <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="24" cy="24" r="22" stroke="currentColor" strokeWidth="2" opacity="0.35" />
                <path
                  d="M10 24h28M24 10v28"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  opacity="0.5"
                />
                <circle cx="24" cy="24" r="6" fill="currentColor" />
              </svg>
            </div>
            <h1>TunnelOps</h1>
          </header>
          <form className="login-form" method="post" action="/login">
            {error ? (
              <div className="login-error" role="alert">
                <span className="login-error-icon" aria-hidden="true">
                  !
                </span>
                <span>{t("login.bad_password")}</span>
              </div>
            ) : null}
            <label className="login-field">
              <input
                type="password"
                name="password"
                required
                autoFocus
                autoComplete="current-password"
                aria-label={t("login.password")}
                placeholder={t("login.password")}
              />
            </label>
            <button type="submit" className="login-submit">
              {t("login.submit")}
            </button>
          </form>
        </section>
        <p className="login-footer">{t("login.footer")}</p>
      </main>
    </>
  );
}
