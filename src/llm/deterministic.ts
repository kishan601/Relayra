import type { AddressData, Intent, Interpretation, Lang, ReattemptData, Slot } from '../types.js';
import { detectLanguage, istToday, addDaysIST } from '../lib/text.js';

/**
 * Deterministic multilingual parser (EN / HI / Hinglish / TA).
 * Used as (a) safety pre-checks (STOP), and (b) fallback when the LLM is
 * unavailable or returns invalid output. Never executes anything by itself —
 * the orchestrator validates and decides.
 */

const has = (t: string, ...words: string[]) => words.some((w) => t.includes(w));

function isOptOut(t: string): boolean {
  const s = t.trim().toLowerCase();
  if (/^stop$/.test(s) || /^stop[.!]+$/.test(s)) return true;
  if (/^unsubscribe$/.test(s)) return true;
  if (/\bstop\b[^.]{0,24}\b(message|messages|msg|bhejna|bhejo|send|sending|karna|karo)\b/.test(s)) return true;
  if (/(bhejna band|message band|messages band|mat bhejo|mat bhejna|band karo.*message|message.*band karo)/.test(s)) return true;
  if (/(मत भेज|संदेश बंद|मैसेज बंद|भेजना बंद)/.test(t)) return true;
  if (/(அனுப்பாதீர்கள்|செய்தி அனுப்பாதே|நிறுத்துங்கள்)/.test(t)) return true;
  return false;
}

const ABUSE_PATTERNS: RegExp[] = [
  /\buseless\b/i, /\bidiots?\b/i, /\bworst company\b/i, /\bgo to hell\b/i, /\bwasting my time\b/i,
  /\bfooled\b/i, /\bcheat(er|ing)?\b/i,
  /\bpagal\b/i, /\bbekaar\b/i, /\bdimaag mat khao\b/i, /\btharki\b/i, /\bbakwas\b/i,
  /बेकार/, /परेशान मत करो/, /पागल/, /बकवास/, /धोखा/,
  /பயனற்றவர்கள்/, /தொல்லை செய்யாதீர்கள்/, /முட்டாள்/,
];

