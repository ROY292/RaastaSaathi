import type { VoiceLanguage } from "../hooks/useSpeechPlayback";
import { assessGpsFix } from "../tracking/gpsQuality";
import { landmarkAnnouncement, landmarkRelationship } from "../tracking/landmarkAnnouncement";
import { compassDirection, gpsProblem, isReliablyNearby, matchCheckpoint, routeGuidance, straightLineDistance, type SpatialContext } from "./deliverySpatial";

type Context = SpatialContext & {
  previousResponse: string | null;
};

function validPosition(latitude: number | null | undefined, longitude: number | null | undefined): boolean {
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

function guidance(context: Context, hi: boolean, asksMovement: boolean): string {
  const result = routeGuidance(context);
  if (result.problem !== null) {
    const problems = hi ? {
      "gps-accuracy": "GPS की सटीकता कम है। अभी सही दिशा नहीं बता सकता।",
      "gps-unavailable": "अभी नया GPS स्थान उपलब्ध नहीं है।",
      "route-unavailable": "अभी सड़क का रास्ता उपलब्ध नहीं है।",
      "route-stale": "सड़क का रास्ता पुराना या अनुपलब्ध है। नए रास्ते की प्रतीक्षा करें।",
      "off-route": "GPS स्थान नक्शे के रास्ते से मेल नहीं खाता। नए रास्ते की प्रतीक्षा करें।",
      ambiguous: "अभी रास्ते की दिशा स्पष्ट नहीं है। नक्शा देखें।",
    } : {
      "gps-accuracy": "GPS accuracy is too low for precise guidance.",
      "gps-unavailable": "A recent GPS position is unavailable.",
      "route-unavailable": "No road route is available right now.",
      "route-stale": "The road route is stale or unavailable. Wait for an updated route.",
      "off-route": "Your GPS position does not match the mapped route. Wait for an updated route.",
      ambiguous: "The route direction is unclear here. Check the map.",
    };
    return problems[result.problem];
  }
  if (asksMovement) {
    if (result.movement === "towards") return hi ? "हाल की GPS चाल नक्शे के रास्ते की दिशा से मेल खाती है।" : "Your recent GPS movement appears to follow the mapped route.";
    if (result.movement === "opposite") return hi ? "हाल की GPS चाल नक्शे के रास्ते की उलटी दिशा में लगती है। नक्शा देखें।" : "Your recent GPS movement appears opposite to the mapped route. Check the map.";
    return hi ? "अभी आपकी चाल की दिशा की पुष्टि नहीं कर सकता। नक्शा देखें।" : "I cannot confirm your direction of movement yet. Check the map.";
  }
  const destination = validPosition(context.location.entrance_latitude, context.location.entrance_longitude)
    ? (hi ? "प्रवेश द्वार" : "entrance") : (hi ? "इमारत" : "building");
  const directions = hi ? ["उत्तर", "उत्तर-पूर्व", "पूर्व", "दक्षिण-पूर्व", "दक्षिण", "दक्षिण-पश्चिम", "पश्चिम", "उत्तर-पश्चिम"]
    : ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  const direction = directions[compassDirection(result.bearing)];
  return hi ? `नक्शे का रास्ता लगभग ${direction} की ओर है। ${destination} तक नक्शा देखें।`
    : `The mapped route ahead points roughly ${direction}. Follow the map to the ${destination}.`;
}

export function answerDeliveryQuestion(question: string, context: Context, language: VoiceLanguage): string {
  const text = question.toLocaleLowerCase().trim();
  const hi = language === "hi-IN";
  const asksForPhoto = /\b(photo|picture|image)\b|फोटो|तस्वीर/.test(text);
  if (/\b(repeat|again|say that)\b|दोबारा|फिर से|दुबारा/.test(text)) {
    return context.previousResponse ?? (hi ? "अभी दोहराने के लिए कोई जवाब नहीं है।" : "There is no previous answer to repeat.");
  }
  if (/\b(gps|accuracy|accurate|location signal)\b|जीपीएस|सटीक|लोकेशन.*(ठीक|सही)/.test(text)) {
    const quality = assessGpsFix(context.fix, context.now);
    if (context.trackingStatus !== "tracking" || !quality.fresh || quality.accuracy === null) {
      return hi ? "अभी भरोसेमंद GPS जानकारी उपलब्ध नहीं है।" : "A recent GPS accuracy reading is not available.";
    }
    const accuracy = Math.round(quality.accuracy);
    return hi
      ? `फ़ोन के अनुसार GPS की सटीकता लगभग ${accuracy} मीटर है। यह केवल अनुमान है।`
      : `Your phone reports GPS accuracy of about ${accuracy} metres. This is only an estimate.`;
  }
  const named = matchCheckpoint(question, context.checkpoints);
  const movementQuestion = /\b(am i (going|moving|heading)|right direction|right way|correct way|moving towards|moving toward|going towards|going toward)\b|सही दिश|सही रास्त|रास्ता.*सही|सही.*जा|तरफ.*जा|ओर.*जा/.test(text);
  const directionQuestion = movementQuestion || /\b(direction|which way|where should i go|where do i go|what next|what should i do next|turn left|turn right|sahi disha|sahi rasta)\b|किधर|कहाँ जाऊ|कहां जाऊ|आगे क्या|कहाँ मुड़|कहां मुड़/.test(text);
  const distanceQuestion = /\b(distance|how far)\b|कितनी दूर|कितना दूर|दूरी/.test(text);
  const entranceQuestion = /\b(entrance|gate|door|entry)\b|प्रवेश|द्वार|दरवाज़|दरवाज|गेट/.test(text);
  if (distanceQuestion && !/\b(route|road)\b|रास्ते की दूरी/.test(text)) {
    const problem = gpsProblem(context);
    if (problem === "accuracy") return hi ? "GPS की सटीकता कम है। दूरी का भरोसेमंद अनुमान नहीं है।" : "GPS accuracy is too low for a useful distance estimate.";
    if (problem) return hi ? "दूरी बताने के लिए नया GPS स्थान उपलब्ध नहीं है।" : "A recent GPS position is unavailable for estimating distance.";
    const distance = straightLineDistance(context);
    if (distance === null) return hi ? "अभी दूरी का भरोसेमंद अनुमान उपलब्ध नहीं है।" : "A useful distance estimate is not available right now.";
    const destination = validPosition(context.location.entrance_latitude, context.location.entrance_longitude) ? (hi ? "प्रवेश द्वार" : "entrance") : (hi ? "इमारत" : "building");
    return hi ? `${destination} तक सीधी दूरी लगभग ${distance} मीटर है। यह सड़क की दूरी नहीं है।`
      : `The ${destination} is about ${distance} metres away in a straight line, not by road.`;
  }
  if (/\b(how long|eta|travel time|route)\b|कितना समय|रास्ते की दूरी/.test(text) && !directionQuestion) {
    const routeState = routeGuidance(context);
    if (routeState.problem === "route-stale") return hi ? "सड़क का रास्ता पुराना या अनुपलब्ध है। नए रास्ते की प्रतीक्षा करें।" : "The road route is stale or unavailable. Wait for an updated route.";
    if (routeState.problem || !context.route) return hi ? "अभी सड़क के रास्ते का भरोसेमंद अनुमान उपलब्ध नहीं है।" : "No reliable road route estimate is available right now.";
    const km = (context.route.distance / 1000).toFixed(1);
    const minutes = Math.ceil(context.route.duration / 60);
    return hi
      ? `पिछले शुरुआती स्थान से ड्राइविंग रूट का अनुमान ${km} किलोमीटर और ${minutes} मिनट था।`
      : `The last driving route estimate from its earlier starting position was ${km} kilometres and ${minutes} minutes.`;
  }
  if (entranceQuestion) {
    const hasEntrance = validPosition(context.location.entrance_latitude, context.location.entrance_longitude);
    const hint = context.location.notes?.trim() || context.location.landmark_description?.trim();
    const residentInfo = hint ? (hi ? ` निवासी की जानकारी: ${hint}` : ` Resident's information: ${hint}`) : "";
    if (!hasEntrance) return hi
      ? `निवासी ने अलग प्रवेश द्वार का स्थान नहीं दिया है। इमारत का स्थान${context.location.building_photo_url ? " और फोटो" : ""} देखें।${context.location.entrance_photo_url ? " प्रवेश द्वार की फोटो भी नीचे है।" : ""}${residentInfo}`
      : `The resident did not provide a separate entrance location. Use the building location${context.location.building_photo_url ? " and photo" : ""}.${context.location.entrance_photo_url ? " The entrance photo is also shown below." : ""}${residentInfo}`;
    const photo = !!context.location.entrance_photo_url;
    return hi
      ? `प्रवेश द्वार नक्शे पर दिखाया गया है।${photo ? " प्रवेश द्वार की फोटो नीचे है।" : " प्रवेश द्वार का अलग विवरण नहीं दिया गया है।"}${residentInfo}`
      : `The entrance is marked on the map.${photo ? " Its photo is shown below." : " No entrance description was provided."}${residentInfo}`;
  }
  if (directionQuestion) {
    const relationship = named ? landmarkRelationship(named, language) : undefined;
    const residentDetails = named ? [named.description?.trim(), relationship && (hi ? `निवासी के अनुसार: ${relationship}` : `Resident's note: ${relationship}`)].filter(Boolean).join(". ") : "";
    const reference = named ? (hi
      ? `${named.name} निवासी का एक वैकल्पिक लैंडमार्क है।${isReliablyNearby(context, named) ? " GPS के अनुसार यह पास है।" : " GPS से इसके पास होने की पुष्टि नहीं कर सकता।"} `
      : `${named.name} is an optional resident reference.${isReliablyNearby(context, named) ? " GPS places you nearby." : " I cannot confirm that you are nearby."} `) : "";
    return `${reference}${residentDetails ? `${residentDetails}. ` : ""}${guidance(context, hi, movementQuestion)}`;
  }
  if (named || /\b(landmark|checkpoint|look for|look out|recognise|recognize|what.*see|kya dekh|nishan|aaspaas)\b|लैंडमार्क|निशान|क्या देख|पहचान|आसपास/.test(text)) {
    if (!context.checkpoints) return hi ? "लैंडमार्क की जानकारी उपलब्ध नहीं है।" : "Landmark information is unavailable.";
    const checkpoint = named ?? context.checkpoints?.[0];
    if (!checkpoint) return hi ? "निवासी ने कोई लैंडमार्क संदर्भ नहीं दिया है।" : "No landmark reference was provided by the resident.";
    const description = landmarkAnnouncement(checkpoint, language);
    if (!asksForPhoto) return /\bnext\b|अगला|अगली/.test(text)
      ? `${description} ${hi ? "यह वैकल्पिक संदर्भ है, ज़रूरी पड़ाव नहीं।" : "This is an optional reference, not a required stop."}` : description;
    return `${description} ${hi ? (checkpoint.photo_url ? "इस लैंडमार्क की फोटो जानकारी में है।" : "इस लैंडमार्क की फोटो नहीं दी गई है।") : (checkpoint.photo_url ? "Its photo is in the checkpoint details." : "No checkpoint photo was provided.")}`;
  }
  if (/\b(destination|building|address|where|describe|house|home|manzil|kahan|kaha)\b|मंज़िल|मंजिल|इमारत|बिल्डिंग|मकान|पता|घर|कहाँ|कहां/.test(text)) {
    const hint = context.location.landmark_description?.trim() || context.location.notes?.trim();
    const map = validPosition(context.location.latitude, context.location.longitude);
    if (hi) return `गंतव्य: ${context.location.name}.${map ? " इमारत नक्शे पर दिखाई गई है।" : " इमारत का स्थान उपलब्ध नहीं है।"}${hint ? ` निवासी की जानकारी: ${hint}` : " निवासी ने कोई विवरण नहीं दिया है।"}${asksForPhoto ? (context.location.building_photo_url ? " इमारत की फोटो नीचे है।" : " इमारत की फोटो नहीं दी गई है।") : ""}`;
    return `Destination: ${context.location.name}.${map ? " The building is marked on the map." : " The building location is unavailable."}${hint ? ` Resident's information: ${hint}` : " No description was provided."}${asksForPhoto ? (context.location.building_photo_url ? " The building photo is shown below." : " No building photo was provided.") : ""}`;
  }
  return hi
    ? "आप गंतव्य, प्रवेश द्वार, लैंडमार्क, GPS या सड़क के रास्ते के बारे में पूछ सकते हैं।"
    : "Ask me about the destination, entrance, resident landmarks, GPS or the road route.";
}
