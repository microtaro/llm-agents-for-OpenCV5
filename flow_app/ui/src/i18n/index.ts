import { useSyncExternalStore } from "react";
import en from "./en.json";
import ja from "./ja.json";

export type Lang = "ja" | "en";
const DICTS: Record<Lang, Record<string, string>> = { ja, en };
const KEY = "agent-app.lang";

export function startLang(saved: string | null, browser: string): Lang {
  if (saved === "ja" || saved === "en") return saved;
  return browser.toLowerCase().startsWith("ja") ? "ja" : "en";
}

function initial(): Lang {
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(KEY);
  } catch {

  }
  return startLang(saved, window.navigator.language ?? "");
}

let lang: Lang = typeof window === "undefined" ? "ja" : initial();
const listeners = new Set<() => void>();

export function t(key: string, vars: Record<string, string | number> = {}): string {
  return fill(DICTS[lang][key] ?? key, vars, lang);
}

export function fill(text: string, vars: Record<string, string | number>, language: Lang): string {
  const rules = new Intl.PluralRules(language);
  return text
    .replace(
      /\{(\w+)\|([^|{}]*)\|([^|{}]*)\}/g,
      (whole, name: string, one: string, other: string) =>
        name in vars ? (rules.select(Number(vars[name])) === "one" ? one : other) : whole,
    )
    .replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

export function has(key: string): boolean {
  return key in DICTS[lang];
}

export function setLang(next: Lang) {
  lang = next;
  try {
    window.localStorage.setItem(KEY, next);
  } catch {

  }
  document.documentElement.lang = next;
  listeners.forEach((listener) => listener());
}

export function currentLang(): Lang {
  return lang;
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => lang,
  );
}

export function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(lang === "ja" ? "ja-JP" : "en-US", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const references = (
  ["report.record", "draft.against.version", "out.write", "out.writeId"] as const
).map((key) => {
  const [prefix, field, suffix] = ja[key].split(/\{(\w+)\}/);
  const literal = (part: string) => part.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return {
    pattern: new RegExp(
      `(^|[\\s(\\[])${literal(prefix)}\\s*(\\d+)${suffix ? "\\s*" : ""}${literal(suffix)}(?=$|[\\s,)\\]:!?]|\\.(?!\\w))`,
      "gu",
    ),
    format: (n: string) => fill(en[key], { [field]: n }, "en"),
  };
});

export function answerReferences(text: string, language = currentLang()): string {
  if (language !== "en" || !/[A-Za-z]{2,}/.test(text)) return text;
  const parts = text.split(/(```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”)/gu);
  for (let i = 0; i < parts.length; i += 2) {
    for (const { pattern, format } of references) {
      parts[i] = parts[i].replace(pattern, (_, start, n) => start + format(n));
    }
    if (/[\u3040-\u30ff\u3400-\u9fff]/u.test(parts[i])) return text;
  }
  return parts.join("");
}
