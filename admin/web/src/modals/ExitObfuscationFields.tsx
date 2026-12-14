/** Поля AmneziaWG junk/HPK + кнопка «Сгенерировать». */

import { api } from "../api";
import { t } from "../i18n";

export type ObfuscationValues = {
  Jc: string;
  Jmin: string;
  Jmax: string;
  S1: string;
  S2: string;
  S3: string;
  S4: string;
  H1: string;
  H2: string;
  H3: string;
  H4: string;
  HeaderProtectionKey: string;
};

export const EMPTY_OBFUSCATION: ObfuscationValues = {
  Jc: "",
  Jmin: "",
  Jmax: "",
  S1: "",
  S2: "",
  S3: "",
  S4: "",
  H1: "",
  H2: "",
  H3: "",
  H4: "",
  HeaderProtectionKey: "",
};

const INT_KEYS = ["Jc", "Jmin", "Jmax", "S1", "S2", "S3", "S4"] as const;
const H_KEYS = ["H1", "H2", "H3", "H4"] as const;

export function obfuscationFromApi(raw: unknown): ObfuscationValues {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const next = { ...EMPTY_OBFUSCATION };
  for (const key of Object.keys(next) as (keyof ObfuscationValues)[]) {
    const val = src[key];
    if (val != null && String(val).trim()) next[key] = String(val).trim();
  }
  return next;
}

export function obfuscationPayload(values: ObfuscationValues): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(values) as (keyof ObfuscationValues)[]) {
    const text = values[key].trim();
    if (text) out[key] = text;
  }
  return out;
}

type Props = {
  values: ObfuscationValues;
  onChange: (next: ObfuscationValues) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
  /** Без fieldset — для вкладки Connection. */
  compact?: boolean;
};

export function ExitObfuscationFields({
  values,
  onChange,
  onError,
  disabled,
  compact,
}: Props) {
  const setField = (key: keyof ObfuscationValues, value: string) => {
    onChange({ ...values, [key]: value });
  };

  const onGenerate = async () => {
    try {
      const res = (await api("/api/routing/tunnels/generate-obfuscation", {
        method: "POST",
        body: "{}",
      })) as { obfuscation?: Record<string, string> } | null;
      if (res?.obfuscation) {
        onChange(obfuscationFromApi(res.obfuscation));
      }
    } catch (err) {
      onError?.(String(err instanceof Error ? err.message : err));
    }
  };

  const body = (
    <>
      {!compact ? (
        <p className="hint exit-obf-hint">{t("exit.obfuscation_hint")}</p>
      ) : (
        <div className="exit-obf-toolbar">
          <p className="hint exit-obf-hint">{t("exit.obfuscation_hint")}</p>
          <button type="button" disabled={disabled} onClick={() => void onGenerate()}>
            {t("exit.obfuscation_gen")}
          </button>
        </div>
      )}
      {!compact ? (
        <div className="exit-obf-actions">
          <button type="button" disabled={disabled} onClick={() => void onGenerate()}>
            {t("exit.obfuscation_gen")}
          </button>
        </div>
      ) : null}
      <div className="exit-obf-grid exit-obf-ints">
        {INT_KEYS.map((key) => (
          <label key={key} className="ui-field">
            <span className="ui-field-label">{key}</span>
            <input
              value={values[key]}
              onChange={(e) => setField(key, e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
            />
          </label>
        ))}
      </div>
      <div className="exit-obf-grid exit-obf-h">
        {H_KEYS.map((key) => (
          <label key={key} className="ui-field">
            <span className="ui-field-label">{key}</span>
            <input
              value={values[key]}
              onChange={(e) => setField(key, e.target.value)}
              placeholder="a-b"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
            />
          </label>
        ))}
      </div>
      <label className="ui-field">
        <span className="ui-field-label">{t("exit.hpk")}</span>
        <input
          value={values.HeaderProtectionKey}
          onChange={(e) => setField("HeaderProtectionKey", e.target.value)}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
        />
      </label>
    </>
  );

  if (compact) {
    return <div className="exit-obf-compact">{body}</div>;
  }

  return (
    <fieldset className="exit-conn-fieldset exit-obf-fieldset">
      <legend>{t("exit.obfuscation")}</legend>
      {body}
    </fieldset>
  );
}
