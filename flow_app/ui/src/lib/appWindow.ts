export function isAppWindow(search: string): boolean {
  return new URLSearchParams(search).get("window") === "app";
}

export const IN_APP_WINDOW =
  typeof window === "undefined" ? false : isAppWindow(window.location.search);
