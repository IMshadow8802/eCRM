// Bilingual (Hindi default, English toggle) how-to guides shown by the
// HelpGuide "?" button on the main working screens. Each step has {hi, en}.
// The five sales reports: step 1 says what one line is and what the dates
// mean on that report; step 2 is the same on all of them.
const SALES_REPORT_STEP2 = {
  hi: "हर संख्या एक link है — उस पर क्लिक करने से ठीक वही पंक्तियाँ खुलती हैं जो गिनी गईं। Export स्क्रीन पर दिख रहा डेटा डाउनलोड करता है। तारीखें और फ़िल्टर पेज के address में रहते हैं, इसलिए copy किया link या bookmark वही रिपोर्ट खोलता है।",
  en: "Every number is a link to exactly the rows it counted. Export downloads what is on screen. The address bar holds the dates and filters, so a copied link or a bookmark opens the same report.",
};
const salesGuide = (titleHi, titleEn, step1) => ({ titleHi, titleEn, steps: [step1, SALES_REPORT_STEP2] });
const SALES_REPORT_GUIDES = {
  salesTeam: salesGuide("Team report कैसे पढ़ें", "How to read the Team report", {
    hi: "आपके नीचे हर व्यक्ति की एक पंक्ति। किसी manager की पंक्ति उसकी पूरी टीम है, वह खुद भी शामिल; तारीखें वे दिन हैं जिनमें काम हुआ।",
    en: "One line per person under you. A manager's line is their whole team, themselves included; the dates are the days the work was done.",
  }),
  salesSources: salesGuide("Lead sources कैसे पढ़ें", "How to read Lead sources", {
    hi: "हर source की एक पंक्ति। तारीखें बताती हैं कि leads कब बनीं; बाकी कॉलम बताते हैं कि वे leads आज किस हाल में हैं।",
    en: "One line per source. The dates are when the leads were created; the other columns say what those leads are today.",
  }),
  salesOpen: salesGuide("Open leads कैसे पढ़ें", "How to read Open leads", {
    hi: "अभी जिनके पास open leads हैं, उनमें हर व्यक्ति की एक पंक्ति। तारीख सिर्फ़ यह सीमित करती है कि lead कब बनी।",
    en: "One line per person holding open leads right now. The date only narrows by when the lead was created.",
  }),
  salesLost: salesGuide("Lost leads कैसे पढ़ें", "How to read Lost leads", {
    hi: "हर कारण की एक पंक्ति। तारीखें वे दिन हैं जब leads lost मार्क हुईं।",
    en: "One line per reason. The dates are when the leads were marked lost.",
  }),
  salesWon: salesGuide("Won deals कैसे पढ़ें", "How to read Won deals", {
    hi: "जीती गई हर lead की एक पंक्ति। तारीखें वे दिन हैं जब वह won मार्क हुई।",
    en: "One line per lead won. The dates are when it was marked won.",
  }),
};

// The support reports (183): every number opens the Complaints register on exactly the complaints it counted.
const SUPPORT_REPORT_STEP2 = {
  hi: "हर संख्या एक link है — उस पर क्लिक करने से Complaints register ठीक उन्हीं शिकायतों के साथ खुलता है जो गिनी गईं, इसलिए वहाँ का कुल हमेशा इस संख्या के बराबर होता है। तारीखें और फ़िल्टर पेज के address में रहते हैं।",
  en: "Every number is a link: it opens the Complaints register on exactly the complaints it counted, so the register's total always equals the number. The address bar holds the dates and filters.",
};
const supportGuide = (titleHi, titleEn, step1) => ({ titleHi, titleEn, steps: [step1, SUPPORT_REPORT_STEP2] });
const SUPPORT_REPORT_GUIDES = {
  supportRegister: {
    titleHi: "Complaints register कैसे पढ़ें",
    titleEn: "How to read the Complaints register",
    steps: [
      { hi: "आप जो शिकायतें खोल सकते हैं, उनमें हर एक की एक पंक्ति। पहला ड्रॉपडाउन बताता है कि तारीखों का मतलब क्या है: Raised, Resolved, Closed, Rejected, Reopened, Escalated, या Open now (अभी खुली, तारीख = कब raise हुई)।",
        en: "One line per complaint you can open. The first dropdown says what the dates mean: Raised, Resolved, Closed, Rejected, Reopened, Escalated in, or Open now (still open; the dates narrow by when it was raised)." },
      { hi: "Office, category, priority, status, assigned to और search से छाँटें; किसी कॉलम के शीर्षक पर क्लिक करके क्रम बदलें। ऊपर की पट्टी इस पूरी सूची का जोड़ है, सिर्फ़ इस पेज का नहीं।",
        en: "Narrow by office, category, priority, status, assigned to and search; click a column heading to sort. The strip on top adds up the whole list, not just this page." },
      { hi: "किसी रिपोर्ट की संख्या से आए हों तो नीला chip बताता है कि सूची किस पर सीमित है; × दबाकर पूरा register देखें।",
        en: "Arrived from a report number? The blue chip says what the list is narrowed to; × shows the whole register again." },
    ],
  },
  supportTeam: supportGuide("Support Team report कैसे पढ़ें", "How to read the support Team report", {
    hi: "आपके नीचे हर व्यक्ति की एक पंक्ति; किसी manager की पंक्ति उसकी पूरी टीम है। हर शिकायत उसी की गिनी जाती है जिसके पास वह अभी है। Open, On hold, Overdue अभी की स्थिति हैं; बाकी संख्याएँ इन तारीखों में हुईं।",
    en: "One line per person under you; a manager's line is their whole team. Every complaint counts for whoever holds it now. Open, On hold and Overdue are as of now; every other number happened in these days.",
  }),
  supportCategory: supportGuide("By category कैसे पढ़ें", "How to read By category", {
    hi: "हर category (या Lines में Product चुनें तो हर product) की एक पंक्ति, Team report जैसी ही संख्याएँ।",
    en: "One line per category (or per product, from Lines), with the same numbers as the Team report.",
  }),
  supportAgeing: supportGuide("Ageing कैसे पढ़ें", "How to read Ageing", {
    hi: "अभी खुली हर शिकायत, priority के हिसाब से, इस पर बाँटी गई कि उसे raise हुए कितना समय हुआ। तारीख सिर्फ़ यह सीमित करती है कि शिकायत कब raise हुई।",
    en: "Every complaint open right now, per priority, split by how long since it was raised. The date only narrows by when it was raised.",
  }),
};

