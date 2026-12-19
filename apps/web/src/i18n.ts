import { reactive } from 'vue';
import '../../api/src/admin-i18n.js';

export const i18n = reactive({
  lang: window.I18N!.currentLang()
});

export function t(key: string, vars?: Record<string, string | number>) {
  const dictionaries = window.I18N!;
  let text = dictionaries[i18n.lang][key] || dictionaries.zh[key] || key;
  if (vars) for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, () => String(value));
  return text;
}

export function currentLang() {
  return i18n.lang;
}

export function setLang(lang: 'zh' | 'en') {
  localStorage.setItem('modPlatformLang', lang);
  i18n.lang = lang;
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.title = t('docTitle');
}

export function localeTag() {
  return currentLang() === 'en' ? 'en' : 'zh-CN';
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = currentLang() === 'en' ? 'en' : 'zh-CN';
  document.title = t('docTitle');
  i18n.lang = currentLang();
}
