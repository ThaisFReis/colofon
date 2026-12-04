// Two languages, written side by side where they are used. The app sets the
// language; every other module only reads it. Portuguese is the default.
export type Lang = 'pt' | 'en';
export const LANG_KEY = 'colofon:lang';
let current: Lang = 'pt';
export const lang = () => current;
export function setLang(next: Lang) { current = next; }
export const L = (pt: string, en: string) => current === 'pt' ? pt : en;
export const locale = () => L('pt-BR', 'en-US');
/** The link (`?lang=`) wins over the saved choice, which wins over the browser. */
export function detectLang(search: string, saved: string | null, browser: string): Lang {
  const asked = new URLSearchParams(search).get('lang') || saved;
  if (asked === 'pt' || asked === 'en') return asked;
  return browser.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}
/** A message written by the app, already in plain language: shown as it is. */
export class AppError extends Error {}
