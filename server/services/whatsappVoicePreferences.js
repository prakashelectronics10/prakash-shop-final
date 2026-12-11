const { normalize, reject } = require("./whatsappIntentService");
const LANGUAGES = ["hi", "hinglish", "en"];
const STYLES = ["brief", "detailed", "simple", "formal", "friendly"];

// Only explicit durable preferences are persisted; no audio, verbatim speech,
// inferred personality, sensitive data, or model-generated facts are stored.
function explicitVoicePreference(transcript) {
  const words = normalize(transcript);
  if (reject(words) || !/(?:always|from now on|next time|every time|remember|hamesha|aage se|agli baar|yaad rakh|हमेशा|आगे से|अगली बार|याद रख)/iu.test(words)) return null;
  if (!/(?:speak|talk|answer|reply|respond|explain|language|tone|style|baat|bolo|bolna|boliye|bata|jawab|समझा|बात|बोल|बताइ|बताओ|जवाब|भाषा)/iu.test(words)) return null;
  const prefs = {};
  if (/\bhinglish\b|हिंग्लिश/iu.test(words)) prefs.language = "hinglish";
  else if (/\bhindi\b|हिंदी|हिन्दी/iu.test(words)) prefs.language = "hi";
  else if (/\benglish\b|अंग्रेजी|अंग्रेज़ी|इंग्लिश/iu.test(words)) prefs.language = "en";
  if (/\b(?:brief|short|concise|chhota|shortly)\b|संक्षेप|छोटा/iu.test(words)) prefs.style = "brief";
  else if (/\b(?:detailed|details|detail|vistaar)\b|विस्तार|डिटेल/iu.test(words)) prefs.style = "detailed";
  else if (/\b(?:simple|easy|aasan)\b|आसान|सरल/iu.test(words)) prefs.style = "simple";
  else if (/\b(?:formal|professional)\b|औपचारिक/iu.test(words)) prefs.style = "formal";
  else if (/\b(?:friendly|casual)\b|दोस्ताना/iu.test(words)) prefs.style = "friendly";
  return Object.keys(prefs).length ? prefs : null;
}
function safeVoicePreferences(value) {
  return { ...(LANGUAGES.includes(value?.language) && { language: value.language }), ...(STYLES.includes(value?.style) && { style: value.style }) };
}
module.exports = { explicitVoicePreference, safeVoicePreferences };
