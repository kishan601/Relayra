import type { Lang, ReasonCode, Slot } from '../types.js';

export const SLOT_LABEL: Record<Lang, Record<Slot, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};

const T = {
  en: {
    opening: {
      CUSTOMER_NOT_REACHABLE: (n: string) =>
        `Hello${n ? ` ${n}` : ''}! Your delivery could not be completed because we could not reach you. Would you like us to try again? Please tell me a convenient day and time (morning, afternoon or evening).`,
      ADDRESS_ISSUE: (n: string) =>
        `Hello${n ? ` ${n}` : ''}! We could not deliver your parcel because the address looks incomplete or incorrect. Could you please share the full correct address with house/flat number, a nearby landmark, city and 6-digit pincode?`,
      FUTURE_DELIVERY_REQUESTED: (n: string) =>
        `Hello${n ? ` ${n}` : ''}! We tried to deliver your parcel, but it needs a different delivery time. Which day and time slot (morning, afternoon or evening) would work for you?`,
      CUSTOMER_REFUSED: (n: string) =>
        `Hello${n ? ` ${n}` : ''}! We could not complete your delivery. Please let me know if you still want the parcel, or if you would like us to return it.`,
      COD_NOT_READY: (n: string) =>
        `Hello${n ? ` ${n}` : ''}! We could not collect the cash payment for your delivery. Would you like to pay online instead? I can arrange a payment link.`,
    },
    askDateSlot: 'Please tell me the day and time slot you prefer — morning, afternoon or evening. For example: tomorrow evening.',
    askSlot: 'Got it. Which time slot works for you — morning, afternoon or evening?',
    askDate: 'Which day would you like delivery? You can choose today, tomorrow or the day after tomorrow.',
    askAddress: 'Please share the complete correct address: house/flat number, street/area, a nearby landmark, city and the 6-digit pincode.',
    askLandmark: 'Thanks. Could you also tell me a nearby landmark so our delivery person can find the address easily?',
    askPincodeCorrect: (pin: string) =>
      `The pincode "${pin}" looks incomplete/incorrect — pincodes have 6 digits. Could you please re-check and share the correct 6-digit pincode? I have not updated anything yet.`,
    pinNotServiceable: (pin: string) =>
      `Sorry, we do not deliver to pincode ${pin}. Could you please confirm the correct pincode for your address? I have not made any change yet.`,
    confirmReattempt: (date: string, slot: string) =>
      `Just to confirm: shall I schedule re-delivery on ${date} in the ${slot}? Please reply "Yes" to confirm, or tell me what to change.`,
    confirmAddress: (addr: string) =>
      `Just to confirm, shall I update the delivery address to: ${addr}? Please reply "Yes" to confirm, or share corrections.`,
    confirmPrepaid: 'Just to confirm: shall I switch this order to online payment (prepaid)? We will send you a payment link — please reply "Yes" to confirm.',
    confirmRto: 'Just to understand: shall I cancel this delivery and return the parcel (RTO)? Please reply "Yes" to confirm, or tell me if you would like to keep it.',
    successReattempt: (date: string, slot: string) =>
      `Done ✅ Your re-delivery is scheduled for ${date} (${slot}). Our delivery partner has been updated. Thank you for confirming!`,
    successAddress: 'Done ✅ Your delivery address has been updated. Our delivery partner will use the corrected address for the next attempt.',
    successPrepaid: (link?: string | null) =>
      `Done ✅ This order is now set to online payment.${link ? ` You will receive the payment link here: ${link}` : ' The courier/TMS will send the payment link shortly.'} Please complete the payment before delivery.`,
    successRto: 'Understood. We have marked this parcel for return (RTO) as requested. Sorry for the inconvenience — please reply here if you need anything else.',
    optOut: 'Understood. You will not receive any more messages from us about this delivery. Thank you.',
    abuseClose: 'I am sorry for the inconvenience. I will close this conversation here. If you need help later, our operations team can assist you.',
    noPromise: 'I understand. I cannot promise any refund or discount, but I can arrange another delivery attempt, or return the parcel if you prefer. Which would you like?',
    redirect: 'I can help with your delivery. Could you please tell me if you would like a re-attempt, an address correction, or online payment?',
    humanHandoff: 'Of course. I am handing this conversation to our operations team, who will assist you personally. Please stay on this chat.',
    unclear: 'Could you please tell me a little more — would you like a different delivery day/time, an address correction, or to pay online instead?',
    invalidDate: (alts: string) =>
      `Delivery can be scheduled only for: ${alts} (Sundays are not available). Which of these days and which slot — morning, afternoon or evening — works for you?`,
    alreadyDone: 'That is already confirmed. Anything else I can help with regarding this delivery?',
    pendingCancelled: 'No problem, I have not made any change. Please tell me how you would like to proceed.',
    reminder: 'Hi, just a gentle reminder about your delivery. Please reply here and we will arrange the next attempt at a time that suits you.',
    postResolveAck: 'Thank you! Your delivery request is confirmed.',
    workingOnIt: 'Thank you. We are verifying this with our delivery system and will confirm shortly.',
    changeNoted: 'Noted. Please confirm the updated details above, or tell me anything else to change.',
  },
  hi: {
    opening: {
      CUSTOMER_NOT_REACHABLE: (n: string) =>
        `नमस्ते${n ? ` ${n}` : ''}! हम आपसे संपर्क नहीं कर पाए, इसलिए आपकी डिलीवरी पूरी नहीं हो सकी। क्या हम दोबारा कोशिश करें? कृपया सुविधाजनक दिन और समय (सुबह, दोपहर या शाम) बताइए।`,
      ADDRESS_ISSUE: (n: string) =>
        `नमस्ते${n ? ` ${n}` : ''}! पता अधूरा या गलत होने के कारण हम पार्सल नहीं पहुँचा सके। कृपया मकान/फ्लैट नंबर, पास की पहचान (landmark), शहर और 6 अंकों का पिनकोड सहित पूरा सही पता भेजिए।`,
      FUTURE_DELIVERY_REQUESTED: (n: string) =>
        `नमस्ते${n ? ` ${n}` : ''}! हमने पार्सल पहुँचाने की कोशिश की, लेकिन दूसरा समय चाहिए। आपके लिए कौन सा दिन और समय (सुबह, दोपहर या शाम) ठीक रहेगा?`,
      CUSTOMER_REFUSED: (n: string) =>
        `नमस्ते${n ? ` ${n}` : ''}! हम आपकी डिलीवरी पूरी नहीं कर सके। कृपया बताइए कि आप पार्सल रखना चाहते हैं या हम इसे वापस भेज दें?`,
      COD_NOT_READY: (n: string) =>
        `नमस्ते${n ? ` ${n}` : ''}! हम डिलीवरी पर नकद भुगतान नहीं ले सके। क्या आप ऑनलाइन भुगतान करना चाहेंगे? मैं भुगतान लिंक भेजने की व्यवस्था कर सकता हूँ।`,
    },
    askDateSlot: 'कृपया दिन और समय बताइए — सुबह, दोपहर या शाम। उदाहरण: कल शाम।',
    askSlot: 'समझ गया। आपके लिए कौन सा समय ठीक है — सुबह, दोपहर या शाम?',
    askDate: 'आप किस दिन डिलीवरी चाहते हैं? आप आज, कल या परसों चुन सकते हैं।',
    askAddress: 'कृपया पूरा सही पता भेजिए: मकान/फ्लैट नंबर, सड़क/क्षेत्र, पास का landmark, शहर और 6 अंकों का पिनकोड।',
    askLandmark: 'धन्यवाद। आसपास का कोई landmark भी बता दीजिए ताकि डिलीवरी आसान हो जाए।',
    askPincodeCorrect: (pin: string) =>
      `पिनकोड "${pin}" अधूरा/गलत लगता है — पिनकोड में 6 अंक होते हैं। कृपया सही 6 अंकों का पिनकोड फिर से बताइए। मैंने अभी कुछ अपडेट नहीं किया है।`,
    pinNotServiceable: (pin: string) =>
      `क्षमा करें, हम पिनकोड ${pin} पर डिलीवरी नहीं करते। कृपया अपने पते का सही पिनकोड बताइए। मैंने अभी कोई बदलाव नहीं किया है।`,
    confirmReattempt: (date: string, slot: string) =>
      `पुष्टि के लिए: क्या मैं ${date} को ${slot} में दोबारा डिलीवरी तय कर दूँ? पुष्टि के लिए "हाँ" लिखिए, या बदलाव बताइए।`,
    confirmAddress: (addr: string) =>
      `पुष्टि के लिए: क्या मैं डिलीवरी पता इस प्रकार अपडेट कर दूँ: ${addr}? पुष्टि के लिए "हाँ" लिखिए, या सुधार बताइए।`,
    confirmPrepaid: 'पुष्टि के लिए: क्या मैं इस ऑर्डर को ऑनलाइन भुगतान (prepaid) में बदल दूँ? हम आपको भुगतान लिंक भेजेंगे — पुष्टि के लिए "हाँ" लिखिए।',
    confirmRto: 'समझने के लिए: क्या मैं यह डिलीवरी रद्द करके पार्सल वापस (RTO) भेज दूँ? पुष्टि के लिए "हाँ" लिखिए, या बताइए कि आप पार्सल रखना चाहते हैं।',
    successReattempt: (date: string, slot: string) =>
      `हो गया ✅ आपकी दोबारा डिलीवरी ${date} (${slot}) के लिए तय हो गई है। हमारे डिलीवरी साथी को अपडेट कर दिया गया है। धन्यवाद!`,
    successAddress: 'हो गया ✅ आपका डिलीवरी पता अपडेट कर दिया गया है। अगली कोशिश में हमारे साथी सही पते का उपयोग करेंगे।',
    successPrepaid: (link?: string | null) =>
      `हो गया ✅ यह ऑर्डर अब ऑनलाइन भुगतान के लिए सेट है।${link ? ` भुगतान लिंक: ${link}` : ' डिलीवरी प्रणाली द्वारा भुगतान लिंक जल्द भेजा जाएगा।'} कृपया डिलीवरी से पहले भुगतान पूरा कर लें।`,
    successRto: 'समझ गया। आपके अनुरोध पर हमने पार्सल वापस भेजने (RTO) के लिए चिह्नित कर दिया है। असुविधा के लिए क्षमा करें।',
    optOut: 'समझ गया। आपको इस डिलीवरी के बारे में हमारी ओर से अब कोई संदेश नहीं मिलेगा। धन्यवाद।',
    abuseClose: 'असुविधा के लिए क्षमा करें। मैं यह बातचीत यहाँ बंद कर रहा हूँ। बाद में मदद चाहिए तो हमारी ऑपरेशंस टीम सहायता कर सकती है।',
    noPromise: 'मैं समझता हूँ। मैं कोई रिफंड या छूट का वादा नहीं कर सकता, लेकिन मैं दोबारा डिलीवरी की कोशिश कर सकता हूँ, या पार्सल वापस भेज सकता हूँ। आप क्या चाहेंगे?',
    redirect: 'मैं आपकी डिलीवरी में मदद कर सकता हूँ। कृपया बताइए — दोबारा कोशिश, पता सुधार, या ऑनलाइन भुगतान?',
    humanHandoff: 'बिल्कुल। मैं यह बातचीत हमारी ऑपरेशंस टीम को सौंप रहा हूँ, वे व्यक्तिगत रूप से मदद करेंगे। कृपया इसी चैट पर रहिए।',
    unclear: 'कृपया थोड़ा और बताइए — क्या आप दूसरा डिलीवरी दिन/समय, पता सुधार, या ऑनलाइन भुगतान चाहते हैं?',
    invalidDate: (alts: string) =>
      `डिलीवरी केवल इन दिनों के लिए तय हो सकती है: ${alts} (रविवार उपलब्ध नहीं है)। इनमें से कौन सा दिन और कौन सा समय — सुबह, दोपहर या शाम — आपके लिए ठीक है?`,
    alreadyDone: 'यह पहले से ही पुष्टि हो चुका है। इस डिलीवरी के बारे में कुछ और मदद चाहिए?',
    pendingCancelled: 'कोई बात नहीं, मैंने कोई बदलाव नहीं किया है। कृपया बताइए आप कैसे आगे बढ़ना चाहेंगे।',
    reminder: 'नमस्ते, आपकी डिलीवरी के बारे में एक छोटा रिमाइंडर। कृपया यहाँ जवाब दें और हम आपके सुविधाजनक समय पर अगली कोशिश की व्यवस्था करेंगे।',
    postResolveAck: 'धन्यवाद! आपकी डिलीवरी का अनुरोध पुष्टि हो गया है।',
    workingOnIt: 'धन्यवाद। हम इसे अपनी डिलीवरी प्रणाली से सत्यापित कर रहे हैं और जल्द पुष्टि करेंगे।',
    changeNoted: 'नोट कर लिया। कृपया ऊपर की जानकारी की पुष्टि करें, या और कोई बदलाव बताइए।',
  },
  hinglish: {
    opening: {
      CUSTOMER_NOT_REACHABLE: (n: string) =>
        `Namaste${n ? ` ${n}` : ''}! Delivery nahi ho payi kyunki hum aapse contact nahi kar paaye. Kya hum dobara try karein? Please ek convenient din aur time bata dijiye (subah, dopahar ya shaam).`,
      ADDRESS_ISSUE: (n: string) =>
        `Namaste${n ? ` ${n}` : ''}! Address incomplete ya galat hone ki wajah se parcel deliver nahi ho paya. Please poora correct address bhej dijiye — house/flat number, landmark, city aur 6-digit pincode ke saath.`,
      FUTURE_DELIVERY_REQUESTED: (n: string) =>
        `Namaste${n ? ` ${n}` : ''}! Humne parcel deliver karne ki koshish ki, lekin dusra time chahiye. Aapke liye kaun sa din aur slot (subah, dopahar ya shaam) theek rahega?`,
      CUSTOMER_REFUSED: (n: string) =>
        `Namaste${n ? ` ${n}` : ''}! Delivery complete nahi ho payi. Please bataiye — kya aap parcel rakhna chahenge, ya hum ise wapas bhej dein?`,
      COD_NOT_READY: (n: string) =>
        `Namaste${n ? ` ${n}` : ''}! Cash payment nahi mil paya. Kya aap online payment karna chahenge? Main payment link bhejhne ki arrangement kar sakta hoon.`,
    },
    askDateSlot: 'Please din aur time slot bata dijiye — subah, dopahar ya shaam. Example: kal shaam.',
    askSlot: 'Samajh gaya. Aapke liye kaun sa time theek hai — subah, dopahar ya shaam?',
    askDate: 'Aap kis din delivery chahenge? Aaj, kal ya parso — koi bhi din choose kar sakte hain.',
    askAddress: 'Please poora correct address bhej dijiye: house/flat number, street/area, paas ka landmark, city aur 6-digit pincode.',
    askLandmark: 'Dhanyavaad. Paas ka koi landmark bhi bata dijiye taaki delivery easy ho jaye.',
    askPincodeCorrect: (pin: string) =>
      `Pincode "${pin}" incomplete/galat lag raha hai — pincode mein 6 digits hote hain. Please sahi 6-digit pincode dobara bata dijiye. Maine abhi kuch update nahi kiya hai.`,
    pinNotServiceable: (pin: string) =>
      `Sorry, hum pincode ${pin} par deliver nahi karte. Please apne address ka sahi pincode confirm kijiye. Maine abhi koi change nahi kiya hai.`,
    confirmReattempt: (date: string, slot: string) =>
      `Confirm karne ke liye: kya main delivery dobara ${date} ko ${slot} mein schedule kar doon? Confirm ke liye "Haan" likh dijiye, ya change bata dijiye.`,
    confirmAddress: (addr: string) =>
      `Confirm karne ke liye: kya main delivery address is tarah update kar doon: ${addr}? Confirm ke liye "Haan" likh dijiye, ya correction bata dijiye.`,
    confirmPrepaid: 'Confirm karne ke liye: kya main is order ko online payment (prepaid) mein switch kar doon? Humein aapko payment link bhejenge — confirm ke liye "Haan" likh dijiye.',
    confirmRto: 'Samajhne ke liye: kya main ye delivery cancel karke parcel wapas (RTO) bhej doon? Confirm ke liye "Haan" likh dijiye, ya bataiye agar aap parcel rakhna chahte hain.',
    successReattempt: (date: string, slot: string) =>
      `Ho gaya ✅ Aapki re-delivery ${date} (${slot}) ke liye schedule ho gayi hai. Delivery partner ko update kar diya gaya hai. Dhanyavaad!`,
    successAddress: 'Ho gaya ✅ Aapka delivery address update ho gaya hai. Agli attempt mein delivery partner sahi address use karega.',
    successPrepaid: (link?: string | null) =>
      `Ho gaya ✅ Ye order ab online payment ke liye set hai.${link ? ` Payment link: ${link}` : ' Delivery system dwara payment link jald bhej diya jayega.'} Please delivery se pehle payment complete kar dijiye.`,
    successRto: 'Samajh gaya. Aapke request par humne parcel wapas (RTO) bhejne ke liye mark kar diya hai. Inconvenience ke liye sorry.',
    optOut: 'Samajh gaya. Aapko is delivery ke baare mein humari taraf se ab koi message nahi milega. Dhanyavaad.',
    abuseClose: 'Inconvenience ke liye sorry. Main is conversation ko yahin close kar raha hoon. Baad mein madad chahiye to humari operations team assist kar sakti hai.',
    noPromise: 'Main samajhta hoon. Main koi refund ya discount promise nahi kar sakta, lekin main dobara delivery try kar sakta hoon, ya parcel wapas bhej sakta hoon. Aap kya chahenge?',
    redirect: 'Main aapki delivery mein madad kar sakta hoon. Please bataiye — re-attempt, address correction, ya online payment?',
    humanHandoff: 'Bilkul. Main ye conversation humari operations team ko hand over kar raha hoon, woh personally assist karenge. Please isi chat par rahiye.',
    unclear: 'Please thoda aur bataiye — kya aap dusra delivery din/time, address correction, ya online payment chahte hain?',
    invalidDate: (alts: string) =>
      `Delivery sirf in dino ke liye schedule ho sakti hai: ${alts} (Sunday available nahi hai). Inme se kaun sa din aur kaunsa slot — subah, dopahar ya shaam — aapke liye theek hai?`,
    alreadyDone: 'Ye pehle se hi confirm ho chuka hai. Is delivery ke baare mein kuch aur madad chahiye?',
    pendingCancelled: 'Koi baat nahi, maine koi change nahi kiya hai. Please bataiye aap aage kaise proceed karna chahenge.',
    reminder: 'Namaste, aapki delivery ke baare mein ek chhota reminder. Please yahan reply kijiye aur hum aapke convenient time par agla attempt arrange karenge.',
    postResolveAck: 'Dhanyavaad! Aapki delivery request confirm ho gayi hai.',
    workingOnIt: 'Dhanyavaad. Hum ise apne delivery system se verify kar rahe hain aur jald confirm karenge.',
    changeNoted: 'Note kar liya. Please upar ki details confirm kijiye, ya koi aur change bataiye.',
  },
  ta: {
    opening: {
      CUSTOMER_NOT_REACHABLE: (n: string) =>
        `வணக்கம்${n ? ` ${n}` : ''}! உங்களைத் தொடர்பு கொள்ள முடியாததால் டெலிவரி நிறைவேறவில்லை. மீண்டும் முயற்சிக்கலாமா? வசதியான நாளையும் நேரத்தையும் (காலை, மதியம் அல்லது மாலை) சொல்லுங்கள்.`,
      ADDRESS_ISSUE: (n: string) =>
        `வணக்கம்${n ? ` ${n}` : ''}! முகவரி முழுமையற்றதாக/தவறாக இருந்ததால் பார்சலை வழங்க முடியவில்லை. வீடு/ஃபிளாட் எண், அருகிலுள்ள அடையாளம், நகரம் மற்றும் 6 இலக்க பின்கோடுடன் சரியான முகவரியை அனுப்புங்கள்.`,
      FUTURE_DELIVERY_REQUESTED: (n: string) =>
        `வணக்கம்${n ? ` ${n}` : ''}! பார்சலை வழங்க முயன்றோம், ஆனால் வேறு நேரம் வேண்டும். உங்களுக்கு எந்த நாளும் எந்த நேரமும் (காலை, மதியம் அல்லது மாலை) வசதியாக இருக்கும்?`,
      CUSTOMER_REFUSED: (n: string) =>
        `வணக்கம்${n ? ` ${n}` : ''}! உங்கள் டெலிவரியை நிறைவேற்ற முடியவில்லை. பார்சலை வைத்துக்கொள்ள விரும்புகிறீர்களா, அல்லது திருப்பி அனுப்பலாமா என்று சொல்லுங்கள்.`,
      COD_NOT_READY: (n: string) =>
        `வணக்கம்${n ? ` ${n}` : ''}! டெலிவரியின்போது ரொக்கப் பணத்தைப் பெற முடியவில்லை. ஆன்லைனில் செலுத்த விரும்புகிறீர்களா? பணம் செலுத்தும் இணைப்பை ஏற்பாடு செய்யலாம்.`,
    },
    askDateSlot: 'தயவுசெய்து நாளையும் நேரத்தையும் சொல்லுங்கள் — காலை, மதியம் அல்லது மாலை. உதாரணம்: நாளை மாலை.',
    askSlot: 'புரிந்தது. உங்களுக்கு எந்த நேரம் வசதி — காலை, மதியம் அல்லது மாலை?',
    askDate: 'எந்த நாளில் டெலிவரி வேண்டும்? இன்று, நாளை அல்லது நாளை மறுநாள் தேர்வு செய்யலாம்.',
    askAddress: 'முழு சரியான முகவரியை அனுப்புங்கள்: வீடு/ஃபிளாட் எண், தெரு/பகுதி, அருகிலுள்ள அடையாளம், நகரம் மற்றும் 6 இலக்க பின்கோடு.',
    askLandmark: 'நன்றி. எளிதாகக் கண்டறிய அருகிலுள்ள அடையாளத்தையும் சொல்லுங்கள்.',
    askPincodeCorrect: (pin: string) =>
      `பின்கோடு "${pin}" முழுமையற்றதாக/தவறாகத் தெரிகிறது — பின்கோடுக்கு 6 இலக்கங்கள் வேண்டும். சரியான 6 இலக்க பின்கோடை மீண்டும் சொல்லுங்கள். நான் இன்னும் எதையும் மாற்றவில்லை.`,
    pinNotServiceable: (pin: string) =>
      `மன்னிக்கவும், பின்கோடு ${pin} க்கு நாங்கள் டெலிவரி செய்வதில்லை. உங்கள் முகவரியின் சரியான பின்கோடை உறுதி செய்யுங்கள். நான் இன்னும் எந்த மாற்றமும் செய்யவில்லை.`,
    confirmReattempt: (date: string, slot: string) =>
      `உறுதி செய்ய: ${date} அன்று ${slot} நேரத்தில் மீண்டும் டெலிவரி திட்டமிடலாமா? உறுதி செய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது மாற்றம் சொல்லுங்கள்.`,
    confirmAddress: (addr: string) =>
      `உறுதி செய்ய: டெலிவரி முகவரியை இவ்வாறு மாற்றலாமா: ${addr}? உறுதி செய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது திருத்தம் சொல்லுங்கள்.`,
    confirmPrepaid: 'உறுதி செய்ய: இந்த ஆர்டரை ஆன்லைன் பணம் செலுத்துதலுக்கு (prepaid) மாற்றலாமா? பணம் செலுத்தும் இணைப்பை அனுப்புவோம் — உறுதி செய்ய "ஆம்" என்று பதிலளியுங்கள்.',
    confirmRto: 'புரிந்துகொள்ள: இந்த டெலிவரியை ரத்து செய்து பார்சலைத் திருப்பி (RTO) அனுப்பலாமா? உறுதி செய்ய "ஆம்" என்று பதிலளியுங்கள், அல்லது பார்சல் வேண்டுமென்றால் சொல்லுங்கள்.',
    successReattempt: (date: string, slot: string) =>
      `முடிந்தது ✅ உங்கள் மறு-டெலிவரி ${date} (${slot}) க்குத் திட்டமிடப்பட்டுள்ளது. டெலிவரி பங்குதாரருக்குத் தெரிவிக்கப்பட்டுள்ளது. நன்றி!`,
    successAddress: 'முடிந்தது ✅ உங்கள் டெலிவரி முகவரி புதுப்பிக்கப்பட்டுள்ளது. அடுத்த முயற்சியில் சரியான முகவரி பயன்படுத்தப்படும்.',
    successPrepaid: (link?: string | null) =>
      `முடிந்தது ✅ இந்த ஆர்டர் இப்போது ஆன்லைன் பணம் செலுத்துதலுக்கு அமைக்கப்பட்டுள்ளது.${link ? ` பணம் செலுத்தும் இணைப்பு: ${link}` : ' டெலிவரி அமைப்பு விரைவில் இணைப்பை அனுப்பும்.'} டெலிவரிக்கு முன் பணம் செலுத்துங்கள்.`,
    successRto: 'புரிந்தது. உங்கள் கோரிக்கையின்படி பார்சலைத் திருப்பி அனுப்ப (RTO) குறித்துள்ளோம். சிரமத்திற்கு மன்னிக்கவும்.',
    optOut: 'புரிந்தது. இந்த டெலிவரி பற்றி எங்களிடமிருந்து இனி எந்த செய்தியும் வராது. நன்றி.',
    abuseClose: 'சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை இங்கே முடிக்கிறேன். பின்னர் உதவி வேண்டுமென்றால் எங்கள் செயல்பாட்டுக் குழு உதவும்.',
    noPromise: 'புரிகிறது. எந்தப் பணத்திருப்பம் அல்லது தள்ளுபடியையும் என்னால் உறுதியளிக்க முடியாது, ஆனால் மீண்டும் டெலிவரி முயற்சி ஏற்பாடு செய்யலாம், அல்லது பார்சலைத் திருப்பலாம். எதை விரும்புகிறீர்கள்?',
    redirect: 'உங்கள் டெலிவரியில் உதவலாம். மீண்டும் முயற்சி, முகவரி திருத்தம், அல்லது ஆன்லைன் பணம் செலுத்துதல் — எது வேண்டும் என்று சொல்லுங்கள்.',
    humanHandoff: 'நிச்சயமாக. இந்த உரையாடலை எங்கள் செயல்பாட்டுக் குழுவிடம் ஒப்படைக்கிறேன், அவர்கள் நேரடியாக உதவுவார்கள். இந்த அரட்டையிலேயே இருங்கள்.',
    unclear: 'கொஞ்சம் விளக்கமாகச் சொல்லுங்கள் — வேறு டெலிவரி நாள்/நேரம், முகவரி திருத்தம், அல்லது ஆன்லைன் பணம் செலுத்துதல் வேண்டுமா?',
    invalidDate: (alts: string) =>
      `டெலிவரி இந்த நாட்களுக்கு மட்டுமே திட்டமிட முடியும்: ${alts} (ஞாயிறு கிடைக்காது). இவற்றில் எந்த நாளும் எந்த நேரமும் — காலை, மதியம் அல்லது மாலை — உங்களுக்கு வசதி?`,
    alreadyDone: 'அது ஏற்கனவே உறுதி செய்யப்பட்டுள்ளது. இந்த டெலிவரி பற்றி வேறு உதவி வேண்டுமா?',
    pendingCancelled: 'பரவாயில்லை, நான் எந்த மாற்றமும் செய்யவில்லை. எப்படித் தொடர விரும்புகிறீர்கள் என்று சொல்லுங்கள்.',
    reminder: 'வணக்கம், உங்கள் டெலிவரி பற்றி ஒரு சிறிய நினைவூட்டல். இங்கே பதிலளியுங்கள், உங்களுக்கு வசதியான நேரத்தில் அடுத்த முயற்சியை ஏற்பாடு செய்வோம்.',
    postResolveAck: 'நன்றி! உங்கள் டெலிவரி கோரிக்கை உறுதி செய்யப்பட்டுள்ளது.',
    workingOnIt: 'நன்றி. எங்கள் டெலிவரி அமைப்புடன் சரிபார்த்து விரைவில் உறுதி செய்வோம்.',
    changeNoted: 'குறித்துக்கொண்டேன். மேலே உள்ள விவரங்களை உறுதி செய்யுங்கள், அல்லது வேறு மாற்றம் சொல்லுங்கள்.',
  },
} as const;

