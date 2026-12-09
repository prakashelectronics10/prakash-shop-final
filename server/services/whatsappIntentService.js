// Shared, conservative routing guards for text, transcribed speech and tools.
// A negative or changed request must never authorize replay or a transaction.
const normalize = (value) => String(value || "").normalize("NFKC").toLowerCase().trim();
const reject = (value) => /\b(?:don't|do not|dont|no need|not this|not that|mat|never|stop|reject)\b|\b(?:nahi|nahin|nhi)\s+(?:chahiye|bhej\w*|dikha\w*|karna|karo|lena|lo|do)\b|^(?:no|nahi|nahin|nhi)[.!?]*$|मत|न भेज|न दिखा|नहीं\s*(?:चाहिए|भेज|दिखा|करना)|^नहीं[.!?]*$/u.test(normalize(value));
const replace = (value) => /\b(?:instead|rather|replace|badle|badal\w*|instead of|iski jagah|iske jagah|is ki jagah|other|different|another|dusra|doosra|dusre|doosre|alag|naya|naye)\b|बदले|बदल|जगह|दूसर[ाेी]|अलग|नया|नए/u.test(normalize(value));
const paymentProblem = (value) => /\b(?:refund|cancel|failed|unsuccessful|expired|not working|not received|not paid|issue|problem|error|deducted|charged|double payment|kaam nahi|kat gaya|paise kat\w*|paisa kat\w*|payment nahi|pay nahi)\b|रिफंड|रद्द|कट गया|पेमेंट नहीं|भुगतान नहीं|काम नहीं|दिक्कत|समस्या/u.test(normalize(value));
const orderSupport = (value) => /\b(?:refund|cancel|track|tracking|delivery status|order status|payment status|invoice|receipt|order history)\b|रिफंड|रद्द|ऑर्डर स्टेटस|भुगतान स्थिति|इनवॉइस/u.test(normalize(value));
const catalogRequest = (value) => /\b(?:show|list|suggest|recommend|display|compare|dikha\w*|price|cost|warranty|stock|available|buy|purchase|kharid\w*|budget|under|below|within)\b|दिखा|खरीद|कीमत|दाम|बजट|वारंटी|उपलब्ध/u.test(normalize(value));
const repairRequest = (value) => /\b(?:repair|booking|service|marammat|kharab|theek kar\w*)\b|रिपेयर|मरम्मत|बुकिंग|सर्विस|खराब/u.test(normalize(value));
const paymentRequest = (value) => /\b(?:payment|razorpay|upi|pay now|payment link)\b|पेमेंट|भुगतान|यूपीआई/u.test(normalize(value));
const topicSwitch = (value, flow) => {
  const s = normalize(value);
  if (flow === "payment") return !paymentRequest(s) && !paymentProblem(s) &&
    (catalogRequest(s) || repairRequest(s) || orderSupport(s));
  if (flow === "repair") return (!repairRequest(s) && (catalogRequest(s) || paymentRequest(s) || orderSupport(s))) ||
    /\b(?:repair status|booking status|track booking|track repair)\b|बुकिंग स्टेटस/u.test(s);
  return false;
};
const shortAffirmation = (value) => /^(?:yes|yeah|haan|han|ha|ok(?:ay)?|ji|same|theek hai|हाँ|हां|जी|ठीक है)[.!?\s]*$/iu.test(normalize(value));
const repeatIntent = (value) => !reject(value) && !replace(value) && !paymentProblem(value) &&
  /\b(?:again|repeat|resend|previous|earlier|same|dobara|dubara|fir|phir|pehle|wahi|wohi)\b|दोबारा|दुबारा|फिर|पहले|वही/u.test(normalize(value));
const explicitBudget = (value) => {
  const match = normalize(value).match(/(?:under|below|within|up to|max(?:imum)?|budget(?: of)?|₹|rs\.?|inr)\s*(\d+(?:,\d+)*(?:\.\d+)?)|(?:₹\s*)?(\d+(?:,\d+)*(?:\.\d+)?)\s*(?:ke andar|se kam|tak|के अंदर|से कम|तक)/u);
  if (!match) return null;
  const amount = Number((match[1] || match[2]).replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};
const terms = (value) => normalize(value).replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ").split(/\s+/).filter(Boolean);
const generic = new Set("show send display list suggest recommend give me please pls again repeat resend previous earlier same dobara dubara fir phir pehle wahi wohi dikhao dikhana bhejo bhejna bhej mujhe karo kar do de chahiye ye yeh yah is iska iske iski it this that product products option options similar new more aur achha acha better best budget under below within upto up to max maximum ke ka ki andar se kam tak price cost details hai kya batao kitna rs inr mujhe mera mere wala wali the a my for of to and in with on which one ones details link card".split(" "));
function meaningfulTerms(input) {
  return terms(input).filter((word) => !generic.has(word) && !/^\d+$/u.test(word) &&
    !/^(?:दिखाओ|भेजो|दोबारा|दुबारा|मुझे|फिर|अंदर|कम|तक|वही|वाला|ये|यह|का|की|के|कीमत|और|अच्छा|प्रोडक्ट|ऑप्शन)$/u.test(word));
}
function matchesSubject(input, subject) {
  const wanted = meaningfulTerms(input);
  const candidate = normalize(subject);
  return wanted.length > 0 && wanted.some((word) => candidate.includes(word) ||
    (word.endsWith("s") && candidate.includes(word.slice(0, -1))) ||
    (["address", "location", "contact"].includes(word) && /\b(?:address|located|location|contact)\b/i.test(candidate)));
}
module.exports = { normalize, reject, replace, paymentProblem, orderSupport, catalogRequest, repairRequest,
  paymentRequest, topicSwitch, shortAffirmation, repeatIntent, explicitBudget, meaningfulTerms, matchesSubject };