// The Calling report (159): the main screen, a number's rows, and one caller's page.
const sec = (headingEn, headingHi, steps) => ({ headingEn, headingHi, steps });
const CALLING_REPORT_GUIDES = {
  salesCalling: {
    titleHi: "Calling report कैसे पढ़ें",
    titleEn: "How to read the Calling report",
    sections: [
      sec("What one line is", "एक पंक्ति क्या है", [
        { en: "Lines: Caller gives one line per caller on your lists, even one who made no calls (a line of grey zeros). Lines: Calling list gives one line per list.",
          hi: "Lines: Caller चुनें तो आपकी lists के हर caller की एक पंक्ति, जिसने एक भी call नहीं की वह भी (धूसर शून्य वाली पंक्ति)। Lines: Calling list चुनें तो हर list की एक पंक्ति।" },
        { en: "The page opens on Today. In hand now is as of this minute and ignores the dates; Calls are the ones made in these days; Leads are the ones those calls made, as they stand today.",
          hi: "पेज Today पर खुलता है। In hand now इसी मिनट का हाल है, तारीखों से नहीं बदलता; Calls इन दिनों में हुई calls हैं; Leads वे हैं जो इन calls से बनीं, आज जिस हाल में हैं।" },
        { en: "Every number is a link to exactly the rows it counted; a grey 0 means none. Click a caller's name to open their page. Hover a column heading to see what it counts; click it to sort.",
          hi: "हर संख्या एक link है, जो ठीक वही पंक्तियाँ खोलती है जो गिनी गईं; धूसर 0 का मतलब कुछ नहीं। Caller के नाम पर क्लिक करें तो उसका पेज खुलता है। कॉलम के नाम पर माउस रखें तो पता चलता है वह क्या गिनता है; क्लिक करें तो उसी से क्रम बदलता है।" },
      ]),
      sec("The columns", "कॉलम", [
        { en: "In hand now: In hand = contacts the caller holds, call backs included. Not called yet = held but not rung since they got them. Oldest waiting = how long the oldest of those has waited (amber after 2 hours). Call backs = booked call backs they hold; Overdue = their time has passed.",
          hi: "In hand now: In hand = caller के पास के contacts, call back समेत। Not called yet = पास हैं पर मिलने के बाद call नहीं किया। Oldest waiting = उनमें सबसे पुराना कितनी देर से रुका है (2 घंटे से ज़्यादा पर पीला)। Call backs = उसके पास के बुक किए call back; Overdue = जिनका समय निकल गया।" },
        { en: "Calls in period: Given = contacts handed to the caller (counted only from the day the hand-out log started, so older days show 0). Contacts called = different people rung. Calls = every result saved. No answer, Busy, Call back, Not interested, Wrong number, Do not call, Leads made and Already a lead add up to Calls.",
          hi: "Calls in period: Given = caller को दिए गए contacts (hand-out log शुरू होने के दिन से ही गिने जाते हैं, उससे पुराने दिनों में 0 दिखेगा)। Contacts called = कितने अलग लोगों को call किया। Calls = हर save किया गया result। No answer, Busy, Call back, Not interested, Wrong number, Do not call, Leads made और Already a lead मिलकर Calls के बराबर होते हैं।" },
        { en: "Leads made = Interested taps that made a new lead. Already a lead = Interested taps on a number that was already a lead or customer: no new lead was made, so it is not counted as one.",
          hi: "Leads made = Interested जिनसे नई lead बनी। Already a lead = ऐसे नंबर पर Interested जो पहले से lead या customer था: कोई नई lead नहीं बनी, इसलिए उसे lead नहीं गिना जाता।" },
        { en: "Call backs missed = booked call backs not made in time. Saved without calling = results saved without tapping Call first. Last call = the latest call (amber when nobody has called for over 30 minutes during calling hours, or No calls). Leads per 100 calls = the one ratio.",
          hi: "Call backs missed = बुक किए call back जो समय पर नहीं हुए। Saved without calling = Call दबाए बिना save किए गए result। Last call = आखिरी call (calling hours में 30 मिनट से ज़्यादा कोई call न हो, या No calls, तो पीला)। Leads per 100 calls = हर 100 calls पर कितनी leads।" },
        { en: "Those leads today: Open, Won (green), Won ₹ and Lost (red, junk included) split Leads made by the lead's status now. A lead counts for the caller who made it, whoever owns it now.",
          hi: "Those leads today: Open, Won (हरा), Won ₹ और Lost (लाल, junk समेत) Leads made को lead की आज की status से बाँटते हैं। Lead उसी caller की गिनी जाती है जिसने बनाई, अभी वह किसी के भी पास हो।" },
      ]),
      sec("What to do", "क्या करें", [
        { en: "Last call is amber: the caller has gone quiet. Call them, or open their page to see when the calls stopped.",
          hi: "Last call पीला है: caller ने call करना बंद कर दिया है। उन्हें फ़ोन करें, या उनका पेज खोलकर देखें कि calls कब रुकीं।" },
        { en: "Saved without calling is high: results are being saved without ringing. Open the number, read the rows and the notes, and talk to the caller.",
          hi: "Saved without calling ज़्यादा है: बिना call किए result save हो रहे हैं। संख्या खोलें, पंक्तियाँ और notes पढ़ें, और caller से बात करें।" },
        { en: "Overdue call backs or a long Oldest waiting: open the number, tick the contacts and Pull back or Give to… someone free.",
          hi: "Overdue call backs या लंबा Oldest waiting: संख्या खोलें, contacts पर tick करें और Pull back करें या Give to… से किसी खाली caller को दें।" },
        { en: "Many Already a lead taps: the sheet has numbers you already know. Check the list's import facts on its own page.",
          hi: "बहुत सारे Already a lead: sheet में ऐसे नंबर हैं जो पहले से आपके पास हैं। list के अपने पेज पर उसकी import जानकारी देखें।" },
        { en: "Export downloads every column, plus Reached, Call backs booked and kept, and the average seconds from dial to result. Only list managers can export.",
          hi: "Export हर कॉलम डाउनलोड करता है, साथ में Reached, बुक और पूरे हुए call back, और dial से result तक के औसत सेकंड। सिर्फ़ list manager export कर सकते हैं।" },
      ]),
    ],
  },
  salesCallingRows: {
    titleHi: "Calling report की पंक्तियाँ कैसे पढ़ें",
    titleEn: "How to read the rows behind a number",
    sections: [
      sec("What you see", "क्या दिखता है", [
        { en: "The rows behind the number you clicked. A call row is one call (newest first); a contact row is one contact (the one waiting longest first).",
          hi: "जिस संख्या पर क्लिक किया, उसके पीछे की पंक्तियाँ। Call वाली पंक्ति एक call है (नई पहले); contact वाली पंक्ति एक contact है (सबसे देर से रुका पहले)।" },
        { en: "The chips above the table count each result or status; click one to see only those rows, click it again for all.",
          hi: "टेबल के ऊपर के chips हर result या status गिनते हैं; किसी पर क्लिक करें तो सिर्फ़ वही पंक्तियाँ, दोबारा क्लिक करें तो सब।" },
        { en: "Mobile numbers and names show only to a manager of the list. A caller sees names only on their own calls of today.",
          hi: "Mobile नंबर और नाम सिर्फ़ list के manager को दिखते हैं। Caller को सिर्फ़ आज की अपनी calls पर नाम दिखते हैं।" },
      ]),
      sec("How to read the colours", "रंग कैसे पढ़ें", [
        { en: "Each row has a coloured chip and a coloured left edge. Green = the lead is won. Red = lost or junk. Indigo = became a lead, still open. Amber = call back; dark amber = the call back is overdue. Grey = no answer, busy, not interested, or in hand not called. Red outline = wrong number or do not call.",
          hi: "हर पंक्ति पर एक रंगीन chip और बाईं ओर रंगीन किनारा है। हरा = lead won। लाल = lost या junk। नीला (indigo) = lead बनी, अभी open। पीला = call back; गहरा पीला = call back का समय निकल गया। धूसर = no answer, busy, not interested, या पास है पर call नहीं हुई। लाल किनारे वाला chip = wrong number या do not call।" },
        { en: "On a lead the lead's status wins: an Interested call whose lead was won is green. “not dialled” beside the time = saved without tapping Call. Try no. 1 is the first call on that contact.",
          hi: "Lead वाली पंक्ति पर lead की status का रंग चलता है: Interested call जिसकी lead won हुई, वह हरी है। समय के पास “not dialled” = Call दबाए बिना save किया। Try no. 1 = उस contact पर पहली call।" },
      ]),
      sec("Buttons", "बटन", [
        { en: "First column: Call history (blue) shows every call on that contact with notes; Open lead opens the lead it became. Hover any button to see what it does.",
          hi: "पहला कॉलम: Call history (नीला) उस contact की हर call notes के साथ दिखाता है; Open lead उससे बनी lead खोलता है। किसी भी बटन पर माउस रखें, वह बताता है क्या होगा।" },
        { en: "On contacts in hand, a list manager can tick rows and Pull back (back to the pool) or Give to… another caller. The ticked contacts must be of one list; a paused or archived list cannot hand out.",
          hi: "जो contacts किसी के पास हैं, उन पर list manager tick करके Pull back (pool में वापस) या Give to… (किसी और caller को) कर सकता है। Tick किए contacts एक ही list के हों; paused या archived list से कुछ नहीं बँटता।" },
      ]),
    ],
  },
  salesCallingCaller: {
    titleHi: "एक caller का पेज कैसे पढ़ें",
    titleEn: "How to read a caller's page",
    sections: [
      sec("At the top", "ऊपर", [
        { en: "First call and Last call of these days, the lists they work on, then their line of the report: the same numbers and colours. Click a number to jump to its tab below.",
          hi: "इन दिनों की पहली और आखिरी call, वे किन lists पर काम करते हैं, फिर report में उनकी पंक्ति: वही संख्याएँ और रंग। किसी संख्या पर क्लिक करें तो नीचे उसका tab खुलता है।" },
        { en: "The hour strip counts calls per hour of calling hours for one day, or per day for longer periods. An empty, outlined block is an hour with no calls.",
          hi: "Hour strip एक दिन के लिए calling hours के हर घंटे की calls गिनती है, लंबे समय के लिए हर दिन की। खाली किनारे वाला खाना = उस घंटे कोई call नहीं।" },
      ]),
      sec("The tabs", "टैब", [
        { en: "Calls: every call, newest first. An amber line “no calls for 1 h 12 min” marks a gap of over 30 minutes during calling hours.",
          hi: "Calls: हर call, नई पहले। पीली पंक्ति “no calls for 1 h 12 min” बताती है कि calling hours में 30 मिनट से ज़्यादा कोई call नहीं हुई।" },
        { en: "In hand now: the contacts they hold; tick and Pull back or Give to… if they are stuck. Call backs: the ones waiting (overdue first), then the ones booked in these days, kept or missed. Leads: the leads they made and their status today.",
          hi: "In hand now: उनके पास के contacts; अटके हों तो tick करके Pull back या Give to… करें। Call backs: रुके हुए (overdue पहले), फिर इन दिनों में बुक हुए, पूरे हुए या छूटे। Leads: उनकी बनाई leads और उनकी आज की status।" },
      ]),
    ],
  },
};