export function tpl(lang: Lang) {
  return T[lang];
}

export function openingMessage(lang: Lang, reason: ReasonCode, first: string): string {
  const fn = T[lang].opening[reason] as (n: string) => string;
  return fn(first);
}

export function slotLabel(lang: Lang, slot: Slot): string {
  return SLOT_LABEL[lang][slot];
}

/* ---------------- brand tone layer ----------------
 * Applied ONLY to confirmation and success messages. Safety messages (STOP,
 * opt-out, abuse, no-promise, human handoff, ambiguity) never pass through it,
 * so tone can never weaken a policy or authorise an action.
 */
export type Tone = 'polite' | 'friendly' | 'formal';

const TONE_SUFFIX: Record<Tone, Record<Lang, { confirm: string; success: string }>> = {
  polite: {
    en: { confirm: '', success: '' },
    hi: { confirm: '', success: '' },
    hinglish: { confirm: '', success: '' },
    ta: { confirm: '', success: '' },
  },
  friendly: {
    en: { confirm: 'No rush - reply YES when ready and I will set it up right away.', success: 'Thanks so much for confirming!' },
    hi: { confirm: 'जब तैयार हों "हाँ" लिखिए, मैं तुरंत कर दूँगा।', success: 'पुष्टि के लिए धन्यवाद!' },
    hinglish: { confirm: 'Jab ready hon "Haan" likh dijiye, main turant kar dunga.', success: 'Confirm karne ke liye dhanyavaad!' },
    ta: { confirm: 'தயாராக இருந்தால் "ஆம்" சொல்லுங்கள், உடனே செய்கிறேன்.', success: 'உறுதி செய்ததற்கு நன்றி!' },
  },
  formal: {
    en: { confirm: 'Kindly confirm so that we may proceed.', success: 'We appreciate your cooperation.' },
    hi: { confirm: 'कृपया पुष्टि करें ताकि हम आगे बढ़ सकें।', success: 'आपके सहयोग के लिए धन्यवाद।' },
    hinglish: { confirm: 'Kripya confirm kijiye taaki hum aage badh sakein.', success: 'Aapke sahyog ke liye dhanyavaad.' },
    ta: { confirm: 'தொடர தயவுசெய்து உறுதி செய்யுங்கள்.', success: 'உங்கள் ஒத்துழைப்புக்கு நன்றி.' },
  },
};

export function withTone(text: string, tone: Tone, lang: Lang, kind: 'confirm' | 'success'): string {
  const suffix = TONE_SUFFIX[tone]?.[lang]?.[kind] || '';
  return suffix ? `${text} ${suffix}` : text;
}

export function formatAddress(a: { line1?: string; landmark?: string; city?: string; pincode?: string }): string {
  const parts = [a.line1, a.landmark ? `near ${a.landmark}` : undefined, a.city, a.pincode].filter(Boolean);
  return parts.join(', ');
}
