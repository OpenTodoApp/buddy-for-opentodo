/** The languages to dictate in, as in OpenTodo's own voice settings. */
export const DICTATION_LANGUAGES = [
  ["ca", "Catalan"],
  ["da", "Danish"],
  ["nl", "Dutch"],
  ["en", "English"],
  ["fr", "French"],
  ["de", "German"],
  ["it", "Italian"],
  ["lv", "Latvian"],
  ["pl", "Polish"],
  ["pt", "Portuguese"],
  ["ru", "Russian"],
  ["es", "Spanish"],
  ["sv", "Swedish"],
  ["tr", "Turkish"],
  ["uk", "Ukrainian"],
] as const;

/** The language dictated in on this computer, or `auto` to let the speech service find out. */
export type DictationLanguage = "auto" | (typeof DICTATION_LANGUAGES)[number][0];

const KEY = "buddy.dictationLanguage";

export function readDictationLanguage(): DictationLanguage {
  const stored = localStorage.getItem(KEY);
  return DICTATION_LANGUAGES.find(([code]) => code === stored)?.[0] ?? "auto";
}

export function writeDictationLanguage(language: DictationLanguage): void {
  localStorage.setItem(KEY, language);
}