// Shop floor (162–166): walk-ins, door count, footfall, price list, nightly summary.
const SHOP_GUIDES = {
  walkIns: {
    titleHi: "Walk-ins कैसे दर्ज करें",
    titleEn: "How to log walk-ins",
    steps: [
      { hi: "हर आने वाले ग्राहक के लिए 'Log walk-in' दबाएं: मोबाइल (10 अंक), नाम, PIN, showroom, वह किस category में आया, model और budget।",
        en: "Press 'Log walk-in' for every customer who comes in: mobile (10 digits), name, PIN, showroom, the categories they looked at, the model and budget." },
      { hi: "चार में से एक नतीजा चुनें: Purchased (bill की रकम ज़रूरी), Considering (lead बनती है), Follow-up booked (lead + follow-up की तारीख), Just browsing (सिर्फ़ गिना जाता है)।",
        en: "Pick one of four outcomes: Purchased (the bill amount is required), Considering (a lead is made), Follow-up booked (a lead plus a follow-up date), Just browsing (only counted)." },
      { hi: "मोबाइल भरते ही अगर यह ग्राहक पहले आ चुका है तो ऊपर पट्टी में उसकी पिछली visit और खुली lead दिखती है; उसी lead से जोड़ें ताकि दूसरी lead न बने।",
        en: "As soon as the mobile is typed, a returning customer shows a strip with their last visit and open lead; link to that lead so no second lead is made." },
      { hi: "आज की अपनी walk-in आप बदल सकते हैं। जिस walk-in से lead या bill बन चुका हो उसका नतीजा नहीं बदलता — उसे Void करके फिर से दर्ज करें। Showroom manager 'Door count' में दिन भर में दरवाज़े से आए लोगों की गिनती भरता है।",
        en: "You can change your own walk-ins today. A walk-in that already made a lead or a bill keeps its outcome — void it and log it again. The showroom manager enters the day's door count with 'Door count'." },
    ],
  },
  footfall: {
    titleHi: "Footfall report कैसे पढ़ें",
    titleEn: "How to read the Footfall report",
    steps: [
      { hi: "हर showroom की एक पंक्ति, region के नीचे जोड़ के साथ। Footfall = door count भरा हो तो वह, नहीं तो दर्ज walk-ins। Captured % = दर्ज walk-ins ÷ door count (door count न हो तो —)। Conversion % = bills ÷ footfall।",
        en: "One line per showroom, with a total under each region. Footfall = the door count when entered, else the walk-ins logged. Captured % = walk-ins logged ÷ door count (— with no door count). Conversion % = bills ÷ footfall." },
      { hi: "▲▼ पिछले हफ़्ते के उसी दिन (या उतने ही दिन पहले) से तुलना है। नीचे 14 दिन का रुझान, showroom × घंटे की तालिका और हर salesperson की पंक्ति है।",
        en: "▲▼ compares with the same weekday last week (or the same number of days before). Below are the 14-day trend, the showroom × hour grid and one line per salesperson." },
      { hi: "हर संख्या एक link है — क्लिक करने पर ठीक वही walk-ins खुलती हैं जो गिनी गईं। तारीखें और फ़िल्टर पेज के address में रहते हैं।",
        en: "Every number is a link to exactly the walk-ins it counted. The address bar holds the dates and filters, so a copied link opens the same report." },
    ],
  },
  footfallRows: {
    titleHi: "Walk-ins की सूची",
    titleEn: "The walk-ins behind a number",
    steps: [
      { hi: "रिपोर्ट की एक संख्या के पीछे की walk-ins, सबसे नई पहले। ऊपर की गिनती रिपोर्ट के खाने के बराबर होती है।",
        en: "The walk-ins behind one number of the report, newest first. The count at the top equals the report's cell." },
      { hi: "Lead वाली walk-in पर lead खोलने का link है।", en: "A walk-in that made a lead links to it." },
    ],
  },
  dailySummary: {
    titleHi: "रोज़ का सारांश",
    titleEn: "The daily summary",
    steps: [
      { hi: "दिन चुनें: showrooms के आंकड़े, channel के हिसाब से नई leads, SLA से बाहर शिकायतें और खत्म हुए models — WhatsApp के लिए तैयार text में।",
        en: "Pick a day: the showroom figures, new leads by channel, complaints past SLA and models out of stock — as text ready for WhatsApp." },
      { hi: "Copy से text copy होता है; 'Share on WhatsApp' WhatsApp खोलता है जहाँ आप ग्रुप या व्यक्ति चुनते हैं। Admin के लिए रात का सारांश तय समय पर बनकर bell में आता है (समय admin इसी page के नीचे 'Send it every evening' में बदलते हैं)।",
        en: "Copy copies the text; 'Share on WhatsApp' opens WhatsApp where you pick the group or person. For admins the nightly summary is written at the set time and arrives in the bell (an admin sets the time at the bottom of this page, under 'Send it every evening')." },
    ],
  },
  priceChanges: {
    titleHi: "दाम में बदलाव",
    titleEn: "Price changes",
    steps: [
      { hi: "हर upload या हाथ से किए बदलाव में जो price, MRP या incentive बदला, वह यहाँ है — सबसे नया पहले। Drops / Increases / New से छाँटें। New = upload या save से बना नया model (एक row); पहले से मौजूद model पर पहली बार MRP या incentive 'Set' है और All में दिखता है।",
        en: "Every price, MRP or incentive that an upload or a hand edit changed, newest first. Filter by Drops / Increases / New. New = a model that upload or save created (one row); a first MRP or incentive on a model that already existed is 'Set' and shows under All." },
      { hi: "खाली cell वाला दाम नहीं बदलता, इसलिए वह यहाँ नहीं आता।", en: "A blank cell in the sheet keeps the old price, so it never shows here." },
    ],
  },
};

