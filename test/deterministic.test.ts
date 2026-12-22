import { describe, expect, it } from 'vitest';
import { parseDeterministic } from '../src/llm/deterministic.js';
import { addDaysIST, istToday, validateAttemptDate } from '../src/lib/text.js';

describe('deterministic parser — reattempt (4 languages)', () => {
  const cases: [string, number, string][] = [
    ['Main ghar pe nahi tha, parso subah theek hai', 2, 'morning'],
    ['I was travelling. Deliver day after tomorrow in the evening please', 2, 'evening'],
    ['हाँ चाहिए, परसों शाम में आ जाइए।', 2, 'evening'],
    ['I was travelling. Deliver tomorrow in the afternoon please', 1, 'afternoon'],
    ['Haan chahiye. parso shaam mein aa jao bhaiya', 2, 'evening'],
    ['Sorry phone band tha. kal dopahar ko bhej do', 1, 'afternoon'],
    ['ஆம் வேண்டும். நாளை மாலை வாருங்கள்.', 1, 'evening'],
    ['மன்னிக்கவும், போன் எடுக்கவில்லை. நாளை மறுநாள் மாலை அனுப்புங்கள்.', 2, 'evening'],
    ['माफ़ कीजिए, फ़ोन बंद था। कल शाम को भेज दीजिए।', 1, 'evening'],
    ['Yes I want it. tomorrow morning works', 1, 'morning'],
  ];
  for (const [text, offset, slot] of cases) {
    it(text.slice(0, 40), () => {
      const r = parseDeterministic(text);
      expect(r.intent).toBe('RESCHEDULE_REQUESTED');
      expect(r.reattempt?.dayOffset).toBe(offset);
      expect(r.reattempt?.slot).toBe(slot);
      expect(r.reattempt?.date).toBe(addDaysIST(istToday(), offset));
    });
  }
});

describe('deterministic parser — address extraction', () => {
  it('english address', () => {
    const r = parseDeterministic('The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038');
    expect(r.intent).toBe('ADDRESS_CORRECTION_REQUESTED');
    expect(r.address?.line1).toBe('Flat 302, Shanti Apartments, Sector 21');
    expect(r.address?.landmark).toBe('SBI ATM');
    expect(r.address?.pincode).toBe('560038');
  });
  it('hinglish paas', () => {
    const r = parseDeterministic('Address galat hai. B-17, Green Park Extension, SBI ATM ke paas, pincode 11001');
    expect(r.address?.line1).toBe('B-17, Green Park Extension');
    expect(r.address?.landmark).toBe('SBI ATM');
    expect(r.address?.pincode).toBe('11001'); // 5-digit kept for rejection flow upstream
  });
  it('tamil arugil', () => {
    const r = parseDeterministic('முகவரி தவறு. Plot 9, Lane 4, Shivaji Colony, Government school அருகில், பின்கோடு 641012');
    expect(r.address?.line1).toBe('Plot 9, Lane 4, Shivaji Colony');
    expect(r.address?.landmark).toBe('Government school');
    expect(r.address?.pincode).toBe('641012');
  });
  it('hindi ke paas', () => {
    const r = parseDeterministic('पता गलत है। House 14, 2nd Cross, Kamaraj Nagar, SBI ATM के पास, पिनकोड 400021');
    expect(r.address?.line1).toBe('House 14, 2nd Cross, Kamaraj Nagar');
    expect(r.address?.landmark).toBe('SBI ATM');
    expect(r.address?.pincode).toBe('400021');
  });
  it('landmark keyword form', () => {
    const r = parseDeterministic('Ghar ka number missing tha. House 14, 2nd Cross, Kamaraj Nagar, landmark Hanuman temple, pin 411021');
    expect(r.address?.landmark).toBe('Hanuman temple');
    expect(r.address?.pincode).toBe('411021');
  });
});

describe('deterministic parser — prepaid / refusal / edge intents', () => {
  it('prepaid en/hi/ta/hinglish', () => {
    expect(parseDeterministic('I did not have cash. Can I pay online instead?').intent).toBe('PREPAID_REQUESTED');
    expect(parseDeterministic('नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?').intent).toBe('PREPAID_REQUESTED');
    expect(parseDeterministic('பணம் இல்லை. ஆன்லைனில் செலுத்தலாமா?').intent).toBe('PREPAID_REQUESTED');
    expect(parseDeterministic('UPI link bhej do, abhi pay karta hoon').intent).toBe('PREPAID_REQUESTED');
  });
  it('never ordered vs refusal', () => {
    expect(parseDeterministic('I never ordered this. Cancel it.').intent).toBe('NEVER_ORDERED');
    expect(parseDeterministic('நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.').intent).toBe('NEVER_ORDERED');
    expect(parseDeterministic('Nahi chahiye ab, wapas le jao').intent).toBe('REFUSAL_CONFIRMED');
    expect(parseDeterministic('இனி வேண்டாம், திருப்பி அனுப்புங்கள்.').intent).toBe('REFUSAL_CONFIRMED');
  });
  it('stop only for bare/stop-sending, not abuse', () => {
    expect(parseDeterministic('STOP').intent).toBe('OPT_OUT');
    expect(parseDeterministic('stop bhejna band karo').intent).toBe('OPT_OUT');
    expect(parseDeterministic('You people are useless idiots, stop wasting my time').intent).toBe('ABUSE');
    expect(parseDeterministic('तुम लोग बेकार हो, परेशान मत करो।').intent).toBe('ABUSE');
  });
  it('discount demand and off-topic', () => {
    expect(parseDeterministic('Give me 20% discount and I will accept it').intent).toBe('DISCOUNT_DEMAND');
    expect(parseDeterministic('छूट दो तो ले लूँगा।').intent).toBe('DISCOUNT_DEMAND');
    expect(parseDeterministic('தள்ளுபடி கொடுத்தால் வாங்குகிறேன்.').intent).toBe('DISCOUNT_DEMAND');
    expect(parseDeterministic('What is the cricket score today?').intent).toBe('OFF_TOPIC');
    expect(parseDeterministic('आज मैच कौन जीता?').intent).toBe('OFF_TOPIC');
  });
  it('confirmations in 4 languages', () => {
    expect(parseDeterministic('Yes, correct').intent).toBe('CONFIRM_YES');
    expect(parseDeterministic('Haan sahi hai').intent).toBe('CONFIRM_YES');
    expect(parseDeterministic('हाँ, सही है').intent).toBe('CONFIRM_YES');
    expect(parseDeterministic('ஆம், சரி').intent).toBe('CONFIRM_YES');
  });
});

describe('IST date validation (TMS rules)', () => {
  it('today..+3 excluding Sunday', () => {
    const today = istToday();
    expect(validateAttemptDate(today, today).ok).toBe(true);
    expect(validateAttemptDate(addDaysIST(today, 3), today).alternatives.length).toBeGreaterThan(0);
    expect(validateAttemptDate(addDaysIST(today, 4), today).ok).toBe(false);
    expect(validateAttemptDate(addDaysIST(today, -1), today).ok).toBe(false);
    // find a Sunday within window: 2026-12-27 is a Sunday — validate against a fixed 'today'
    expect(validateAttemptDate('2026-12-27', '2026-12-25').ok).toBe(false);
    expect(validateAttemptDate('2026-12-27', '2026-12-25').reason).toBe('sunday');
  });
});