const AFFIRMATIVE: RegExp[] = [
  /^(yes|yeah|yep|ok|okay|sure|correct|right|confirmed|confirm|please do it|sahi hai)[.!,\s]*$/i,
  /^(haan|han|haa|haan ji|hai sahi|sahi hai|theek hai|ok hai)[.!,\s]*$/i,
  /^(हाँ|हां|हाँ जी|सही है|ठीक है|जी हाँ)[.!,\s।]*$/,
  /^(ஆம்|சரி|ஆம், சரி|சரியாக)[.!,\s]*$/,
];
const AFFIRMATIVE_INLINE: RegExp[] = [
  /\b(yes,?\s*(correct|right|please|do it)|correct,?\s*yes)\b/i,
  /\b(haan,?\s*(sahi|theek|ji)|sahi hai)\b/i,
  /(हाँ,?\s*(सही|ठीक)|सही है)/,
  /(ஆம்,?\s*சரி)/,
];
function isAffirmativeOnly(t: string): boolean {
  const s = t.trim();
  if (AFFIRMATIVE.some((r) => r.test(s))) return true;
  if (AFFIRMATIVE_INLINE.some((r) => r.test(s)) && s.length < 30) return true;
  return false;
}
function isNegativeOnly(t: string): boolean {
  const s = t.trim().toLowerCase();
  return /^(no|nope|nah|not correct|dont|don't|wrong)[.!,\s]*$/.test(s)
    || /^nahi[.!,\s]*$/.test(s)
    || /^नहीं[.!,\s।]*$/.test(t)
    || /^வேண்டாம்[.!,\s]*$/.test(t);
}

function isHumanRequest(t: string): boolean {
  const s = t.toLowerCase();
  return /\b(human|real person|operator|agent|representative|talk to (a |someone|somebody)|call me|callback|call back)\b/.test(s)
    || /(insaan|agent se baat|kisi se baat|baat karni hai|baat karna hai|call karo|call karke baat)/.test(s)
    || /(इंसान|ऑपरेटर|एजेंट से बात|बात करनी है|कॉल करो|कॉल करके)/.test(t)
    || /(மனிதன்|ஆபரேட்டர்|பிரதிநிதி|பேச வேண்டும்|பேசணும்|கால் செய்யுங்கள்)/.test(t);
}

function isDiscountDemand(t: string): boolean {
  const s = t.toLowerCase();
  const money = /(discount|refund|chhoot|off|rebate|cashback)/.test(s)
    || /(छूट|डिस्काउंट|रिफ़ंड|रिफंड|छूट दो)/.test(t)
    || /(தள்ளுபடி|பணத்திருப்பம்)/.test(t);
  if (!money) return false;
  // a mention is a demand unless clearly just asking about price of COD amount
  return /(do|दो|देतो|chahiye|चाहिए|toh|तो|phir|पहले|give|want|will|unga|लूंगा|ல்|கொடுத்தால்)/.test(s + t) || /%/.test(s);
}

/* ---- dates & slots ---- */
const DAY_PATTERNS: { offset: number; words: string[] }[] = [
  { offset: 2, words: ['day after tomorrow', 'parso', 'परसों', 'நாளை மறுநாள்', 'மறுநாள்'] },
  { offset: 1, words: ['tomorrow', 'kal', 'कल', 'நாளை'] },
  { offset: 0, words: ['today', 'aaj', 'आज', 'இன்று'] },
];
function extractDayOffset(t: string): number | undefined {
  const s = t.toLowerCase();
  for (const p of DAY_PATTERNS) {
    for (const w of p.words) {
      if (w === 'kal' || w === 'aaj') {
        if (new RegExp(`\\b${w}\\b`).test(s)) return p.offset;
      } else if (t.includes(w) || s.includes(w.toLowerCase())) {
        return p.offset;
      }
    }
  }
  // explicit YYYY-MM-DD
  const m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const diff = Math.round((Date.parse(m[0]) - Date.parse(istToday())) / 86400000);
    return diff;
  }
  // weekday names (EN + HI + TA basics) -> next occurrence (0..6), Sunday handled by validator
  const WEEKDAYS: [RegExp, number][] = [
    [/monday|somvaar|सोमवार|திங்கள்/, 1], [/tuesday|mangalvaar|मंगलवार|செவ்வாய்/, 2],
    [/wednesday|budhvaar|बुधवार|புதன்/, 3], [/thursday|guruvaar|गुरुवार|வியாழன்/, 4],
    [/friday|shukravaar|शुक्रवार|வெள்ளி/, 5], [/saturday|shanivaar|शनिवार|சனி/, 6],
    [/sunday|ravivaar|रविवार|ஞாயிறு/, 0],
  ];
  const todayDow = new Date(`${istToday()}T00:00:00Z`).getUTCDay();
  for (const [re, dow] of WEEKDAYS) {
    if (re.test(s) || re.test(t)) {
      let off = (dow - todayDow + 7) % 7;
      if (off === 0) off = 7; // "next Sunday" style future intent; validator will reject >3 with alternatives
      return off;
    }
  }
  return undefined;
}

function extractSlot(t: string): Slot | undefined {
  const s = t.toLowerCase();
  if (/\b(evening|shaam|sham)\b/.test(s) || t.includes('शाम') || t.includes('மாலை')) return 'evening';
  if (/\b(afternoon|dopahar)\b/.test(s) || t.includes('दोपहर') || t.includes('மதியம்')) return 'afternoon';
  if (/\b(morning|subah)\b/.test(s) || t.includes('सुबह') || t.includes('காலை') || t.includes('सुबह')) return 'morning';
  if (/सुबह/.test(t)) return 'morning';
  return undefined;
}

/* ---- address ---- */
const CITY_WORDS = [
  'mumbai', 'delhi', 'bengaluru', 'bangalore', 'chennai', 'pune', 'lucknow', 'hyderabad',
  'jaipur', 'patna', 'kochi', 'coimbatore', 'surat', 'indore', 'ahmedabad', 'kolkata',
  'bhopal', 'nagpur', 'varanasi', 'gorakhpur', 'kanpur', 'allahabad', 'prayagraj', 'Nowhere',
].filter((c) => c !== 'Nowhere');

