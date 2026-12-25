import type { Lang } from '../types.js';

/** Mask phone numbers / emails / long digit runs in text sent to LLM or logs. */
export function maskPii(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\+?\d[\d\s-]{7,}\d/g, (m) => {
      const digits = m.replace(/\D/g, '');
      // keep 6-digit pincodes intact (not PII on their own)
      if (digits.length === 6) return m;
      return '[masked-number]';
    });
}

/**
 * Strict PII masking for text sent to third-party inference providers.
 * Removes emails, phone-like number runs AND customer address / landmark prose
 * (using both lexical patterns and exact spans identified by the local parser).
 * Pincodes (6 digits) and non-identifying intent/date/slot words are preserved.
 */
const SAFE_TOKEN = /\b(?:tomorrow|today|day after|parso|kal|aaj|morning|afternoon|evening|subah|shaam|dopahar|disconnect|cash|online|upi|prepaid|pay|link|order|delivery|refund|discount|cancel|return|stop|unsubscribe|yes|no|okay|ok|please|sorry|non delivery|ndr|insert|wrong|galat|नहीं|चाहिए|कल|परसों|सुबह|दोपहर|शाम|ऑनलाइन|रिफ़ंड|छूट|வேண்டாம்|நாளை|காலை|மதியம்|மாலை|ஆன்லைன்|ரத்து|இல்லை|seva|bhaiya)\b/i;
const ADDRESS_CUE = /\b(?:flat|house|h\.?no|plot|apartment|apartments|building|door|floor|sector|street|road|lane|cross|main|colony|nagar|extension|layout|block|residency|heights|tower|gali|mohalla|chowk|opposite|near|beside|behind|landmark|pincode|pin|addr(?:ess)?)\b|(?:के पास|क पास|पास में|मकान|फ्लैट|पता|नगर|कॉलोनी|गली|चौक|அருகில்|அடுத்து|நகர்|முகவரி|இல்லம்|பின்கோடு)/i;

export function maskPiiForLlm(text: string, extracted?: { line1?: string; landmark?: string }): string {
  let out = maskPii(text);
  const strip = (tag: string, span?: string) => {
    if (!span) return;
    const s = span.trim();
    if (s.length < 3) return;
    const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), tag);
  };
  strip('[address]', extracted?.line1);
  strip('[landmark]', extracted?.landmark);

  // Segment-wise redaction across comma/semicolon/newline clauses. Any clause that
  // carries an address/landmark cue or a house-number-like token is redacted unless
  // it is clearly a non-identifying intent/date/slot/pincode clause.
  return out.split(/(?<=[,;\n])/).map((seg) => {
    const t = seg.trim();
    if (!t) return seg;
    const hasPinOnly = /^\D{0,20}?\b\d{6}\b\D{0,10}$/.test(t);
    if (hasPinOnly) return seg;
    const houseNo = /\b\d+[a-z]?(?:\/\d+)?\b/i.test(t) && /[a-z\u0900-\u097F\u0B80-\u0BFF\u4e00-\u9fff]{3,}/i.test(t);
    const landmarkCue = /\b(?:near|opposite|beside|behind|landmark)\b|(?:के पास|क पास|पास में|அருகில்|அடுத்து)/i.test(t);
    if (SAFE_TOKEN.test(t) && !ADDRESS_CUE.test(t) && !houseNo) return seg;
    const cjkHouseNo = /\d/.test(t) && /[\u3400-\u9fff\u0B80-\u0BFF\u0900-\u097F]/.test(t);
    if (ADDRESS_CUE.test(t) || houseNo || /\d+[a-z]/i.test(t) || landmarkCue || cjkHouseNo) {
      return seg.replace(t, landmarkCue && !ADDRESS_CUE.test(t) ? '[landmark]' : '[address]');
    }
    // Clause with 2+ capitalised proper nouns and no safe keyword is address-like.
    if ((t.match(/\b[A-Z][a-z]{2,}\b/g) || []).length >= 2 && !SAFE_TOKEN.test(t)) {
      return seg.replace(t, '[address]');
    }
    return seg;
  }).join('');
}