export const HELP_GUIDES = {
  ...SHOP_GUIDES,
  ...CALLING_REPORT_GUIDES,
  callingLists: {
    titleHi: "Calling lists कैसे चलाएँ",
    titleEn: "How to run calling lists",
    sections: [
      {
        headingHi: "यह पेज किसलिए है",
        headingEn: "What this page is for",
        steps: [
          { hi: "हर खरीदी गई sheet की एक line। Contacts callers को थोड़े-थोड़े करके मिलते हैं; सिर्फ़ 'Interested' वाला contact ही lead बनता है।", en: "One line per bought sheet. Callers get its contacts a few at a time; a contact becomes a lead only when they say Interested." },
          { hi: "Callers सिर्फ़ phone app पर, Calling में काम करते हैं और सिर्फ़ वही नंबर देखते हैं जो अभी उनके पास हैं। यह पेज manager के लिए है।", en: "Callers work only on the phone app, under Calling, and see only the numbers they hold right now. This page is for managers." },
          { hi: "किसी line पर क्लिक करें: list का पेज खुलता है (Overview, Contacts, Callers, Settings)।", en: "Click a line to open the list's page (Overview, Contacts, Callers, Settings)." },
        ],
      },
      {
        headingHi: "बटन और कॉलम",
        headingEn: "Buttons and columns",
        steps: [
          { hi: "New list: sheet डालें, फिर चुनें कौन call करेगा। Status से lists छाँटें।", en: "New list: upload a sheet, then choose who calls. Status filters the lists." },
          { hi: "In pool = अभी किसी के पास नहीं। With callers = callers के पास। Callbacks = बुक किए call back। Closed = बंद (not interested, wrong number, कोई जवाब नहीं…)। Turned lead = lead बन गए।", en: "In pool = with nobody yet. With callers = held by callers. Callbacks = booked call-backs. Closed = finished (not interested, wrong number, no response…). Turned lead = became leads." },
          { hi: "पहले कॉलम के बटन: Pause (पीला) नया बाँटना रोकता है, Resume फिर शुरू करता है; Archive (लाल) list खत्म करता है। हर बटन पर माउस रखें, वह बताता है क्या होगा।", en: "Buttons in the first column: Pause (amber) stops handing out, Resume starts it again; Archive (red) ends the list. Hover any button to see what it does." },
          { hi: "'Contacts used up' = बाँटने को कुछ नहीं बचा; नई sheet डालें।", en: "'Contacts used up' means nothing is left to hand out: time for a new sheet." },
        ],
      },
      {
        headingHi: "आम काम",
        headingEn: "Common cases",
        steps: [
          { hi: "Pause या Archive? Pause में contacts callers के पास रहते हैं और वे call कर सकते हैं, बस नए नहीं मिलते; Resume से फिर शुरू। Archive में callers के पास के contacts pool में लौट जाते हैं और कुछ नहीं बँटता; आँकड़े reports में रहते हैं।", en: "Pause or Archive? Pause keeps contacts with callers (they can still call them) and stops new hand-outs; Resume restarts. Archive returns what callers hold to the pool and hands out nothing more; the figures stay in reports." },
          { hi: "गलत sheet डाल दी? अगर अभी किसी ने call नहीं किया तो list खोलकर Delete list (सिर्फ़ admin)। Call हो चुके हों तो Archive करें।", en: "Uploaded the wrong sheet? If nobody has called yet, open the list and Delete list (admins only). Once calls are made, Archive it." },
          { hi: "Calling hours (default सुबह 9 से रात 9) के बाहर कुछ नहीं बँटता।", en: "Outside calling hours (default 9am to 9pm) nothing is handed out." },
          { hi: "रिपोर्ट Reports → Calling में है।", en: "The report is under Reports → Calling." },
        ],
      },
    ],
  },
  callingListOverview: {
    titleHi: "Overview कैसे पढ़ें",
    titleEn: "How to read the Overview",
    sections: [
      {
        headingHi: "क्या दिखता है",
        headingEn: "What you see",
        steps: [
          { hi: "'What came out of it': Contacts → Called → Reached → Turned lead → Won। हर % ऊपर वाले step का है। Reached = interested + not interested + call back + do not call।", en: "'What came out of it': Contacts → Called → Reached → Turned lead → Won. Each % is of the step above. Reached = interested + not interested + call back + do not call." },
          { hi: "'See every call' इस list की हर call खोलता है। आँकड़ों के लिए Sales reports की access चाहिए।", en: "'See every call' opens every call on this list. The figures need Sales reports access." },
          { hi: "Money (सिर्फ़ admin): लागत, प्रति lead लागत, जीती रकम, और ₹1 पर कितना वापस आया।", en: "Money (admins only): cost, cost per lead, won value, and what came back per ₹1 spent." },
          { hi: "Today: आज हर caller की calls, leads, और अभी उसके पास कितने। Pool: list का हर contact अभी कहाँ है।", en: "Today: each caller's calls, leads and how many they hold now. Pool: where every contact of the list is right now." },
        ],
      },
      {
        headingHi: "ऊपर के बटन",
        headingEn: "Top bar buttons",
        steps: [
          { hi: "Add contacts: इसी list में एक और sheet; जो नंबर पहले से हैं वे छूट जाते हैं।", en: "Add contacts: another sheet into this list; numbers already in it are skipped." },
          { hi: "Pause / Resume: नया बाँटना रोकें या फिर शुरू करें। जो callers के पास है, वह उनके पास रहता है।", en: "Pause / Resume: stop or restart handing out. What callers hold stays with them." },
          { hi: "Archive: list खत्म; callers के पास के contacts pool में लौटते हैं, आँकड़े रहते हैं। Delete list (सिर्फ़ admin): तभी जब किसी ने call नहीं किया।", en: "Archive: ends the list; what callers hold goes back to the pool, figures stay. Delete list (admins only): only before anyone has called." },
          { hi: "Give out: pool से किसी एक व्यक्ति को अभी N contacts दें।", en: "Give out: give one person N contacts from the pool now." },
        ],
      },
    ],
  },
  callingListContacts: {
    titleHi: "Contacts tab कैसे इस्तेमाल करें",
    titleEn: "How to use the Contacts tab",
    sections: [
      {
        headingHi: "क्या दिखता है",
        headingEn: "What you see",
        steps: [
          { hi: "इस list का हर contact: नाम, mobile, status (In pool, With caller, Callback, Lead, Closed), किसके पास, कितनी बार try हुआ, आखिरी result।", en: "Every contact on this list: name, mobile, status (In pool, With caller, Callback, Lead, Closed), who holds it, tries, last result." },
          { hi: "ऊपर के filters: status, caller, आखिरी result, 'Held over 2 days' (2 दिन से पड़े) और 'Missed callbacks' (छूटे call back)।", en: "Filters at the top: status, caller, last result, 'Held over 2 days' and 'Missed callbacks'." },
          { hi: "पहले कॉलम में: पेंसिल (Edit) contact ठीक करता है; घड़ी (Call history) हर call दिखाती है। Line पर क्लिक भी history खोलता है।", en: "First column: the pencil (Edit) fixes a contact; the clock (Call history) shows every call. Clicking a line opens the history too." },
        ],
      },
      {
        headingHi: "बटन",
        headingEn: "Buttons",
        steps: [
          { hi: "Add contact: एक contact हाथ से जोड़ें।", en: "Add contact: type in one contact by hand." },
          { hi: "Lines पर tick करें (एक बार में 500 तक), फिर: Give to… किसी को दें; Pull back callers से वापस pool में; Recycle बंद हुए (no response, not interested) फिर pool में, tries शून्य; Remove हमेशा के लिए बंद।", en: "Tick lines (up to 500 at once), then: Give to… hands them to someone; Pull back takes them from callers to the pool; Recycle puts closed ones (no response, not interested) back with tries reset; Remove closes them for good." },
          { hi: "Lead बन चुका contact यहाँ edit नहीं होता; उसे Leads में बदलें।", en: "A contact that became a lead is not edited here; change it in Leads." },
        ],
      },
      {
        headingHi: "आम काम",
        headingEn: "Common cases",
        steps: [
          { hi: "गलत नंबर: Edit से सही नंबर डालें। या caller call पर 'Wrong number' चुने, contact बंद हो जाता है।", en: "Wrong number: put the right one in with Edit. Or the caller picks 'Wrong number' on the call and the contact closes." },
          { hi: "कोई contacts पर बैठा है: 'Held over 2 days' चुनें, tick करें, Pull back या Give to…।", en: "Someone is sitting on contacts: pick 'Held over 2 days', tick them, then Pull back or Give to…." },
          { hi: "यहाँ से export नहीं होता: खरीदा डेटा CRM से बाहर नहीं जाता।", en: "There is no export here: bought data does not leave the CRM." },
        ],
      },
    ],
  },
  callingListCallers: {
    titleHi: "Callers tab कैसे इस्तेमाल करें",
    titleEn: "How to use the Callers tab",
    sections: [
      {
        headingHi: "क्या दिखता है",
        headingEn: "What you see",
        steps: [
          { hi: "इस list पर काम करने वाला हर व्यक्ति: एक बार में कितने रखता है, अभी कितने हैं, callbacks, आज की calls, कितने lead बने, Paused।", en: "Everyone working this list: how many they hold at a time, how many now, callbacks, calls today, leads, Paused." },
          { hi: "पहले कॉलम के बटन: + (नीला) अभी और दें; ↺ (पीला) उसके पास का सब pool में वापस; − (लाल) list से हटाएँ। माउस रखें तो बटन बताता है क्या होगा।", en: "First column: + (blue) gives more now; ↺ (amber) pulls back what they hold, or gives their numbers to another caller; − (red) takes them off the list. Hover a button to see what it does." },
          { hi: "नंबर उसी caller का रहता है जिसने उस पर result save किया। No answer, Busy, बिना समय का Call back और छूटा callback उसी के पास gap के बाद लौटते हैं, किसी और को नहीं मिलते। 'Waiting retries' = ऐसे नंबर जो अभी pool में उसकी बारी का इंतज़ार कर रहे हैं; ये 'Holds at a time' में नहीं गिने जाते। संख्या पर click करें तो वही contacts दिखते हैं।", en: "A number belongs to the caller who saved a result on it. No answer, Busy, Call back with no time and a missed callback come back to that caller after the gap, never to anyone else. 'Waiting retries' = such numbers waiting in the pool for them; they do not count against 'Holds at a time'. Click the number to see exactly those contacts." },
          { hi: "'Holds at a time' में किसी एक caller का अलग batch लिखें; खाली = list वाला। Paused चालू = उसे नए नहीं मिलते, जो है वह रहता है।", en: "'Holds at a time' sets one caller's own batch; empty = the list's. Paused on = no new ones for them; they keep what they hold." },
          { hi: "Add caller: किसी को list पर डालें। Automatic top-up चालू हो तो उसे batch अपने आप मिलता है।", en: "Add caller: puts a person on the list. With automatic top-up on, batches reach them by themselves." },
        ],
      },
      {
        headingHi: "आम काम",
        headingEn: "Common cases",
        steps: [
          { hi: "Caller का batch खत्म: Manual list में + (Give) से और दें। Automatic में, उस list का batch 0 होते ही calling hours में अगला अपने आप आता है।", en: "A caller finished their batch: on a manual list, give more with + (Give). On automatic, the next batch arrives by itself once their batch for that list hits 0, during calling hours." },
          { hi: "कोई छुट्टी पर है: उसके नंबर उसका इंतज़ार करते हैं, अपने आप किसी और को नहीं जाते। अभी call करवाने हों तो ↺ में 'Give to another caller' (नंबर उसी के हो जाते हैं) या 'Free for anyone' चुनें। − Remove करने पर भी उसके सारे नंबर सबके लिए खुल जाते हैं।", en: "Someone is on leave: their numbers wait for them; nothing moves by itself. To have them called now, use ↺ and pick 'Give to another caller' (the numbers become theirs) or 'Free for anyone'. − Remove also frees all their numbers for anyone." },
          { hi: "Calling hours (default सुबह 9 से रात 9) के बाहर कुछ नहीं बँटता। Callers phone पर सिर्फ़ अपने पास वाले नंबर देखते हैं।", en: "Outside calling hours (default 9am to 9pm) nothing is handed out. On the phone, callers see only what they hold." },
        ],
      },
    ],
  },
  callingListSettings: {
    titleHi: "Settings कैसे भरें",
    titleEn: "How to fill in Settings",
    sections: [
      {
        headingHi: "Details",
        headingEn: "Details",
        steps: [
          { hi: "List का नाम, कहाँ से खरीदी, कब, लागत (सिर्फ़ admin), product। Script phone पर caller को दिखती है।", en: "List name, who sold it, when, cost (admins only), product. The script is shown to the caller on the phone." },
        ],
      },
      {
        headingHi: "Handing out",
        headingEn: "Handing out",
        steps: [
          { hi: "Automatic top-up चालू: caller का इस list का batch 0 होते ही अगला batch अपने आप आता है (calling hours में)। बंद: आप Give से देते हैं।", en: "Automatic top-up on: when a caller's batch for this list hits 0, the next one arrives by itself (during calling hours). Off: you hand out with Give." },
          { hi: "Each caller holds: एक batch में कितने। 10–20 ठीक है। 50 से ज़्यादा रखने पर पहले खोलने वाले callers list का बड़ा हिस्सा ले लेते हैं।", en: "Each caller holds: how many in one batch. 10–20 is usual. Over 50, the first callers to open Calling can take most of the list." },
          { hi: "Tries per contact: इतनी बार जवाब न मिले तो 'no response' से बंद। Gap between tries: दो tries के बीच कितने घंटे।", en: "Tries per contact: after this many tries with no answer, it closes as no response. Gap between tries: hours between two tries." },
          { hi: "बदलाव Save changes दबाने पर लागू होते हैं। Pause, Archive और Delete list ऊपर की पट्टी में हैं।", en: "Changes apply when you press Save changes. Pause, Archive and Delete list are in the top bar." },
        ],
      },
    ],
  },
  callingListUpload: {
    titleHi: "Sheet कैसे डालें",
    titleEn: "How to upload a sheet",
    sections: [
      {
        headingHi: "Sheet",
        headingEn: "The sheet",
        steps: [
          { hi: ".xlsx या .csv, 50,000 rows तक, कोई भी layout। सिर्फ़ Mobile ज़रूरी है। पहली row में कॉलम के नाम (heading) रखें।", en: ".xlsx or .csv, up to 50,000 rows, any layout. Only Mobile is required. Keep a heading row at the top." },
          { hi: "Heading row नहीं है? पहली row contact जैसी दिखे तो हम बताते हैं; 'First row is a contact' चालू रखें, कॉलम Column 1, Column 2… कहलाएँगे।", en: "No heading row? If the first row looks like a contact we say so; keep 'First row is a contact' on and the columns are called Column 1, Column 2, …." },
          { hi: "हर कॉलम के नीचे चुनें उसमें क्या है (Name, Mobile, City…)। बाकी 'Keep as extra' बनकर caller को दिखते हैं।", en: "Under each column, choose what is in it (Name, Mobile, City…). Anything else is kept as extra lines for the caller." },
        ],
      },
      {
        headingHi: "Preview और Import",
        headingEn: "Preview and Import",
        steps: [
          { hi: "Preview कुछ नहीं जोड़ता: बताता है कितने जुड़ेंगे और कितने छूटेंगे — sheet में दोहराए, गलत नंबर, पहले से pool में, lead, customer या do-not-call।", en: "Preview adds nothing: it shows how many will be added and how many are skipped — repeated in the sheet, bad number, already in the pool, a lead, a customer or do-not-call." },
          { hi: "'Download skipped rows' छूटे rows कारण के साथ देता है, बेचने वाले को भेजने के लिए।", en: "'Download skipped rows' gives the skipped rows with the reason, to send back to the seller." },
          { hi: "Import नए contacts जोड़ता है। बीच में रुके तो फिर Import दबाएँ; कुछ दो बार नहीं जुड़ता।", en: "Import adds the new contacts. If it stops halfway, press Import again; nothing is added twice." },
          { hi: "आखिर में Callers: किसी को अभी N दें, या Automatic चालू करें ताकि हर caller के पास batch रहे (10–20 ठीक है)।", en: "Last, Callers: give someone N now, or switch on Automatic so each caller holds a batch (10–20 is usual)." },
        ],
      },
    ],
  },
  doNotCall: {
    titleHi: "Do not call list कैसे इस्तेमाल करें",
    titleEn: "How to use the Do not call list",
    sections: [
      {
        headingHi: "क्या दिखता है",
        headingEn: "What you see",
        steps: [
          { hi: "कंपनी की अपनी list। 'Do not call' नंबर कभी नहीं बँटता; 'Call with caution' बँटता है पर caller को चेतावनी दिखती है।", en: "The company's own list. A 'Do not call' number is never handed out; a 'Call with caution' one is, with a warning for the caller." },
          { hi: "Where it appears: वह नंबर किस lead, customer या calling list में है। Live = अभी लगे mark, History = हटाए गए भी।", en: "Where it appears: the lead, customer or calling list with that number. Live = marks in force, History = cleared ones too." },
        ],
      },
      {
        headingHi: "बटन",
        headingEn: "Buttons",
        steps: [
          { hi: "Add number: नंबर पर mark लगाएँ, कारण के साथ। Do-not-call लगाते ही वह नंबर हर list में बंद हो जाता है।", en: "Add number: mark a number, with a note. A do-not-call mark closes that number in every list at once." },
          { hi: "Caller भी call पर 'Do not call' चुनकर mark लगा सकता है।", en: "A caller can also mark it by picking 'Do not call' on the call." },
          { hi: "पहले कॉलम का ✕ (सिर्फ़ Owner/Admin): mark हटाएँ, कारण लिखकर। नंबर फिर बँट सकता है; बंद हुआ contact अपने आप नहीं खुलता — उसे list में Recycle करें।", en: "The ✕ in the first column (Owner/Admin only): clears the mark, with a reason. The number can be handed out again; a contact closed as do-not-call does not reopen — Recycle it on its list." },
        ],
      },
    ],
  },
  tasks: {
    titleHi: "टास्क कैसे इस्तेमाल करें",
    titleEn: "How to use Tasks",
    sections: [
      {
        headingHi: "अपने लिए (Personal board)",
        headingEn: "For yourself (Personal board)",
        steps: [
          {
            hi: "अपना Personal workspace इस्तेमाल करें (ऊपर-बाएं workspace switcher से) — इसे सिर्फ आप देख सकते हैं, admin भी नहीं।",
            en: "Use your Personal workspace (top-left workspace switcher) — only you can see it, not even an admin.",
          },
          {
            hi: "किसी कॉलम में 'Add task' पर क्लिक करें; personal board के टास्क अपने आप आपको assign हो जाते हैं।",
            en: "Click 'Add task' in a column; tasks on a personal board are auto-assigned to you.",
          },
          {
            hi: "टास्क के अंदर checklist जोड़ें — सभी आइटम पूरे होने पर टास्क अपने आप complete हो जाता है।",
            en: "Add a checklist inside a task — it auto-completes when every item is checked.",
          },
          {
            hi: "स्टेटस बदलने के लिए कार्ड को एक कॉलम से दूसरे में खींचें (drag)।",
            en: "Drag a card between columns to change its status.",
          },
        ],
      },
      {
        headingHi: "अपनी टीम के लिए (Shared / Project board)",
        headingEn: "For your team (Shared / Project board)",
        steps: [
          {
            hi: "Shared workspace बनाकर लोगों को invite करें (उन्हें invite accept करना होगा) — या Project workspace बनाएं जो किसी project की team से members अपने आप ले लेता है।",
            en: "Create a Shared workspace and invite people (they must accept the invite) — or a Project workspace, which pulls members from a project's team automatically.",
          },
          {
            hi: "shared/project टास्क में 'Assignee' फ़ील्ड से टास्क किसी साथी को दें।",
            en: "In a shared/project task, use the 'Assignee' field to give it to a teammate.",
          },
          {
            hi: "members जोड़ना/हटाना सिर्फ workspace का Owner ही कर सकता है।",
            en: "Only the workspace Owner can add or remove members.",
          },
        ],
      },
      {
        headingHi: "कौन क्या कर सकता है (Roles)",
        headingEn: "Who can do what (Roles)",
        steps: [
          {
            hi: "Owner / Manager: उस बोर्ड के किसी भी टास्क पर पूरा नियंत्रण — बनाना, एडिट, reassign, delete।",
            en: "Owner / Manager: full control over any task on that board — create, edit, reassign, delete.",
          },
          {
            hi: "Member: नए टास्क बना सकते हैं, और सिर्फ अपने बनाए टास्क पूरी तरह एडिट कर सकते हैं; सभी पर comment कर सकते हैं।",
            en: "Member: can create tasks and fully edit only the tasks they created; can comment on all.",
          },
          {
            hi: "Viewer: सिर्फ देख और comment कर सकते हैं।",
            en: "Viewer: can only view and comment.",
          },
          {
            hi: "किसी और के टास्क को assign/reassign करने के लिए Owner/Manager होना ज़रूरी है (या उस टास्क का creator होना)।",
            en: "Assigning/reassigning someone else's task needs Owner/Manager (or being that task's creator).",
          },
        ],
      },
      {
        headingHi: "कार्ड पर डेडलाइन चिप",
        headingEn: "Deadline chip on cards",
        steps: [
          { hi: "'Due 17:30 IST': आख़िरी समय। पीला हो जाए तो समय लगभग खत्म है।", en: "'Due 17:30 IST': the deadline. If it turns amber, time is almost up." },
          { hi: "'Late by 25m': आख़िरी समय निकल चुका है, इतनी देर हो गई।", en: "'Late by 25m': the deadline has passed by this much." },
          { hi: "'On hold: ...': टाइमर रुका है, साथ में कारण लिखा है। विवरण में 'Deadline' टैब में पूरा हाल देखें।", en: "'On hold: ...': the timer is paused, with the reason. Open the 'Deadline' tab in the task for the full story." },
        ],
      },
      {
        adminOnly: true,
        headingHi: "आप Admin हैं",
        headingEn: "You are an Admin",
        steps: [
          {
            hi: "आप अपनी company के किसी भी Shared/Project बोर्ड के किसी भी टास्क को — चाहे किसी ने भी बनाया हो — बना, एडिट, reassign, move और delete कर सकते हैं।",
            en: "You can create, edit, reassign, move and delete ANY task on any Shared/Project board in your company — no matter who created it.",
          },
          {
            hi: "किसी भी टास्क के 'Assignee' फ़ील्ड से उसे किसी भी user को assign करें।",
            en: "Use the 'Assignee' field on any task to assign it to any user.",
          },
          {
            hi: "फिर भी किसी का Personal workspace आप नहीं देख/छू सकते — वे हमेशा private रहते हैं।",
            en: "You still cannot see or touch anyone's Personal workspace — those are always private.",
          },
        ],
      },
    ],
  },
  leads: {
    titleHi: "लीड कैसे मैनेज करें",
    titleEn: "How to manage Leads",
    steps: [
      {
        hi: "Status / Assigned to / Product / Source फ़िल्टर और presets (My leads, Overdue, Unassigned) से लीड्स ढूँढें।",
        en: "Use the Status / Assigned to / Product / Source filters and the presets (My leads, Overdue, Unassigned) to find leads.",
      },
      {
        hi: "किसी लीड की पंक्ति (row) पर क्लिक करके उसका विवरण, custom fields और activity timeline देखें।",
        en: "Click a lead row to open its detail — core info, custom fields and activity timeline.",
      },
      {
        hi: "'Reassign' से लीड किसी और को दें (जैसे 'Reassign to Vivek') — कारण और remarks ज़रूरी हैं। सूची में कई लीड चुनकर एक साथ 'Reassign' करें। जिसने लीड आपको दी, उसे लौटाने के लिए 'Send back' दबाएं (जैसे 'Send back to Nitin')।",
        en: "Use 'Reassign' to give a lead to someone else (for example 'Reassign to Vivek') — a reason and remarks are required. Select several rows to 'Reassign' them together. To return a lead to whoever gave it to you, press 'Send back' (for example 'Send back to Nitin').",
      },
      {
        hi: "आप किसे देख सकते हैं और किसे दे सकते हैं, यह आपकी role तय करती है: 'Can see' = आप किनके records खोल सकते हैं, 'Can assign to' = आप किसे record दे सकते हैं। किसी को record देने से आप उसके records नहीं देख पाते। सूची में 'Away today' का निशान बताता है कि वह व्यक्ति आज पूरे दिन छुट्टी पर है या उसके office में छुट्टी है — उसे भी दे सकते हैं, पर वह आज काम नहीं करेगा।",
        en: "Your role decides what you see and who you can give work to: 'Can see' = whose records you can open, 'Can assign to' = who you can give a record to. Giving someone a record does not let you see theirs. 'Away today' beside a name means that person is on full-day leave or their office has a holiday — you can still pick them, but they will not work on it today.",
      },
    ],
  },
  partners: {
    titleHi: "पार्टनर और कमीशन कैसे मैनेज करें",
    titleEn: "How to manage Partners and commission",
    steps: [
      {
        hi: "Add partner से उन लोगों/फर्मों को जोड़ें जो आपको लीड भेजते हैं; चाहें तो उनका सामान्य कमीशन (% या तय रकम) भी भरें।",
        en: "Use Add partner for people or firms who send you leads. You can set their usual commission (a percent or a fixed amount).",
      },
      {
        hi: "लीड बनाते समय पार्टनर चुनें। लीड convert होने पर कमीशन Commissions टैब में 'Earned' दिखता है।",
        en: "Pick the partner on a lead. When the lead converts, the commission shows as 'Earned' in the Commissions tab.",
      },
      {
        hi: "Earned पंक्तियाँ चुनकर 'Ready to pay' करें, फिर भुगतान के बाद 'Mark paid' से तारीख और रेफरेंस (UTR / चेक नंबर) लिखें।",
        en: "Select Earned rows and press 'Ready to pay'. After you pay, press 'Mark paid' and enter the date and reference (UTR / cheque no.).",
      },
    ],
  },
  followups: {
    titleHi: "फॉलो-अप कैसे इस्तेमाल करें",
    titleEn: "How to use Follow-ups",
    steps: [
      {
        hi: "फॉलो-अप लीड्स के साथ तय की गई अगली बातचीत (touchpoints) होती है।",
        en: "Follow-ups are your scheduled next touchpoints with leads.",
      },
      {
        hi: "Today / Overdue / Upcoming टैब से देखें कि आज क्या करना है, क्या देर हो चुका है, और आगे क्या आ रहा है।",
        en: "Use the Today / Overdue / Upcoming tabs to see what is due now, what is late, and what is next.",
      },
      {
        hi: "बातचीत होने पर Log करें (remarks ज़रूरी हैं); नहीं हो पाई तो कारण के साथ Skip करें।",
        en: "Log a follow-up once it happens (remarks are required); Skip it with a reason if it didn't.",
      },
    ],
  },
  ...SALES_REPORT_GUIDES,
  ...SUPPORT_REPORT_GUIDES,
  tickets: {
    titleHi: "शिकायतें (Tickets) कैसे संभालें",
    titleEn: "How to handle complaints (Tickets)",
    steps: [
      {
        hi: "ऊपर के टैब से अपनी सूची चुनें — My queue (मुझे सौंपी गई), My team, Unassigned, Overdue (समय सीमा पार), Escalated, On hold, Closed, All। Status / Priority / Category / Channel / Product / Assigned to / Office फ़िल्टर और तारीख सीमा से और छाँटें। 'Logged by me' में वे सब शिकायतें हैं जो आपने दर्ज कीं — अभी किसके पास हैं और किस हाल में, चाहे वे आपके पास न हों।",
        en: "Pick a list from the tabs — My queue (assigned to me), My team, Unassigned, Overdue (past due), Escalated, On hold, Closed, All. Narrow further with the Status / Priority / Category / Channel / Product / Assigned to / Office filters and the date range. 'Logged by me' lists every complaint you logged — who has it now and where it stands — even after it left you.",
      },
      {
        hi: "'New ticket' में ग्राहक का मोबाइल या नाम टाइप करें — मौजूदा ग्राहक चुनें या '+ New customer' से तुरंत बनाएं। विषय, category, priority (priority से due date तय होती है), channel, product, विवरण और फ़ोटो जोड़ें।",
        en: "In 'New ticket' type the customer's mobile or name — pick an existing customer or create one inline with '+ New customer'. Add the subject, category, priority (the priority sets the due date), channel, product, description and photos.",
      },
      {
        hi: "समय सीमा पार होने पर शिकायत हर सूची में लाल 'overdue' दिखती है और मैनेजर को Escalated में मिलती है। किसी वरिष्ठ को सीधे भेजने के लिए 'Escalate' दबाएं (remarks ज़रूरी) — शिकायत आपके पास ही रहती है, वरिष्ठ को सूचना जाती है।",
        en: "Past its due date a complaint shows a red 'overdue' on every list and appears in the manager's Escalated tab. To flag a senior directly press 'Escalate' (remarks required) — the complaint stays with you, the senior is notified.",
      },
      {
        hi: "'Reassign' से शिकायत किसी और को दें (जैसे 'Reassign to Vivek') — कारण और remarks ज़रूरी हैं और इतिहास में दर्ज होते हैं। सूची में कई शिकायतें चुनकर एक साथ 'Reassign' करें। जिसने शिकायत आपको दी, उसे लौटाने के लिए 'Send back' दबाएं (जैसे 'Send back to Nitin') — सिर्फ़ remarks लिखें।",
        en: "Use 'Reassign' to give a complaint to someone else (for example 'Reassign to Vivek') — a reason and remarks are required and go into its history. Select several rows in the list to 'Reassign' them together. To return it to whoever gave it to you, press 'Send back' (for example 'Send back to Nitin') — remarks only.",
      },
      {
        hi: "आप किसे देख सकते हैं और किसे दे सकते हैं, यह आपकी role तय करती है: 'Can see' = आप किनके records खोल सकते हैं, 'Can assign to' = आप किसे record दे सकते हैं। किसी को record देने से आप उसके records नहीं देख पाते। सूची में 'Away today' का निशान बताता है कि वह व्यक्ति आज पूरे दिन छुट्टी पर है या उसके office में छुट्टी है — उसे भी दे सकते हैं, पर वह आज काम नहीं करेगा।",
        en: "Your role decides what you see and who you can give work to: 'Can see' = whose records you can open, 'Can assign to' = who you can give a record to. Giving someone a record does not let you see theirs. 'Away today' beside a name means that person is on full-day leave or their office has a holiday — you can still pick them, but they will not work on it today.",
      },
      {
        hi: "शीर्षक के status ड्रॉपडाउन से जीवनचक्र चलाएं: Resolved के लिए resolution + remarks, Rejected के लिए remarks, Closed = ग्राहक ने पुष्टि की। बंद शिकायत को Reopen सिर्फ़ मैनेजर कर सकता है (remarks के साथ) — due date फिर से शुरू होती है।",
        en: "Drive the lifecycle from the status dropdown in the header: Resolved needs a resolution + remarks, Rejected needs remarks, Closed = the customer confirmed. Only a manager can Reopen a closed complaint (with remarks) — the due date restarts.",
      },
      {
        hi: "Customers पेज पर हर ग्राहक की प्रोफ़ाइल और उसकी सारी शिकायतें देखें; शिकायत के ग्राहक कार्ड से 'N previous complaints' पर क्लिक करके वहीं पहुँचें।",
        en: "The Customers page shows every customer's profile and all their complaints; click 'N previous complaints' on a complaint's customer card to get there.",
      },
    ],
  },
  today: {
    titleHi: "आज का पेज कैसे पढ़ें",
    titleEn: "How to read the Today page",
    sections: [
      {
        headingHi: "Mine और My team",
        headingEn: "Mine and My team",
        steps: [
          {
            hi: "'Mine' आपका अपना दिन है: ऊपर की पट्टी में शिफ़्ट, साइन-इन, Online today, Done today और Open tasks। 'Needs you now' (लाल) में वही काम हैं जिन पर अभी ध्यान चाहिए — पहले जिनका कारण बताना है, फिर Overdue, फिर Close to deadline।",
            en: "'Mine' is your own day: the strip shows your shift, sign-in, Online today, Done today and Open tasks. 'Needs you now' (red) lists what needs you first — delays waiting for your reason, then Overdue, then Close to deadline.",
          },
          {
            hi: "'My team' तभी दिखता है जब आपके नीचे लोग हों। ऊपर की टाइलें (In now, Not signed in, Late, On leave / on duty, Overdue tasks, Close to deadline, Waiting for your ruling) पर क्लिक करके नीचे की सूची छाँटें; दोबारा क्लिक करने पर हट जाता है। आपका अपना कार्ड 'You' नाम से सबसे ऊपर रहता है।",
            en: "'My team' appears only if you have people to manage. Click a tile (In now, Not signed in, Late, On leave / on duty, Overdue tasks, Close to deadline, Waiting for your ruling) to narrow the people below; click it again to clear. Your own card is pinned first, labelled 'You'.",
          },
          {
            hi: "हर संख्या पर क्लिक करें — उसके पीछे के टास्क की सूची खुलती है, हर टास्क का लिंक साथ में।",
            en: "Every number opens its list: click it to see the tasks behind it, each with a link to the task.",
          },
          {
            hi: "'Day' से पुरानी तारीख चुन सकते हैं। पुराने दिन के लिए साइन-इन, Given और Done उसी दिन के होते हैं; Open, Working on, Overdue जैसी अभी की गिनतियाँ सिर्फ़ आज के लिए दिखती हैं ('Live counts only for today')। 'Start tracking from' से पहले का कुछ भी दर्ज नहीं है।",
            en: "Use 'Day' to pick an earlier date. On a past day, sign-ins, Given and Done are for that day; live counts such as Open, Working on and Overdue show only for today ('Live counts only for today'). Nothing is recorded before the 'Start tracking from' date.",
          },
          {
            hi: "Online today = उस दिन ऐप कितनी देर खुला रहा। यह अनुमान है (हर 2 मिनट पर जाँच), काम के घंटे नहीं।",
            en: "Online today = how long the app was open that day. It is approximate (checked every 2 minutes), not hours worked.",
          },
        ],
      },
      {
        headingHi: "टास्क की गिनती",
        headingEn: "Task counts",
        steps: [
          { hi: "Given today: आज उस व्यक्ति को दिए गए टास्क। Done today: आज पूरे हुए (या उसने अपना हिस्सा पूरा किया)।", en: "Given today: tasks given to the person today. Done today: tasks finished today (or their part marked done)." },
          { hi: "Open: जो टास्क अभी पूरे नहीं हुए।", en: "Open: tasks not finished yet." },
          { hi: "Working on: खुला टास्क जिसे व्यक्ति ने Accept किया है या जिसका कम से कम एक step टिक है।", en: "Working on: an open task the person has accepted, or with at least one step ticked." },
          { hi: "Not started: खुला टास्क जिस पर अभी काम शुरू नहीं हुआ (Accept नहीं, कोई step टिक नहीं)।", en: "Not started: an open task with no work begun yet (not accepted, no step ticked)." },
          { hi: "Overdue: खुला टास्क जिसकी डेडलाइन निकल गई।", en: "Overdue: an open task past its deadline." },
          { hi: "Close to deadline: दिए गए समय का ज़्यादातर हिस्सा निकल चुका है; जल्दी न हुआ तो डेडलाइन निकल जाएगी।", en: "Close to deadline: most of the allowed time is used up. It will miss the deadline if not finished soon." },
          { hi: "On hold: टाइमर रुका हुआ है — कारण साथ में दिखता है।", en: "On hold: the timer is paused — the reason is shown with it." },
          { hi: "Waiting for reason: डेडलाइन निकल गई और व्यक्ति ने अभी कारण नहीं बताया।", en: "Waiting for reason: the deadline was missed and the person has not yet said why." },
          { hi: "Waiting for your ruling: व्यक्ति ने देरी का कारण बता दिया है और आपको तय करना है कि देरी माफ़ (excused) है या नहीं।", en: "Waiting for your ruling: the person gave a reason for the delay and you have to decide whether it is excused." },
        ],
      },
      {
        headingHi: "स्थिति (Status) का मतलब",
        headingEn: "What each status means",
        steps: [
          { hi: "Online: अभी ऐप खुला है और चल रहा है।", en: "Online: the app is open and active right now." },
          { hi: "Offline: आज साइन-इन हुए थे, पर अभी ऐप बंद है या कुछ देर से कोई गतिविधि नहीं।", en: "Offline: signed in today, but the app is closed or has been quiet for a while." },
          { hi: "Signed out: आपने खुद साइन-आउट किया।", en: "Signed out: the person signed out on purpose." },
          { hi: "Not signed in yet: काम का समय अभी शुरू नहीं हुआ या 'Count as late after' के मिनट चल रहे हैं, इसलिए अभी साइन-इन न होना ठीक है।", en: "Not signed in yet: work has not started yet, or the 'Count as late after' minutes are still running, so no sign-in is fine for now." },
          { hi: "Not signed in: काम का समय शुरू हो चुका है और व्यक्ति आज साइन-इन नहीं हुआ।", en: "Not signed in: work time has started and the person has not signed in today." },
          { hi: "On time / Late 12m: साइन-इन समय पर हुआ, या 'Count as late after' के मिनट के बाद इतनी देर से।", en: "On time / Late 12m: signed in on time, or this late after the 'Count as late after' minutes." },
          { hi: "On leave / first half / second half: मैनेजर ने पूरा दिन या आधा दिन छुट्टी दर्ज की है।", en: "On leave / first half / second half: a manager marked the whole day or half the day as leave." },
          { hi: "On duty: व्यक्ति ऑफिस से बाहर काम पर है। इसे उपस्थित (present) गिना जाता है।", en: "On duty: the person is working away from the office. It counts as present." },
          { hi: "Holiday: उस दिन कंपनी की छुट्टी है, किसी से साइन-इन की उम्मीद नहीं।", en: "Holiday: the company is closed that day, so nobody is expected to sign in." },
          { hi: "Not tracked: इस व्यक्ति के साइन-इन पर नज़र नहीं रखी जाती।", en: "Not tracked: this person's sign-ins are not watched." },
        ],
      },
      {
        headingHi: "Leave / on duty और Sign-ins",
        headingEn: "Leave / on duty and Sign-ins",
        steps: [
          {
            hi: "'Leave / on duty': मैनेजर किसी की किसी तारीख के लिए छुट्टी (On leave) या ऑफिस से बाहर काम (On duty) दर्ज करता है — पुरानी तारीख भी चलती है। 'For' में पूरा दिन, पहला आधा (सुबह) या दूसरा आधा (दोपहर) चुन सकते हैं; 'Type' में छुट्टी या ऑफिस से बाहर काम। यह सिर्फ़ वही कर सकता है जिसे उस व्यक्ति पर अधिकार है; गलती हो तो 'Remove mark' से हटाएं।",
            en: "'Leave / on duty': a manager records leave (On leave) or working away from office (On duty) for a person on a date, past dates included. Under 'For' pick full day, first half (morning) or second half (afternoon); under 'Type' pick leave or on duty. Only someone who manages that person can do it; use 'Remove mark' to undo a mistake.",
          },
          {
            hi: "'Sign-ins' (सिर्फ़ Admin): उस व्यक्ति के साइन-इन का इतिहास (कौन सा डिवाइस, कब) दिखता है। 'Sign out everywhere' दबाने पर वह हर जगह से साइन-आउट हो जाता है और दोबारा साइन-इन करना होगा — जैसे फ़ोन खो जाए तो।",
            en: "'Sign-ins' (Admin only): shows the person's sign-in history (which device, when). 'Sign out everywhere' signs them out everywhere so they must sign in again, for example if a phone is lost.",
          },
        ],
      },
    ],
  },
  taskTat: {
    titleHi: "टास्क की डेडलाइन कैसे समझें",
    titleEn: "How a task's deadline works",
    sections: [
      {
        headingHi: "डेडलाइन टाइमर क्या है",
        headingEn: "What the deadline timer is",
        steps: [
          { hi: "टास्क किसी को देने पर उसका टाइमर शुरू होता है। टाइमर सिर्फ़ उस व्यक्ति के शिफ़्ट के काम के घंटों में चलती है।", en: "When a task is given to someone, their timer starts. It runs only during that person's working hours on their shift." },
          { hi: "लंच/ब्रेक, साप्ताहिक छुट्टी, कंपनी की छुट्टियाँ और व्यक्ति की छुट्टी का समय नहीं गिना जाता।", en: "Breaks, weekends, company holidays and the person's leave are not counted." },
          { hi: "हर व्यक्ति का अपना टाइमर होता है, इसलिए एक टास्क में कई टाइमर हो सकते हैं।", en: "Each person has their own timer, so one task can have several timers." },
        ],
      },
      {
        headingHi: "टाइमलाइन के शब्द",
        headingEn: "Timeline words",
        steps: [
          { hi: "Assigned: टास्क इस व्यक्ति को कब मिला।", en: "Assigned: when the task was given to this person." },
          { hi: "Seen: व्यक्ति ने इसे पहली बार कब खोला।", en: "Seen: when the person first opened it." },
          { hi: "Accepted: व्यक्ति ने 'मैंने देख लिया, मैं करूँगा' कब बताया।", en: "Accepted: when the person confirmed 'I have seen this and will do it'." },
          { hi: "Due: यही आख़िरी समय है जब तक काम होना चाहिए।", en: "Due: the time by which the work should be done." },
          { hi: "Missed deadline: तय समय निकल गया और काम पूरा नहीं हुआ (या देर से हुआ)।", en: "Missed deadline: the due time passed before the work was finished." },
          { hi: "Running / Missed deadline / On hold / Done: टाइमर की मौजूदा स्थिति — चल रहा है / डेडलाइन निकल गई / रुका है / काम पूरा।", en: "Running / Missed deadline / On hold / Done: the current state of the timer: ticking, late, paused, or finished." },
        ],
      },
      {
        headingHi: "बटन और कौन इस्तेमाल कर सकता है",
        headingEn: "Buttons and who can use them",
        steps: [
          { hi: "Accept task: टास्क पाने वाला व्यक्ति बताता है कि उसने देख लिया।", en: "Accept task: the person who got the task says they have seen it." },
          { hi: "Put on hold: पाने वाला व्यक्ति कारण बताकर अपना टाइमर रोकता है (जैसे ग्राहक का जवाब आना बाकी)।", en: "Put on hold: the assignee pauses their own timer with a reason (for example, waiting on the client)." },
          { hi: "Resume: रोका हुआ टाइमर दोबारा चलाता है।", en: "Resume: starts a paused timer again." },
          { hi: "My part is done: जब टास्क में कई लोग हों और आपका हिस्सा पूरा हो गया, तो अपना टाइमर बंद करें।", en: "My part is done: when several people share a task and yours is finished, close your own timer." },
          { hi: "Explain delay: डेडलाइन निकलने पर पाने वाला व्यक्ति कारण लिखता है।", en: "Explain delay: after a task misses its deadline, the assignee writes why." },
          { hi: "Accept delay / Reject delay: बोर्ड का Owner/Manager या टास्क का बनाने वाला तय करता है कि देरी स्वीकार है या नहीं (इसे 'Manager's decision' कहते हैं)।", en: "Accept delay / Reject delay: the board Owner/Manager or the task creator decides whether the delay is acceptable (shown as 'Manager's decision')." },
          { hi: "Hold all / Resume all: Owner, Manager या टास्क बनाने वाला सबके टाइमर एक साथ रोक या चला सकता है।", en: "Hold all / Resume all: the Owner, a Manager or the task creator can pause or restart everyone's timers together." },
        ],
      },
      {
        headingHi: "चेतावनी और डेडलाइन चूकना",
        headingEn: "Warnings and missed deadlines",
        steps: [
          { hi: "दिए गए समय का 80% ('Warn when this much time is used' में बदला जा सकता है) बीतने पर कार्ड पीला हो जाता है और चेतावनी जाती है।", en: "At 80% of the allowed time (change it under 'Warn when this much time is used') the card turns amber and a warning is sent." },
          { hi: "समय निकल जाने पर कार्ड लाल हो जाता है और अलर्ट जाता है।", en: "When time runs out the card turns red and an alert is sent." },
          { hi: "एक बार डेडलाइन चूकना दर्ज हो जाए तो बाद में आख़िरी समय बढ़ाने पर भी वह रिकॉर्ड में रहता है।", en: "Once a missed deadline is recorded it stays on record even if the deadline is moved later." },
        ],
      },
    ],
  },
  workCalendar: {
    titleHi: "वर्क कैलेंडर कैसे सेट करें",
    titleEn: "How to set up the Work calendar",
    sections: [
      {
        headingHi: "Shifts (शिफ़्ट)",
        headingEn: "Shifts",
        steps: [
          { hi: "शिफ़्ट बताती है कि कौन से दिन, किस समय से किस समय तक काम होता है और ब्रेक कब है। सारे समय IST में हैं।", en: "A shift says which days people work, from when to when, and when the break is. All times are IST." },
          { hi: "Default शिफ़्ट उन सबको मिलती है जिन्हें अलग शिफ़्ट नहीं दी गई। हर व्यक्ति की शिफ़्ट उसके User फ़ॉर्म में चुनी जाती है।", en: "The default shift applies to everyone who has not been given another one. Pick a person's shift in their User form." },
          { hi: "रात की शिफ़्ट उसी दिन की मानी जाती है जिस दिन वह शुरू होती है, भले ही खत्म अगले दिन हो।", en: "A night shift belongs to the day it starts, even if it ends the next day." },
          { hi: "जिस शिफ़्ट में लोग हैं या जो default है, उसे हटा नहीं सकते।", en: "You cannot delete a shift that people use, or the default one." },
        ],
      },
      {
        headingHi: "Holidays (छुट्टियाँ)",
        headingEn: "Holidays",
        steps: [
          { hi: "छुट्टी के दिन कोई देर या गैर-हाज़िरी नहीं गिनी जाती और टास्क का टाइमर नहीं चलता।", en: "On a holiday nobody is counted late or absent and task timers do not run." },
          { hi: "'All offices' चुनें तो सबके लिए छुट्टी; कोई एक ऑफिस चुनें तो सिर्फ़ उसी ऑफिस के लिए।", en: "Choose 'All offices' for everyone, or pick one office to apply it only there." },
        ],
      },
      {
        headingHi: "Rules (नियम)",
        headingEn: "Rules",
        steps: [
          { hi: "Count as late after (minutes): शिफ़्ट शुरू होने के इतने मिनट बाद तक साइन-इन देर नहीं गिना जाता।", en: "Count as late after (minutes): sign-ins up to this many minutes after the shift starts are not counted late." },
          { hi: "Stay signed in after shift ends (minutes): शिफ़्ट खत्म होने के बाद इतने मिनट तक व्यक्ति साइन-इन रहता है, फिर उसे दोबारा साइन-इन करना होगा।", en: "Stay signed in after shift ends (minutes): after the shift ends, people stay signed in this many minutes, then must sign in again." },
          { hi: "Warn when this much time is used (%): दिए गए समय का कितना प्रतिशत बीतने पर टास्क पर पीली चेतावनी आए (जैसे 80)।", en: "Warn when this much time is used (%): the percentage of a task's allowed time after which the amber warning appears (for example 80)." },
          { hi: "Tell managers: कोई साइन-इन न करे तो मैनेजर को सूचना जाए।", en: "Tell managers: send the manager a notice when someone has not signed in." },
          { hi: "Start tracking from: इस तारीख से पहले कुछ भी दर्ज नहीं होता। खाली = बंद।", en: "Start tracking from: nothing is recorded before this date. Empty = off." },
          { hi: "Time allowed per task, by priority: हर priority का पहले से तय समय (काम के घंटों में)। टास्क में अपना समय न भरा हो तब यही लागू होता है।", en: "Time allowed per task, by priority: the default time (in working hours) for each priority. It applies when a task has no time of its own." },
        ],
      },
    ],
  },
  tatReport: {
    titleHi: "टास्क डेडलाइन रिपोर्ट कैसे पढ़ें",
    titleEn: "How to read the Task deadlines report",
    sections: [
      {
        headingHi: "ऊपर के चार नंबर",
        headingEn: "The four numbers",
        steps: [
          { hi: "Finished on time: पूरे हुए कामों में से कितने प्रतिशत समय पर हुए, साथ में गिनती ('40 of 46')। 85% से कम हो तो पीला। कार्ड पर माउस रखें — पिछली इतनी ही लंबी अवधि से तुलना दिखती है।", en: "Finished on time: the share of finished work done before its deadline, with its count ('40 of 46'); amber below 85%. Hover the card for the previous period of the same length." },
          { hi: "Missed, not excused: जिनकी डेडलाइन निकली और देरी माफ़ नहीं की गई (साथ में कुल कितनी निकलीं)।", en: "Missed, not excused: deadlines missed where the delay was not excused (with how many were missed in all)." },
          { hi: "Overdue right now: अभी भी खुले और डेडलाइन पार — यह अभी की गिनती है, चुनी अवधि से नहीं बदलती; सबसे पुराना कितने दिन से है वह भी दिखता है।", en: "Overdue right now: still open and past the deadline — a live count that does not follow the range; the oldest one's age is shown." },
          { hi: "Waiting for your decision: व्यक्ति ने देरी का कारण दे दिया है, अब आपको फ़ैसला (excused / not excused) करना है।", en: "Waiting for your decision: the person gave a reason for the delay and it now needs your ruling (excused or not)." },
        ],
      },
      {
        headingHi: "तालिका: कौन ठीक है, किसे ध्यान चाहिए",
        headingEn: "The table: who is fine, who needs you",
        steps: [
          { hi: "Health: लाल 'Needs action' = अभी कुछ डेडलाइन पार है या देरी माफ़ नहीं हुई; पीला 'Waiting' = कारण या आपका फ़ैसला बाकी; हरा 'On track'; धूसर 'No tasks'। सबसे ज़रूरी लोग सबसे ऊपर।", en: "Health: red 'Needs action' = something is late now or was late without excuse; amber 'Waiting' = a reason or your decision is owed; green 'On track'; grey 'No tasks'. Whoever needs action most is at the top." },
          { hi: "Missed: '3 · 1 not excused · 1 excused · 1 undecided' — कुल, फिर माफ़ नहीं / माफ़ / अभी फ़ैसला बाकी। On time: '2 of 3' और प्रतिशत। Waiting for: '1 reason · 2 your decision' — व्यक्ति से कारण, या आपसे फ़ैसला।", en: "Missed: '3 · 1 not excused · 1 excused · 1 undecided' — the total, then the ruling split (undecided = no ruling yet). On time: '2 of 3' and the percent. Waiting for: '1 reason · 2 your decision' — a reason from the person, or a ruling from you." },
          { hi: "Finished और On time काम पूरा होने के दिन से गिने जाते हैं; Missed उस दिन से गिना जाता है जिस दिन डेडलाइन निकली।", en: "Finished and On time count by the day the work was finished; Missed counts by the day the deadline was missed." },
          { hi: "हर संख्या पर क्लिक करें — उसके पीछे के टाइमर की सूची खुलती है: टास्क, व्यक्ति, डेडलाइन, कब पूरा हुआ, कारण और फ़ैसला। शून्य '—' रहता है।", en: "Every number opens its list: click it to see the timers behind it — task, person, deadline, when finished, the reason and the decision. A zero shows as '—'." },
          { hi: "'Group by' से व्यक्ति, priority या board के हिसाब से देखें। हर व्यक्ति का अपना टाइमर गिना जाता है। आपको सिर्फ़ वही लोग दिखते हैं जो आपके अधिकार-क्षेत्र (reach) में हैं।", en: "Use 'Group by' to view by person, priority or board. Each person is counted on their own timer. You only see people who fall inside your reach." },
        ],
      },
    ],
  },
  attendanceReport: {
    titleHi: "उपस्थिति रिपोर्ट कैसे पढ़ें",
    titleEn: "How to read the Attendance report",
    sections: [
      {
        headingHi: "ऊपर के कार्ड",
        headingEn: "The cards",
        steps: [
          { hi: "Present: काम के person-days में से कितने में व्यक्ति उपस्थित था। आधे दिन की छुट्टी (½ day) आधा दिन गिनी जाती है; 'On duty' दिन उपस्थित गिने जाते हैं।", en: "Present: present person-days out of working person-days. A ½ day counts as half a day; 'On duty' days count as present." },
          { hi: "Late arrivals: कितनी बार 'Count as late after' के मिनट के बाद साइन-इन हुआ, कुल देरी और बीच की देरी।", en: "Late arrivals: how many times someone signed in after the 'Count as late after' minutes, with the total and the middle value." },
          { hi: "Absent (no sign-in): काम का दिन था पर साइन-इन नहीं हुआ; सबसे ज़्यादा वाले नाम साथ में।", en: "Absent (no sign-in): a working day with no sign-in; the people with the most are named." },
          { hi: "Hours online: साइन-इन वाले दिन ऐप कितनी देर खुला रहा (बीच का मान), शिफ़्ट की लंबाई के साथ। यह अनुमान है, काम के घंटे नहीं।", en: "Hours online: how long the app was open on a signed-in day (the middle value), next to the shift length. It is approximate, not hours worked." },
        ],
      },
      {
        headingHi: "महीने की तालिका",
        headingEn: "The month grid",
        steps: [
          { hi: "हर पंक्ति एक व्यक्ति, हर खाना एक दिन: ✓ समय पर · संख्या = इतने मिनट देर · A गैरहाज़िर · LV छुट्टी · ½ आधे दिन की छुट्टी · OD ऑफिस से बाहर काम · HO कंपनी की छुट्टी · – साप्ताहिक छुट्टी · खाली = आने वाला दिन।", en: "Each row is a person, each cell a day: ✓ on time · a number = minutes late · A absent · LV leave · ½ half-day leave · OD on duty · HO holiday · – weekly off · blank = a day still to come." },
          { hi: "आज का दिन तभी गिना जाता है जब शिफ़्ट ख़त्म हो जाए या व्यक्ति साइन-इन कर ले।", en: "Today counts only once the shift has ended or the person has signed in." },
          { hi: "नाम के पास लाल बिंदु = लगातार 3 काम के दिन देर से आए।", en: "A red dot by a name = late 3 working days in a row." },
          { hi: "दाईं ओर कुल: Present, Late, Absent, Left early (शिफ़्ट ख़त्म होने से पहले साइन-आउट), Online / shift।", en: "Totals on the right: Present, Late, Absent, Left early (signed out before the shift ended), Online / shift." },
        ],
      },
      {
        headingHi: "कौन क्या देखता है",
        headingEn: "Who sees which rows",
        steps: [
          { hi: "Admin किसी दिन के खाने पर क्लिक करके उस दिन के साइन-इन देख सकता है।", en: "An admin can click a day to see that person's sign-ins for that day." },
          { hi: "एक बार में 62 दिन तक चुनें। आपको सिर्फ़ वही लोग दिखते हैं जो आपके Attendance अधिकार-क्षेत्र (reach) में हैं। 'Start tracking from' तारीख से पहले का डेटा नहीं होता।", en: "Pick up to 62 days at a time. You only see people inside your Attendance reach. There is no data before the 'Start tracking from' date." },
        ],
      },
    ],
  },
  auditLog: {
    titleHi: "Audit log कैसे पढ़ें",
    titleEn: "How to read the Audit log",
    steps: [
      { hi: "हर पंक्ति एक काम है: किसने, कब, क्या किया और किस record पर। साइन-इन, साइन-आउट और गलत password से रुका साइन-इन भी यहाँ दिखते हैं।",
        en: "Each line is one act: who did what, when, to which record. Sign-ins, sign-outs and sign-ins refused for a wrong password show here too." },
      { hi: "Lead और complaint के बदलाव उनके अपने timeline में हैं; यहाँ उनका सिर्फ़ delete दिखता है, क्योंकि delete के बाद timeline नहीं बचता।",
        en: "Lead and complaint edits are on each record's own timeline; only their deletion shows here, because a deleted record's timeline goes with it." },
      { hi: "ऊपर व्यक्ति, काम, record और तारीख से छाँटें; खोज बॉक्स details और नाम में ढूँढता है।",
        en: "Filter by person, action, record and dates; the search box looks in the details and names." },
    ],
  },
};
