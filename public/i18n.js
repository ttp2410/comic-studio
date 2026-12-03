import english from './messages-en.js';

const storageKey = 'comic-language';
const locales = { vi: 'vi-VN', en: 'en-US' };
const dateFormats = Object.fromEntries(Object.entries(locales).map(([key, locale]) => [
  key, new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
]));
const relativeFormats = Object.fromEntries(Object.entries(locales).map(([key, locale]) => [
  key, new Intl.RelativeTimeFormat(locale)
]));
let language = 'en';
try {
  const saved = localStorage.getItem(storageKey);
  if (Object.hasOwn(locales, saved)) language = saved;
} catch {}

export const currentLanguage = () => language;
export const formatDate = value => dateFormats[language].format(value);
export const relativeTime = (value, unit) => relativeFormats[language].format(value, unit);

export function setLanguage(next) {
  if (!Object.hasOwn(locales, next) || language === next) return false;
  language = next;
  try { localStorage.setItem(storageKey, language); } catch {}
  return true;
}

export function t(message, ...values) {
  const text = language === 'en' && Object.hasOwn(english, message) ? english[message] : message;
  return values.length ? text.replace(/\{(\d+)\}/g, (match, index) => values[index] ?? match) : text;
}

// Capture the original HTML copy before any project content is rendered.
export function bindStaticCopy(root) {
  const bindings = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const original = node.data.trim();
    if (Object.hasOwn(english, original)) {
      const before = node.data.slice(0, node.data.indexOf(original));
      const after = node.data.slice(before.length + original.length);
      bindings.push(() => { node.data = before + t(original) + after; });
    }
  }
  for (const element of root.querySelectorAll('[title], [aria-label], [placeholder], meta[name="description"]')) {
    for (const attribute of ['title', 'aria-label', 'placeholder', 'content']) {
      const original = element.getAttribute(attribute);
      if (original && Object.hasOwn(english, original)) {
        bindings.push(() => element.setAttribute(attribute, t(original)));
      }
    }
  }
  return () => {
    for (const update of bindings) update();
  };
}