export function firstName(name?: string): string {
  if (!name) return '';
  return name.trim().split(/\s+/)[0] || '';
}

/** Detect language/script of a customer message. */
export function detectLanguage(text: string): Lang {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  const t = ` ${text.toLowerCase()} `;
  const hinglishWords = [
    ' hai ', ' hain ', ' nahi ', ' nahin ', ' kya ', ' kyun ', ' kaun ', ' kab ', ' kahan ',
    ' parso ', ' kal ', ' shaam ', ' dopahar ', ' subah ', ' bhej ', ' jao ', ' chahiye ',
    ' galat ', ' pata ', ' ghar ', ' paas ', ' sahi ', ' haan ', ' theek ', ' bolo ',
    ' batao ', ' karna ', ' karunga ', ' lunga ', ' do ', ' dedo ', ' bhejdo ', ' aaj ',
    ' mein ', ' me ', ' tha ', ' thi ', ' hoon ', ' mera ', ' meri ', ' tum ', ' aap ',
    ' bhaiya ', ' dost ', ' yaar ', ' abhi ', ' phir ', ' bina ', ' pehle ', ' band ',
    ' karo ', ' kar ', ' gaya ', ' gayi ', ' raha ', ' rahi ', ' wala ', ' wali ', ' wala ',
  ];
  let score = 0;
  for (const w of hinglishWords) if (t.includes(w)) score++;
  // common hinglish verb fragments
  if (/\b(kar|do|bhej|aa|le|ja)(o|do|ega|egi|unga|ungi)?\b/.test(t) && score > 0) score++;
  if (score >= 2) return 'hinglish';
  if (score === 1 && /\b(hai|nahi|nahin|chahiye|galat|paas|sahi|haan)\b/.test(t)) return 'hinglish';
  return 'en';
}

/**
 * Decide the conversation language from the latest customer message.
 * Script (Devanagari/Tamil/romanised Hindi) is authoritative; an LLM label may
 * only refine Latin-script text between English and Hinglish, never force hi/ta.
 */
export function resolveLanguage(current: Lang, text: string, interpLang: Lang, confidence: number): Lang {
  const detected = detectLanguage(text);
  if (detected !== 'en') return detected;
  if (interpLang === 'hinglish') return 'hinglish';
  if (interpLang === 'en' && confidence >= 0.8) return 'en';
  return current;
}

export function normalizeLang(v?: string | null): Lang {
  if (!v) return 'en';
  const s = v.toLowerCase();
  if (s.startsWith('ta') || s.includes('tamil')) return 'ta';
  if (s.startsWith('hi') || s.includes('hindi')) return 'hi';
  if (s.includes('hinglish')) return 'hinglish';
  return 'en';
}

/* ---------- IST date helpers ---------- */
const IST = 'Asia/Kolkata';

export function istToday(now = new Date()): string {
  // YYYY-MM-DD in IST
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDaysIST(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}

export interface DateValidation { ok: boolean; reason?: string; alternatives: string[] }

/** TMS rule: today..+3 days (IST), excluding Sundays. */
export function validateAttemptDate(dateStr: string, todayIST = istToday()): DateValidation {
  const alternatives: string[] = [];
  for (let i = 0; i <= 3; i++) {
    const cand = addDaysIST(todayIST, i);
    if (weekdayOf(cand) !== 0) alternatives.push(cand);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return { ok: false, reason: 'bad-format', alternatives };
  const diff = Math.round((Date.parse(dateStr) - Date.parse(todayIST)) / 86400000);
  if (diff < 0) return { ok: false, reason: 'past', alternatives };
  if (diff > 3) return { ok: false, reason: 'too-far', alternatives };
  if (weekdayOf(dateStr) === 0) return { ok: false, reason: 'sunday', alternatives };
  return { ok: true, alternatives };
}

export function dayOffsetToDate(offset: number, todayIST = istToday()): string {
  return addDaysIST(todayIST, offset);
}

export function humanDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'long' }).format(dt);
  const pretty = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(dt);
  return `${weekday}, ${pretty}`;
}

export function isSixDigitPin(pin?: string): boolean {
  return !!pin && /^[1-9][0-9]{5}$/.test(pin);
}