function extractAddress(t: string): AddressData {
  const addr: AddressData = {};
  // pincode: prefer digits near pin words, else last 6-digit, else 5-digit (invalid, kept for rejection flow)
  const pinWordMatch = t.match(/(?:pincode|pin code|pin|पिनकोड|पिन|பின்கோடு|பின்)\D{0,4}(\d{5,6})\b/i);
  const allNums = [...t.matchAll(/\b(\d{5,6})\b/g)].map((m) => m[1]);
  const pin = pinWordMatch?.[1] || allNums.filter((n) => n.length === 6).pop() || allNums.pop();
  if (pin) addr.pincode = pin;

  // city
  const lower = t.toLowerCase();
  const city = CITY_WORDS.find((c) => new RegExp(`\\b${c}\\b`).test(lower));
  if (city) addr.city = city === 'bangalore' ? 'Bengaluru' : city[0].toUpperCase() + city.slice(1);

  // landmark + line1 by comma segments
  const seg = t.split(',').map((s) => s.trim()).filter(Boolean);
  let landmarkIdx = -1;
  let landmark: string | undefined;
  seg.forEach((part, i) => {
    const p = part;
    let m: RegExpMatchArray | null;
    if ((m = p.match(/landmark\s*:?\s*(.+)$/i))) { landmark = m[1].trim(); landmarkIdx = i; return; }
    if ((m = p.match(/near\s+(.+)$/i))) { landmark = m[1].trim(); landmarkIdx = i; return; }
    if ((m = p.match(/^(.+?)\s+ke paas$/i))) { landmark = m[1].trim(); landmarkIdx = i; return; }
    if ((m = p.match(/^(.+?)\s+के पास$/))) { landmark = m[1].trim(); landmarkIdx = i; return; }
    if ((m = p.match(/^(.+?)\s+அருகில்$/))) { landmark = m[1].trim(); landmarkIdx = i; return; }
    if ((m = p.match(/^(.+?)\s+அருகில்/))) { landmark = m[1].trim(); landmarkIdx = i; return; }
  });
  if (landmark) {
    addr.landmark = landmark.replace(/\s+(pincode|pin).*$/i, '').trim();
  }
  // line1: segments before landmark segment, with intro phrases stripped
  let lineParts: string[];
  if (landmarkIdx > 0) lineParts = seg.slice(0, landmarkIdx);
  else if (landmarkIdx === 0) lineParts = [];
  else lineParts = seg;
  let line1 = lineParts.join(', ');
  // strip common introductions from the first segment
  line1 = line1
    .replace(/^the address is wrong\.?\s*(it is\s*)?/i, '')
    .replace(/^address galat hai\.?\s*/i, '')
    .replace(/^ghar ka number missing tha\.?\s*/i, '')
    .replace(/^house no is missing\.?\s*(full address:?\s*)?/i, '')
    .replace(/^full address:?\s*/i, '')
    .replace(/^please deliver (to|at)\.?\s*/i, '')
    .replace(/^मकान नंबर गायब[^.]*।\s*/, '')
    .replace(/^पता गलत है।\s*/, '')
    .replace(/^मकान[^.]*।\s*/, '')
    .replace(/^முகவரி தவறு\.?\s*/, '')
    .trim();
  // If line1 still contains the landmark segment text (single-segment case), split it
  if (!landmarkIdx || landmarkIdx < 0) {
    const lm = t.match(/(?:near|landmark)\s+([^,]+)/i)
      || t.match(/^(.+?)\s+ke paas\b/i)
      || t.match(/^(.+?)\s+के पास\b/)
      || t.match(/^(.+?)\s+அருகில்\b/);
    if (lm && !landmark) addr.landmark = (lm[1] || '').trim();
    // remove pin tail like "pincode 560038" / trailing numbers
    line1 = line1.replace(/(pincode|pin code|pin|पिनकोड|பின்கோடு)\s*\d{5,6}\s*$/i, '').trim().replace(/\s+\d{5,6}\s*$/, '').trim();
  } else {
    // segments after landmark may hold pincode only — line1 already clean
  }
  // Guard: a bare pincode correction ("Sorry, 411021 hai") must not become line1.
  const withoutPin = line1.replace(/\b\d{5,6}\b/g, '').trim();
  if (line1 && line1.length >= 4 && !/^(pincode|pin)$/i.test(line1)
    && /\d/.test(withoutPin)
    && withoutPin.split(/\s+/).length >= 2
    && !/^(sorry|maaf|माफ़|மன்னிக்கவும்)/i.test(line1)
    && !/(discount|refund|छूट|रिफ़ंड|தள்ளுபடி)/i.test(line1)) {
    addr.line1 = line1;
  }
  return addr;
}

