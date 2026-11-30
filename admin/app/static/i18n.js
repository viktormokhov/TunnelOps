/* Shared with admin/app/i18n.py. Catalog is inlined as window.__I18N. */
(function () {
  var VAR = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;

  function lang() {
    return window.__I18N_LANG === "en" ? "en" : "ru";
  }

  function interpolate(text, vars) {
    if (!vars) return text;
    return String(text).replace(VAR, function (m, key) {
      return vars[key] != null ? String(vars[key]) : m;
    });
  }

  function pluralForm(n, code) {
    n = Math.abs(Number(n) || 0);
    if (code !== "ru") return n === 1 ? "one" : "other";
    var mod10 = n % 10;
    var mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
    return "many";
  }

  function t(key, vars) {
    var dict = window.__I18N || {};
    var val = dict[key];
    if (val && typeof val === "object") {
      var n = vars && (vars.n != null ? vars.n : vars.count);
      var form = pluralForm(n, lang());
      val = val[form] || val.other || val.many || val.one;
    }
    if (typeof val !== "string") return key;
    return interpolate(val, vars);
  }

  function applyI18n(root) {
    var scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll("[data-i18n]").forEach(function (el) {
      if (el.querySelector("svg, input, button, select, textarea")) return;
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    scope.querySelectorAll("[data-i18n-html]").forEach(function (el) {
      el.innerHTML = t(el.getAttribute("data-i18n-html"));
    });
    scope.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
    });
    scope.querySelectorAll("[data-i18n-title]").forEach(function (el) {
      el.setAttribute("title", t(el.getAttribute("data-i18n-title")));
    });
    scope.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria")));
    });
    scope.querySelectorAll("[data-i18n-label]").forEach(function (el) {
      el.label = t(el.getAttribute("data-i18n-label"));
    });
  }

  function writeCookie(code) {
    document.cookie = "lang=" + code + "; Path=/; Max-Age=31536000; SameSite=Lax";
  }

  function setLang(code) {
    if (code !== "en" && code !== "ru") return;
    try { localStorage.setItem("lang", code); } catch (e) { /* private mode */ }
    writeCookie(code);
    if (code !== lang()) location.reload();
  }

  function uiLocale() {
    return lang() === "en" ? "en-GB" : "ru-RU";
  }

  function uiSortLocale() {
    return lang() === "en" ? "en" : "ru";
  }

  window.t = t;
  window.applyI18n = applyI18n;
  window.setLang = setLang;
  window.uiLocale = uiLocale;
  window.uiSortLocale = uiSortLocale;

  try {
    var stored = localStorage.getItem("lang");
    if ((stored === "en" || stored === "ru") && stored !== lang()) {
      writeCookie(stored);
      location.replace(location.pathname + location.search + location.hash);
      return;
    }
  } catch (e) { /* ignore */ }

  document.documentElement.lang = lang();

  function boot() {
    applyI18n(document);
    document.querySelectorAll("[data-set-lang]").forEach(function (btn) {
      var code = btn.getAttribute("data-set-lang");
      var on = code === lang();
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        setLang(code);
      });
    });
    document.documentElement.classList.remove("i18n-boot");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
