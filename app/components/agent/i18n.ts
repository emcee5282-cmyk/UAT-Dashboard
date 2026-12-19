'use client';

// Agent app language (EN / বাংলা) — the design's I18N (g) and New-ticket T
// (t) dictionaries, verbatim. One app-wide setting saved in localStorage
// 'lang', shared by Account and the New ticket form. Only UI labels are
// translated — names, "Admin", "Leader", shop/ticket IDs, amounts, dates
// and typed message content never go through here.
import { useSyncExternalStore } from 'react';

export type Lang = 'en' | 'bn';

const D: Record<Lang, Record<string, string>> = {
  en: {tickets:'Tickets',balance:'Balance',request:'Request',reports:'Reports',account:'Account',search:'Search',
    all:'All',pending:'Pending',ongoing:'Ongoing',noResponse:'No response',settled:'Settled',urgent:'Urgent',
    tOpenClose:'Open/Close Wallet',tOpenW:'Open Wallet',tCloseW:'Close Wallet',tSettlement:'Settlement',tReplace:'Shop replacement',
    autoClosed:'Auto-closed after 30 min',justNow:'Just now',shopsUnit:'shop(s)',
    method:'Method',provider:'Provider',allWallet:'All Wallet',allStatus:'All Status',sortBal:'H – L',sortAz:'A – Z',sortDisc:'Discrep.',sortDiscFull:'Discrepancy',
    cashout:'Cashout',sendMoney:'Send Money',status:'Status',active:'Active',disconnected:'Disconnected',disabled:'Disabled',
    totalDisc:'Total discrepancy',companyBal:'Company balance',shops:'Shops',lastUpdate:'Last update',
    updJust:'just now',updMin:'{n} min ago',updHr:'{n} hrs ago',updDay:'{n} days ago',
    company:'Company',inside:'Inside',agentWd:'Discrepancy',lastActive:'Last active',laToday:'Today',laYesterday:'Yesterday',laNever:'No record',export:'Export',exportFail:'Could not export. Try again.',noShops:'No shops found',
    comingSoon:'Coming soon',dailyReports:'Daily reports',dailyReportsD:'Transactions and commission, all in one place.',
    settings:'Settings',help:'Help',language:'Language',theme:'Dark mode',
    notifications:'Notifications',changePw:'Change password',support:'Contact support',appVersion:'App version',
    tncTitle:'Terms & conditions',tncAgree:'I agree',tncConfirmNote:'By confirming, you agree to the terms and conditions.',tncScrollHint:'Scroll to the bottom to continue.',tncAcceptedV:'You accepted version {n}.',tncVersion:'Version {n}',tncNone:'No terms and conditions yet.',tncSaveFail:'Could not save. Try again.',tncNew:'NEW',tncGateTitle:'Please read and accept',tncWhatsNew:'What\'s new in version {n}',
    respRate:'Response rate',respTarget:'Target {n}%',back:'Back',performance:'Performance',perfOpen:'Open performance by month',perfOverall:'Overall average',perfMonths:'Average of {n} months',perfCounts:'{cases} cases · {nr} no response',perfLoadFail:'Could not load. Pull down to try again.',perfNote:'Missing cases answered on time · last 12 months · Bangladesh time',gradeExcellent:'Excellent',gradeGood:'Good',gradeFair:'Fair',gradePoor:'Poor',gradeVeryPoor:'Very Poor',respRateTip:'This month · Missing cases answered on time',
    logout:'Log out',logoutQ:'Log out?',logoutB:"You'll need to sign in again to use the app.",cancel:'Cancel',loggedOut:'Logged out (demo)',markRead:'Mark all as read',unread:'Unread',newS:'New',earlier:'Earlier',noNotif:'No notifications',annEmpty:'No announcements yet',annEmptySub:'Announcements from the team will show up here.',annTag:'Announcement',annClose:'Close',
    nReply:'<b>Admin</b> replied to <span class="mono">{id}</span>: <q>{t}</q>',nRemind:'Reply to <span class="mono">{id}</span> within <b>{m} min</b> or it will auto-close.',
    nProgress:'<span class="mono">{id}</span>: <b>{a} of {b}</b> shops reconnected.',nDisc:'<span class="mono">{id}</span> is <b>disconnected</b> · Agent WD {v}',
    nSettled:'<span class="mono">{id}</span> was <b>settled</b>.',nAuto:'<span class="mono">{id}</span> was <b>auto-closed</b> · no reply in 30 min.',
    agoMin:'{n}m',agoHr:'{n}h',agoDay:'{n}d',
    tReconnect:'Reconnect wallet / OTP',tAdd:'Adding new account',tClear:'Clear Balance',tReduce:'Reduce Balance',tOthers:'Others',
    shop:'Shop',wallet:'Wallet',sent:'Sent',nShops:'{n} shops',viewAll:'View all',moreN:'+{n} more',doneOf:'{a} of {b} done',
    shopsInTicket:'Shops in this ticket',doneS:'Done',writeMsg:'Write a message',closedNote:'This ticket is closed.',createNew:'Create a new ticket',
    replyWithin:'Reply within {n} min or this closes',qConfirm:'Confirmed, done',qStill:'Still not working',qAllDone:'All done',qSome:'Some still not working',
    sysOngoing:'Status changed to Ongoing',sysSettled:'Settled',sysAuto:'Auto-closed · no reply in 30 min',sysCreated:'Ticket created',
    // not in the design's dictionary — labels for data the design has no string for
    rejected:'Rejected',fileL:'File',tTopup:'Top-up',you:'You',noTickets:'No tickets',newMsg:'New message',unreadMsgs:'{n} unread messages',tDetails:'Details',ticketInfo:'Ticket info',shopsN:'Shops · {n}',copyAll:'Copy all',findShop:'Find shop',showAllShops:'Show all {n} shops',team:'Team',typeL:'Type',reasonL:'Reason',issueL:'Issue',lineL:'Line',dailyLimitL:'Daily limit',durationL:'Duration',numShopsL:'No. of shops',amountL:'Amount',reply:'Reply',copy:'Copy',copied:'Copied',download:'Download',replyingTo:'Replying to {n}',photo:'Photo',downloadFail:'Could not download the photo.',missing:'Missing',missingTitle:'Missing deposits',missingD:'Report and track deposits that did not arrive.',loadFail:'Could not load. Check your connection.',sendFail:'Not sent',retry:'Retry'},
  bn: {tickets:'টিকিট',balance:'ব্যালেন্স',request:'অনুরোধ',reports:'রিপোর্ট',account:'অ্যাকাউন্ট',search:'খুঁজুন',
    all:'সব',pending:'অপেক্ষমাণ',ongoing:'চলমান',noResponse:'সাড়া নেই',settled:'সম্পন্ন',urgent:'জরুরি',
    tOpenClose:'ওয়ালেট খোলা/বন্ধ',tOpenW:'ওয়ালেট খোলা',tCloseW:'ওয়ালেট বন্ধ',tSettlement:'সেটেলমেন্ট',tReplace:'শপ পরিবর্তন',
    autoClosed:'৩০ মিনিট পর স্বয়ংক্রিয়ভাবে বন্ধ',justNow:'এইমাত্র',shopsUnit:'টি শপ',
    method:'মেথড',provider:'প্রোভাইডার',allWallet:'সব ওয়ালেট',allStatus:'সব স্ট্যাটাস',sortBal:'বেশি – কম',sortAz:'A – Z',sortDisc:'গরমিল',sortDiscFull:'গরমিল',
    cashout:'ক্যাশআউট',sendMoney:'সেন্ড মানি',status:'স্ট্যাটাস',active:'সক্রিয়',disconnected:'সংযোগ বিচ্ছিন্ন',disabled:'নিষ্ক্রিয়',
    totalDisc:'মোট গরমিল',companyBal:'কোম্পানি ব্যালেন্স',shops:'শপ',lastUpdate:'শেষ আপডেট',
    updJust:'এইমাত্র',updMin:'{n} মিনিট আগে',updHr:'{n} ঘণ্টা আগে',updDay:'{n} দিন আগে',
    company:'কোম্পানি',inside:'ভিতরে',agentWd:'গরমিল',lastActive:'সর্বশেষ সক্রিয়',laToday:'আজ',laYesterday:'গতকাল',laNever:'কোনো রেকর্ড নেই',export:'এক্সপোর্ট',exportFail:'এক্সপোর্ট করা যায়নি। আবার চেষ্টা করুন।',noShops:'কোনো শপ পাওয়া যায়নি',
    comingSoon:'শীঘ্রই আসছে',dailyReports:'দৈনিক রিপোর্ট',dailyReportsD:'লেনদেন ও কমিশন, সব এক জায়গায়।',
    settings:'সেটিংস',help:'সাহায্য',language:'ভাষা',theme:'ডার্ক মোড',
    notifications:'নোটিফিকেশন',changePw:'পাসওয়ার্ড পরিবর্তন',support:'সাপোর্টে যোগাযোগ',appVersion:'অ্যাপ ভার্সন',
    tncTitle:'শর্তাবলী',tncAgree:'আমি সম্মত',tncConfirmNote:'নিশ্চিত করার মাধ্যমে আপনি শর্তাবলীতে সম্মত হচ্ছেন।',tncScrollHint:'চালিয়ে যেতে নিচ পর্যন্ত স্ক্রল করুন।',tncAcceptedV:'আপনি সংস্করণ {n} গ্রহণ করেছেন।',tncVersion:'সংস্করণ {n}',tncNone:'এখনো কোনো শর্তাবলী নেই।',tncSaveFail:'সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।',tncNew:'নতুন',tncGateTitle:'অনুগ্রহ করে পড়ুন ও সম্মতি দিন',tncWhatsNew:'সংস্করণ {n}-এ নতুন যা আছে',
    respRate:'রেসপন্স রেট',respTarget:'লক্ষ্য {n}%',back:'পেছনে',performance:'পারফরম্যান্স',perfOpen:'মাস অনুযায়ী পারফরম্যান্স দেখুন',perfOverall:'সার্বিক গড়',perfMonths:'{n} মাসের গড়',perfCounts:'{cases}টি কেস · {nr}টি নো রেসপন্স',perfLoadFail:'লোড করা যায়নি। আবার চেষ্টা করতে নিচে টানুন।',perfNote:'সময়মতো উত্তর দেওয়া মিসিং কেস · শেষ 12 মাস · বাংলাদেশ সময়',gradeExcellent:'চমৎকার',gradeGood:'ভালো',gradeFair:'মোটামুটি',gradePoor:'দুর্বল',gradeVeryPoor:'খুব দুর্বল',respRateTip:'এই মাস · সময়মতো উত্তর দেওয়া মিসিং কেস',
    logout:'লগ আউট',logoutQ:'লগ আউট করবেন?',logoutB:'অ্যাপ ব্যবহার করতে আবার সাইন ইন করতে হবে।',cancel:'বাতিল',loggedOut:'লগ আউট হয়েছে (ডেমো)',markRead:'সব পড়া হয়েছে',unread:'অপঠিত',newS:'নতুন',earlier:'আগের',noNotif:'কোনো নোটিফিকেশন নেই',annEmpty:'এখনো কোনো ঘোষণা নেই',annEmptySub:'টিমের ঘোষণাগুলো এখানে দেখা যাবে।',annTag:'ঘোষণা',annClose:'বন্ধ করুন',
    nReply:'<b>Admin</b> <span class="mono">{id}</span>-এ উত্তর দিয়েছে: <q>{t}</q>',nRemind:'<b>{m} মিনিটের</b> মধ্যে <span class="mono">{id}</span>-এ উত্তর দিন, না হলে এটি বন্ধ হবে।',
    nProgress:'<span class="mono">{id}</span>: <b>{b}টির মধ্যে {a}টি</b> শপ পুনঃসংযুক্ত।',nDisc:'<span class="mono">{id}</span> <b>সংযোগ বিচ্ছিন্ন</b> · এজেন্ট উত্তোলন {v}',
    nSettled:'<span class="mono">{id}</span> <b>সম্পন্ন</b> হয়েছে।',nAuto:'<span class="mono">{id}</span> <b>স্বয়ংক্রিয়ভাবে বন্ধ</b> · ৩০ মিনিটে উত্তর নেই।',
    agoMin:'{n} মি',agoHr:'{n} ঘ',agoDay:'{n} দি',
    tReconnect:'ওয়ালেট পুনঃসংযোগ / OTP',tAdd:'নতুন অ্যাকাউন্ট যোগ',tClear:'ব্যালেন্স ক্লিয়ার',tReduce:'ব্যালেন্স কমানো',tOthers:'অন্যান্য',
    shop:'শপ',wallet:'ওয়ালেট',sent:'পাঠানো',nShops:'{n}টি শপ',viewAll:'সব দেখুন',moreN:'+{n} আরও',doneOf:'{b}টির মধ্যে {a}টি সম্পন্ন',
    shopsInTicket:'এই টিকিটের শপ',doneS:'সম্পন্ন',writeMsg:'মেসেজ লিখুন',closedNote:'এই টিকিট বন্ধ হয়ে গেছে।',createNew:'নতুন টিকিট তৈরি করুন',
    replyWithin:'{n} মিনিটের মধ্যে উত্তর দিন, না হলে এটি বন্ধ হবে',qConfirm:'নিশ্চিত, সম্পন্ন',qStill:'এখনও কাজ করছে না',qAllDone:'সব সম্পন্ন',qSome:'কিছু এখনও কাজ করছে না',
    sysOngoing:'স্ট্যাটাস চলমান করা হয়েছে',sysSettled:'সম্পন্ন',sysAuto:'স্বয়ংক্রিয়ভাবে বন্ধ · ৩০ মিনিটে উত্তর নেই',sysCreated:'টিকিট তৈরি হয়েছে',
    rejected:'প্রত্যাখ্যাত',fileL:'ফাইল',tTopup:'টপ-আপ',you:'আপনি',noTickets:'কোনো টিকিট নেই',newMsg:'নতুন মেসেজ',unreadMsgs:'{n}টি অপঠিত মেসেজ',tDetails:'বিস্তারিত',ticketInfo:'টিকিটের তথ্য',shopsN:'শপ · {n}',copyAll:'সব কপি',findShop:'শপ খুঁজুন',showAllShops:'সব {n}টি শপ দেখুন',team:'টিম',typeL:'ধরন',reasonL:'কারণ',issueL:'সমস্যা',lineL:'লাইন',dailyLimitL:'দৈনিক লিমিট',durationL:'সময়কাল',numShopsL:'শপের সংখ্যা',amountL:'পরিমাণ',reply:'উত্তর দিন',copy:'কপি',copied:'কপি হয়েছে',download:'ডাউনলোড',replyingTo:'{n}-কে উত্তর দিচ্ছেন',photo:'ছবি',downloadFail:'ছবি ডাউনলোড করা যায়নি।',missing:'মিসিং',missingTitle:'মিসিং ডিপোজিট',missingD:'যে ডিপোজিট আসেনি তা জানান ও ট্র্যাক করুন।',loadFail:'লোড করা যায়নি। আপনার সংযোগ পরীক্ষা করুন।',sendFail:'পাঠানো হয়নি',retry:'আবার চেষ্টা'},
};