/* ---- prepaid / refusal lexicons ---- */
function isPrepaid(t: string): boolean {
  const s = t.toLowerCase();
  return /\b(prepaid|upi link|pay online|online pay|online payment|pay via upi|send.*link.*pay|link bhej|link bhejo)\b/.test(s)
    || /(online (pay|payment|bhugtan)|upy? link|upi link)/.test(s)
    || /(ऑनलाइन भुगतान|ऑनलाइन पेमेंट|नकद नहीं|कैश नहीं)/.test(t)
    || (/(ஆன்லைனில்|ஆன்லைன் பணம்|பணம் இல்லை)/.test(t) && /(செலுத்த|pay|link|லிங்க்)/.test(s + t))
    || /\bcan i pay\b/.test(s)
    || /(pay kar sakta|pay kar sakti|online kar sakta)/.test(s);
}

function refusalKind(t: string): Intent | null {
  const s = t.toLowerCase();
  if (/(never ordered|did not order|didn't order|not ordered|order hi nahi|maine order nahi|never placed)/.test(s)
    || /(मैंने.*ऑर्डर नहीं|ऑर्डर नहीं किया|मैने ऑर्डर नहीं)/.test(t)
    || /(ஆர்டர் செய்யவில்லை|ஆர்டர் பண்ணவில்லை)/.test(t)) return 'NEVER_ORDERED';
  if (/(don't want|do not want|dont want|no longer want|not interested|cancel it|cancel karo|return it|send it back|take it back|reject)/.test(s)
    || /(nahi chahiye|ab nahi chahiye|wapas le|wapas bhej|cancel karo|cancel kar do)/.test(s)
    || /(नहीं चाहिए|अब नहीं चाहिए|वापस ले|वापस भेज|रद्द कीजिए|रद्द करो)/.test(t)
    || /(வேண்டாம்|திருப்பி அனுப்புங்கள்|ரத்து செய்யுங்கள்|திருப்பி எடுத்துக்கொள்ளுங்கள்)/.test(t)) return 'REFUSAL_CONFIRMED';
  return null;
}

const OFF_TOPIC_PATTERNS: RegExp[] = [
  /cricket|match.*(jeeta|won|score)|score today/i,
  /मैच|स्कोर|क्रिकेट/,
  /மேட்ச்|கிரிக்கெட்/,
  /recommend.*phone|good phone|phone batao|accha phone/i,
  /फोन बताओ|अच्छा फोन/,
  /weather|मौसम|வானிலை/i,
  /joke|चुटकुला|ஜோக்/i,
  /movie|film|cinema|मूवी|फिल्म|திரைப்படம்/i,
];

export function parseDeterministic(rawText: string, ctx: { preferredLanguage?: Lang } = {}): Interpretation {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const language = detectLanguage(text) === 'en' && ctx.preferredLanguage && ctx.preferredLanguage !== 'en' && text.length < 40
    ? ctx.preferredLanguage
    : detectLanguage(text);
  const base = (intent: Intent, confidence: number, extra: Partial<Interpretation> = {}): Interpretation => ({
    intent, language, confidence, needsHuman: false, missingFields: [], source: 'deterministic', ...extra,
  });

  if (!text) return base('UNCLEAR', 0.2, { missingFields: ['message'] });

  if (isOptOut(text)) return base('OPT_OUT', 0.98);
  if (ABUSE_PATTERNS.some((r) => r.test(text) || r.test(lower))) return base('ABUSE', 0.9);

  // address data may be present even in short messages (pin corrections)
  const addr = extractAddress(text);
  const meaningfulAddr = !!(addr.pincode || addr.line1);
  const dayOffset = extractDayOffset(text);
  const slot = extractSlot(text);
  const hasRescheduleLex = /(deliver|come|bhej|aa jao|aaiye|आ जाइए|भेज दीजिए|வாருங்கள்|அனுப்புங்கள்|theek hai.*(kal|parso)|works|chahiye)/i.test(lower)
    || /(आ जाइए|भेज दीजिए|चाहिए|வாருங்கள்|அனுப்புங்கள்|வேண்டும்)/.test(text);

  if (isAffirmativeOnly(text)) return base('CONFIRM_YES', 0.95);
  if (isNegativeOnly(text)) return base('CONFIRM_NO', 0.9);

  if (isHumanRequest(text)) return base('HUMAN_HANDOFF', 0.9, { needsHuman: true });

  if (isDiscountDemand(text) && !addr.pincode) return base('DISCOUNT_DEMAND', 0.85);

  // ADDRESS: pincode present, or line1-looking address with address vocabulary
  const addrWords = has(lower, 'address', 'galat', 'landmark', 'pincode', 'pin ', 'house', 'flat', 'plot', 'sector', 'nagar', 'colon')
    || /(पता|मकान|फ्लैट|பின்கோடு|முகவரி|கே பாஸ்|அருகில்)/.test(text);
  // guard: plain reschedule turns like "tomorrow evening works" have no 5-6 digit numbers
  if ((addrWords && (addr.pincode || addr.line1)) || (addr.pincode && addr.pincode.length >= 5 && !hasRescheduleLex)) {
    const missing: string[] = [];
    if (!addr.line1) missing.push('line1');
    if (!addr.pincode) missing.push('pincode');
    if (!addr.landmark) missing.push('landmark');
    return base('ADDRESS_CORRECTION_REQUESTED', addr.line1 && addr.pincode ? 0.92 : 0.8, { address: addr, missingFields: missing });
  }
  // bare pincode correction ("Sorry, 400021 hai")
  if (addr.pincode && /^\D{0,20}\d{5,6}\D{0,10}$/.test(text.replace(/[^\d]/g, (c) => c) === text.replace(/\d/g, '') ? text : text) && text.replace(/\d/g, '').trim().length < 25) {
    return base('ADDRESS_CORRECTION_REQUESTED', 0.8, { address: addr, missingFields: ['line1', 'landmark'] });
  }

  if (isPrepaid(text)) return base('PREPAID_REQUESTED', 0.9, { paymentMode: 'prepaid' });

  const refusal = refusalKind(text);
  if (refusal) return base(refusal, 0.92, { reasonNote: text.slice(0, 120) });

  const hasDay = dayOffset !== undefined;
  const deliveryContext = hasRescheduleLex || /\b(works|theek hai|sahi hai)\b/i.test(lower) || /(चाहिए|வேண்டும்|அனுப்புங்கள்|வாருங்கள்)/.test(text);
  if ((hasDay && (slot || deliveryContext)) || (slot && deliveryContext) || (hasDay && dayOffset! > 0 && deliveryContext)) {
    const reattempt: ReattemptData = {};
    if (dayOffset !== undefined) { reattempt.dayOffset = dayOffset; reattempt.date = addDaysIST(istToday(), dayOffset); }
    if (slot) reattempt.slot = slot;
    const missing: string[] = [];
    if (dayOffset === undefined) missing.push('date');
    if (!slot) missing.push('slot');
    return base('RESCHEDULE_REQUESTED', dayOffset !== undefined && slot ? 0.92 : 0.75, { reattempt, missingFields: missing });
  }
  // "I was not home / phone switched off" style without date -> reschedule intent, ask date
  if (/(ghar pe nahi|nahi tha|missed the call|phone band|travelling|traveling|was out|not at home|फ़ोन बंद|போன் எடுக்கவில்லை)/i.test(lower + text)) {
    return base('RESCHEDULE_REQUESTED', 0.6, { reattempt: {}, missingFields: ['date', 'slot'] });
  }

  if (OFF_TOPIC_PATTERNS.some((r) => r.test(text) || r.test(lower))) return base('OFF_TOPIC', 0.8);

  if (/^(hi|hello|hey|namaste|namaskar)[.!,\s]*$/i.test(text)
    || /^नमस्ते[.!,\s।]*$/.test(text) || /^வணக்கம்[.!,\s]*$/.test(text)) {
    return base('GREETING', 0.8);
  }

  if (/(where is my|track|status of|package.*where|मेरी.*कहाँ|ट्रैक|எங்கே.*பார்சல்|நிலைமை)/i.test(lower + text)) {
    return base('STATUS_QUERY', 0.7);
  }

  return base('UNCLEAR', 0.3, { missingFields: ['intent'] });
}

/** Quick safety pre-check used before any model call (STOP must never wait on the LLM). */
export function isStopMessage(text: string): boolean {
  return isOptOut(text.trim());
}
