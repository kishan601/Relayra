# F-04 — LLM language label could override script detection (High)

- **Area:** AI / multilingual
- **Defect:** the last line of the language block (`if (detected === 'en' && intent !== 'UNCLEAR') conv.language = interp.language`) could set the conversation to `hi`/`ta` for English-script text if the model mislabelled it, causing wrong-language replies.
- **Evidence:** code path in `processMessageLocked` (pre-fix); logic-level reproduction in the regression.
- **Root cause:** script detection and model label combined ad hoc instead of with an explicit precedence rule.
- **Fix:** pure helper `resolveLanguage(current, text, interpLang, confidence)` in `lib/text.ts`: Devanagari/Tamil/romanised Hindi script always decides; a model label can only refine Latin text between `en` and `hinglish`, never force `hi`/`ta`.
- **Regression:** checks "F-04 language resolution respects script" (PASS: Latin Hindi → hinglish; English text with `hi`/`ta` labels stays `en`; Tamil script → `ta`).
- **Status:** FIXED & VERIFIED.
