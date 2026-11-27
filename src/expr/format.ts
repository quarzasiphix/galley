/**
 * Locale formatting implemented in-house, NOT via Intl. Intl output depends on
 * the ICU version bundled with the runtime, which would make renders differ
 * between machines. These tables are part of the pinned rendering environment.
 */

interface LocaleData {
  group: string;
  decimal: string;
  months: string[];
  /** Month names used inside a full date ("12 listopada"); Polish needs the genitive. */
  monthsInDate: string[];
  weekdays: string[];
  currency: (amount: string, code: string) => string;
  plural: (n: number) => 'one' | 'few' | 'many' | 'other';
}

const NBSP = ' ';
const SYMBOLS: Record<string, string> = { PLN: 'zł', EUR: '€', USD: '$', GBP: '£' };

const LOCALES: Record<string, LocaleData> = {
  en: {
    group: ',', decimal: '.',
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    monthsInDate: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    currency: (a, c) => (SYMBOLS[c] && c !== 'PLN' ? `${SYMBOLS[c]}${a}` : `${c}${NBSP}${a}`),
    plural: (n) => (n === 1 ? 'one' : 'other'),
  },
  pl: {
    group: NBSP, decimal: ',',
    months: ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'],
    monthsInDate: ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'],
    weekdays: ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'],
    currency: (a, c) => `${a}${NBSP}${SYMBOLS[c] ?? c}`,
    // CLDR: one = 1; few = 2-4 (not 12-14); many = everything else (integers).
    plural: (n) => {
      if (n === 1) return 'one';
      const m10 = n % 10, m100 = n % 100;
      if (m10 >= 2 && m10 <= 4 && !(m100 >= 12 && m100 <= 14)) return 'few';
      return 'many';
    },
  },
  de: {
    group: '.', decimal: ',',
    months: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
    monthsInDate: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
    weekdays: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
    currency: (a, c) => `${a}${NBSP}${SYMBOLS[c] ?? c}`,
    plural: (n) => (n === 1 ? 'one' : 'other'),
  },
};

export const SUPPORTED_FORMAT_LOCALES = Object.keys(LOCALES);

export function localeData(locale: string): LocaleData {
  return LOCALES[locale] ?? LOCALES[locale.split('-')[0]] ?? LOCALES.en;
}

/** Round half away from zero, decimal-string based to avoid binary float drift. */
export function roundTo(n: number, decimals: number): string {
  const neg = n < 0;
  const s = Math.abs(n).toFixed(Math.min(decimals + 6, 20));
  const [i, f = ''] = s.split('.');
  let digits = (i + f.slice(0, decimals)).split('').map(Number);
  if (Number(f[decimals] ?? '0') >= 5) {
    let k = digits.length - 1;
    while (k >= 0) { if (digits[k] === 9) { digits[k] = 0; k--; } else { digits[k]++; break; } }
    if (k < 0) digits = [1, ...digits];
  }
  const all = digits.join('');
  const ip = all.slice(0, all.length - decimals) || '0';
  const fp = decimals > 0 ? all.slice(all.length - decimals) : '';
  const zero = /^0*$/.test(ip + fp);
  return `${neg && !zero ? '-' : ''}${ip}${decimals > 0 ? '.' + fp : ''}`;
}

export function formatNumber(n: number, decimals: number, locale: string): string {
  const L = localeData(locale);
  const [ip, fp] = roundTo(n, decimals).split('.');
  const neg = ip.startsWith('-');
  const digits = neg ? ip.slice(1) : ip;
  // Polish style guides skip grouping for four-digit numbers.
  const skipGroup = locale.startsWith('pl') && digits.length <= 4;
  const grouped = skipGroup ? digits : digits.replace(/\B(?=(\d{3})+(?!\d))/g, L.group);
  return `${neg ? '-' : ''}${grouped}${fp !== undefined ? L.decimal + fp : ''}`;
}

export function formatMoney(n: number, currency: string, locale: string, decimals = 2): string {
  const L = localeData(locale);
  const neg = n < 0;
  const body = formatNumber(Math.abs(n), decimals, locale);
  return `${neg ? '-' : ''}${L.currency(body, currency)}`;
}

/**
 * Format an ISO 8601 date or date-time ("2026-11-27", "2026-11-27T14:30").
 * Tokens: yyyy, MM, M, dd, d, MMMM (name as used in a date), LLLL (standalone
 * name), EEEE (weekday), HH, mm. Text in single quotes is literal. Time zones
 * are deliberately not interpreted: wall-clock values are rendered as written.
 */
export function formatDate(iso: string, pattern: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d, hh = '00', mi = '00'] = m;
  const L = localeData(locale);
  const monthIdx = Number(mo) - 1;
  const weekday = new Date(Date.UTC(Number(y), monthIdx, Number(d))).getUTCDay();
  const tokens: Record<string, string> = {
    yyyy: y, MMMM: L.monthsInDate[monthIdx], LLLL: L.months[monthIdx], EEEE: L.weekdays[weekday],
    MM: mo, M: String(Number(mo)), dd: d, d: String(Number(d)), HH: hh, mm: mi,
  };
  return pattern.replace(/'([^']*)'|yyyy|MMMM|LLLL|EEEE|MM|M|dd|d|HH|mm/g, (tok, lit) => (lit !== undefined ? lit : tokens[tok]));
}

export function pluralCategory(n: number, locale: string): string {
  return localeData(locale).plural(Math.abs(Math.trunc(n)));
}