// New ticket form (design's T). en = the design markup's own texts.
const T: Record<Lang, Record<string, string>> = {
  en: {newTicket:'New ticket',whatType:'What do you need?',change:'Change',
    concern:'Agent concern',concernD:'Report issues with agents, wallets or accounts.',
    replace:'Shop replacement',replaceD:'Replace existing shop(s) with new shop(s).',
    add:'Adding new account',addD:'Add new shop account(s) to the system.',
    issueType:'Issue type',iss1:'Open/Close Wallet',issOpen:'Open Wallet',issClose:'Close Wallet',urgent:'Urgent',iss2:'Reconnect wallet/OTP',iss3:'Clear Balance',iss4:'Reduce Balance',iss5:'Others',
    agentIds:'Shop(s)',details:'Describe the Issue',optional:'(optional)',detailsPh:'Clearly describe the issue (e.g., Account blocked, unable to log in, account suspended).',
    shopsReplace:'Shops to replace',
    addNote:'No shop selection needed. Just set the daily limit, duration and number of shops.',
    dailyLimit:'Daily limit',duration:'Limit duration',dayShift:'Day shift',h24:'24 hours',howMany:'How many shops',maint:'Under maintenance',openToday:'Will open today, {t}',openTomorrow:'Will open tomorrow, {t}',openOn:'Will open on {d}, {t}',wd0:'Sunday',wd1:'Monday',wd2:'Tuesday',wd3:'Wednesday',wd4:'Thursday',wd5:'Friday',wd6:'Saturday',tplHint:'6 or more shops? You’ll need to upload a template.',tplTitle:'6+ shops — use the template',tplDesc:'Download it, fill in the shop details, then upload it here. Daily limit and duration are already filled in.',tplSub:'.xlsx or .csv · shop count updates from the file',tplDownload:'Download',tplUpload:'Upload',tplReplace:'Replace',tplRemove:'Remove file',tplRows:'{n} shops from the file',tplNeed:'Upload the template to continue',tplErrType:'Upload an .xlsx or .csv file.',tplErrSize:'The file is too large (max 2 MB).',tplErrRead:'Could not read the file. Save it as .xlsx or .csv and try again.',tplErrHeader:'The header doesn’t match the template. Download the template and keep row 1 as it is.',tplErrEmpty:'The file has no shops under the header.',sFile:'File',
    submit:'Submit ticket',doneT:'Ticket submitted',doneB:"Our team will review it shortly. You'll see a purple dot on the ticket when there's a reply.",
    viewTicket:'View ticket',another:'Create another ticket',
    discardT:'Discard this ticket?',discardB:"Your changes won't be saved.",keep:'Keep editing',discard:'Discard',
    scopeHint:'Only shops assigned to your account are shown.',searchAgent:'Search agent ID',searchShop:'Search shop',noMatch:'No matching IDs',sent:'Ticket submitted',
    fWallet:'Wallet',fLine:'Line',fStatus:'Status',cashout:'Cashout',sendMoney:'Send Money',active:'Active',disconnected:'Disconnected',
    resetFilters:'Reset filters',results:'results',selected:'selected',selectAll:'Select all',unselectAll:'Unselect all',more:'more — refine your search',
    done:'Done',pasteTip:'Tip: paste a list of IDs to add them all',clearAll:'Clear all',added:'Added',notFound:'not found',
    reason:'Reason',rEwallet:'eWallet issue',rAgent:'Agent request',sReason:'Reason',
    sType:'Type',sIssue:'Issue',sShops:'Shop(s)',sDetails:'Details',sLimit:'Daily limit',sDuration:'Duration',sCount:'No. of shops',sStatus:'Status',sTime:'Submitted',pending:'Pending'},
  bn: {newTicket:'নতুন টিকিট',whatType:'আপনার কী প্রয়োজন?',change:'পরিবর্তন',
    concern:'এজেন্ট সমস্যা',concernD:'এজেন্ট, ওয়ালেট বা অ্যাকাউন্ট সংক্রান্ত সমস্যা জানান।',
    replace:'শপ পরিবর্তন',replaceD:'বিদ্যমান শপ নতুন শপ দিয়ে পরিবর্তন করুন।',
    add:'নতুন অ্যাকাউন্ট যোগ',addD:'সিস্টেমে নতুন শপ অ্যাকাউন্ট যোগ করুন।',
    issueType:'সমস্যার ধরন',iss1:'ওয়ালেট খোলা/বন্ধ',issOpen:'ওয়ালেট খোলা',issClose:'ওয়ালেট বন্ধ',urgent:'জরুরি',iss2:'ওয়ালেট পুনঃসংযোগ/OTP',iss3:'ব্যালেন্স ক্লিয়ার',iss4:'ব্যালেন্স কমানো',iss5:'অন্যান্য',
    agentIds:'শপ',single:'একটি',multiple:'একাধিক',
    agentHint:'শুধু আপনার অ্যাকাউন্টে বরাদ্দ করা শপগুলো দেখানো হচ্ছে।',
    details:'সমস্যাটি বর্ণনা করুন',optional:'(ঐচ্ছিক)',detailsPh:'সমস্যাটি পরিষ্কারভাবে লিখুন (যেমন: অ্যাকাউন্ট ব্লক, লগইন করা যাচ্ছে না, অ্যাকাউন্ট স্থগিত)।',
    shopsReplace:'যে শপগুলো পরিবর্তন করতে হবে',shopsHint:'এক বা একাধিক শপ নির্বাচন করুন। ফিল্টার, সব নির্বাচন বা তালিকা পেস্ট করতে পারেন।',
    addNote:'শপ নির্বাচন লাগবে না। শুধু দৈনিক লিমিট, সময়কাল ও শপের সংখ্যা দিন।',
    dailyLimit:'দৈনিক লিমিট',duration:'লিমিটের সময়কাল',dayShift:'ডে শিফট',h24:'২৪ ঘণ্টা',howMany:'কতটি শপ',maint:'রক্ষণাবেক্ষণ চলছে',openToday:'আজ {t}-এ খুলবে',openTomorrow:'আগামীকাল {t}-এ খুলবে',openOn:'{d}, {t}-এ খুলবে',wd0:'রবিবার',wd1:'সোমবার',wd2:'মঙ্গলবার',wd3:'বুধবার',wd4:'বৃহস্পতিবার',wd5:'শুক্রবার',wd6:'শনিবার',tplHint:'৬ বা তার বেশি শপ? আপনাকে একটি টেমপ্লেট আপলোড করতে হবে।',tplTitle:'৬+ শপ — টেমপ্লেট ব্যবহার করুন',tplDesc:'ডাউনলোড করুন, শপের তথ্য পূরণ করুন, তারপর এখানে আপলোড করুন। দৈনিক লিমিট ও সময়কাল আগে থেকেই পূরণ করা আছে।',tplSub:'.xlsx বা .csv · ফাইল থেকে শপের সংখ্যা আপডেট হবে',tplDownload:'ডাউনলোড',tplUpload:'আপলোড',tplReplace:'বদলান',tplRemove:'ফাইল সরান',tplRows:'ফাইল থেকে {n}টি শপ',tplNeed:'চালিয়ে যেতে টেমপ্লেট আপলোড করুন',tplErrType:'একটি .xlsx বা .csv ফাইল আপলোড করুন।',tplErrSize:'ফাইলটি অনেক বড় (সর্বোচ্চ ২ MB)।',tplErrRead:'ফাইলটি পড়া যায়নি। .xlsx বা .csv হিসেবে সেভ করে আবার চেষ্টা করুন।',tplErrHeader:'হেডার টেমপ্লেটের সাথে মিলছে না। টেমপ্লেট ডাউনলোড করে প্রথম সারি যেমন আছে তেমন রাখুন।',tplErrEmpty:'হেডারের নিচে কোনো শপ নেই।',sFile:'ফাইল',
    submit:'টিকিট জমা দিন',scopeHint:'শুধু আপনার অ্যাকাউন্টে বরাদ্দ করা শপগুলো দেখানো হচ্ছে।',doneT:'টিকিট জমা হয়েছে',doneB:'আমাদের টিম শীঘ্রই এটি দেখবে। উত্তর এলে টিকিটে একটি বেগুনি ডট দেখবেন।',
    reason:'কারণ',rEwallet:'ই-ওয়ালেট সমস্যা',rAgent:'এজেন্টের অনুরোধ',sReason:'কারণ',
    viewTicket:'টিকিট দেখুন',another:'আরেকটি টিকিট তৈরি করুন',sType:'ধরন',sIssue:'সমস্যা',sShops:'শপ',sDetails:'তথ্য',sLimit:'দৈনিক লিমিট',
    sDuration:'সময়কাল',sCount:'শপের সংখ্যা',sStatus:'স্ট্যাটাস',sTime:'জমার সময়',pending:'অপেক্ষমাণ',discardT:'এই টিকিট বাতিল করবেন?',discardB:'আপনার পরিবর্তনগুলো সংরক্ষণ হবে না।',keep:'এডিট চালিয়ে যান',discard:'বাতিল করুন',fWallet:'ওয়ালেট',fLine:'লাইন',fStatus:'স্ট্যাটাস',cashout:'ক্যাশআউট',sendMoney:'সেন্ড মানি',active:'সক্রিয়',disconnected:'সংযোগ বিচ্ছিন্ন',
    resetFilters:'ফিল্টার রিসেট',results:'ফলাফল',selected:'নির্বাচিত',selectAll:'সব নির্বাচন',unselectAll:'সব বাদ দিন',more:'আরও — সার্চ আরও নির্দিষ্ট করুন',
    done:'সম্পন্ন',pasteTip:'টিপ: একসাথে যোগ করতে আইডির তালিকা পেস্ট করুন',clearAll:'সব মুছুন',added:'যোগ হয়েছে',notFound:'পাওয়া যায়নি',searchAgent:'এজেন্ট আইডি খুঁজুন',searchShop:'শপ খুঁজুন',noMatch:'কোনো মিল পাওয়া যায়নি',sent:'টিকিট জমা হয়েছে'},
};

const listeners = new Set<() => void>();
let current: Lang | null = null;

function read(): Lang {
  if (current) return current;
  try {
    current = localStorage.getItem('lang') === 'bn' ? 'bn' : 'en';
  } catch {
    current = 'en';
  }
  return current;
}

export function setLang(l: Lang) {
  current = l;
  try {
    localStorage.setItem('lang', l);
  } catch {}
  document.documentElement.lang = l;
  listeners.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

// Server snapshot is 'en'; the client re-renders with the saved language
// right after hydration.
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, read, () => 'en');
}

export type G = (k: string, n?: string | number) => string;

export function useI18n() {
  const lang = useLang();
  // Same as the design's g(): only the first {n} is replaced.
  const g: G = (k, n) => String(D[lang][k] ?? D.en[k] ?? k).replace('{n}', n === undefined ? 'undefined' : String(n));
  const t = (k: string) => T[lang][k] ?? T.en[k] ?? k;
  // Design's notification fill(): replaces every {key}.
  const fill = (k: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((s, [a, b]) => s.split('{' + a + '}').join(String(b)), g(k));
  return { lang, g, t, fill };
}
