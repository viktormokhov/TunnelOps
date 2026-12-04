/** Словарь /static/i18n/{lang}.json и t / pluralForm. */

const VAR = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g;

type PluralForms = { one?: string; few?: string; many?: string; other?: string };
type Dict = Record<string, string | PluralForms>;

let catalog: Dict = {};
let currentLang: "ru" | "en" = "ru";
const listeners = new Set<() => void>();

export function lang(): "ru" | "en" {
  return currentLang;
}

/** Подписка на смену языка без reload. */
export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function notifyLang(): void {
  listeners.forEach((fn) => fn());
}

export function pluralForm(n: number, code: string): string {
  const abs = Math.abs(Number(n) || 0);
  if (code !== "ru") return abs === 1 ? "one" : "other";
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return "one";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
  return "many";
}

function interpolate(text: string, vars?: Record<string, unknown>): string {
  if (!vars) return text;
  return text.replace(VAR, (m, key: string) =>
    vars[key] != null ? String(vars[key]) : m,
  );
}

export function t(key: string, vars?: Record<string, unknown>): string {
  let val: string | PluralForms | undefined = catalog[key];
  if (val && typeof val === "object") {
    const n = vars && (vars.n != null ? vars.n : vars.count);
    const form = pluralForm(Number(n), currentLang) as keyof PluralForms;
    val = val[form] || val.other || val.many || val.one;
  }
  if (typeof val !== "string") return key;
  return interpolate(val, vars);
}

export function uiLocale(): string {
  return currentLang === "en" ? "en-GB" : "ru-RU";
}

export function uiSortLocale(): string {
  return currentLang === "en" ? "en" : "ru";
}

function writeCookie(code: string): void {
  document.cookie = `lang=${code}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

async function loadCatalog(code: "ru" | "en"): Promise<void> {
  const r = await fetch(`/static/i18n/${code}.json`);
  if (!r.ok) throw new Error(`i18n ${code}: HTTP ${r.status}`);
  catalog = (await r.json()) as Dict;
  currentLang = code;
  document.documentElement.lang = code;
}

export function setLang(code: string): void {
  if (code !== "en" && code !== "ru") return;
  if (code === currentLang) return;
  try {
    localStorage.setItem("lang", code);
  } catch {
    /* private mode */
  }
  writeCookie(code);
  void loadCatalog(code).then(notifyLang);
}

export async function loadI18n(): Promise<void> {
  let code: "ru" | "en" = "ru";
  try {
    const stored = localStorage.getItem("lang");
    if (stored === "en" || stored === "ru") code = stored;
    else {
      const m = document.cookie.match(/(?:^|; )lang=(en|ru)/);
      if (m) code = m[1] as "ru" | "en";
    }
  } catch {
    const m = document.cookie.match(/(?:^|; )lang=(en|ru)/);
    if (m) code = m[1] as "ru" | "en";
  }
  writeCookie(code);
  await loadCatalog(code);
}
