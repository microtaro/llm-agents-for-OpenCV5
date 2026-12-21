import { createContext, useContext } from "react";
import { currentLang, type Lang } from "./index";
import en from "./examples.en.json";
import operations from "./exampleOperations.en.json";

interface Example {
  title: { original: string; english: string };
  words: Record<string, string>;
}

const examples: Record<string, Example> = en;
const shared: Record<string, string> = operations;

function translation(key: string | undefined, lang: Lang) {
  return lang === "en" && key && Object.hasOwn(examples, key) ? examples[key] : undefined;
}

export function datasetName(
  dataset: { name: string; example_key?: string },
  lang = currentLang(),
): string {
  const title = translation(dataset.example_key, lang)?.title;
  return title && dataset.name === title.original ? title.english : dataset.name;
}

export type FlowWords = {
  known: Record<string, string>;
  pending: Record<string, string>;
};

export function flowWords(fields?: FlowWords, generated?: Record<string, string>) {
  if (!fields) return undefined;
  const words = { ...fields.known };
  let waiting = 0;
  for (const [source, reference] of Object.entries(fields.pending)) {
    const translation = generated?.[source];
    if (!translation) waiting++;
    words[source] = translation || reference;
  }
  return { words, waiting };
}

export function exampleText(
  key: string | undefined,
  lang = currentLang(),
  flow?: Record<string, string>,
) {
  const words = translation(key, lang)?.words;
  return (text: string): string => {
    if (lang === "en" && flow && Object.hasOwn(flow, text)) return flow[text];
    if (!words || !text) return text;
    if (Object.hasOwn(words, text)) return words[text];
    if (Object.hasOwn(shared, text)) return shared[text];
    if (!/[\u3002\uff01\uff1f\n]/u.test(text)) return text;

    const lines = text.split("\n");
    const translated = [];
    for (const line of lines) {
      const sentences = line
        .split(/(?<=[\u3002\uff01\uff1f])/u)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!sentences.every((s) => Object.hasOwn(words, s))) return text;
      translated.push(sentences.map((s) => words[s]).join(" "));
    }
    return translated.join("\n");
  };
}

export function operationText(text: string, lang = currentLang()): string {
  if (lang !== "en" || !text) return text;
  if (Object.hasOwn(shared, text)) return shared[text];

  const separator = text.indexOf(": ");
  if (separator < 1) return text;
  const label = text.slice(0, separator);
  if (!Object.hasOwn(shared, label)) return text;
  const value = text.slice(separator + 2);
  return shared[label] + ": " + (Object.hasOwn(shared, value) ? shared[value] : value);
}

export const ExampleTextContext = createContext((text: string) => text);

export function useExampleText() {
  return useContext(ExampleTextContext);
}
