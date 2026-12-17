'use client';

// Agent app → Missing: English / বাংলা labels (same app-wide `lang` setting
// as the rest of the agent app, Account → Language). Only UI words go through
// here — shop names, references, amounts, dates/times and typed remarks are
// shown exactly as they are. Placeholders: {n}, {u}, {t}, {x}.
// Every new Missing label needs both an `en` and a `bn` entry.
import { useLang } from '@/app/components/agent/i18n';

const EN = {
  tAll: 'All', tMissing: 'Missing', tVdo: 'Video Case', tNr: 'No Response', tHist: 'History',
  eAll: 'No open cases', eMissing: 'No missing cases', eVdo: 'No video cases', eNr: 'No overdue cases', eHist: 'No cases yet',
  tryAnother: 'Try another search.', caughtUp: 'You are all caught up.',
  fAll: 'All', provider: 'Provider', allWallet: 'All Wallet', allStatus: 'All Status', status: 'Status', method: 'Method', cashout: 'Cashout', send: 'Send Money',
  received: 'Received', notReceived: 'Not Received',
  searchAria: 'Search shop, reference or wallet', exportAria: 'Export',
  newCase1: '{n} new case · Pull down or tap to refresh', newCaseN: '{n} new cases · Pull down or tap to refresh',
  totalAmount: 'Total amount', totalCount: 'Total count',
  pausedLine: 'Paused · {x} maintenance',
  guideNr: 'Not answered in time. View only.', guideHist: 'Answered cases and cases with no response.', nrAuto: 'This Transaction will be automatically added to your balance.',
  guideB: 'Answer before timer expires.', guideR: 'Unanswered transaction will be added to your report.',
  reference: 'Reference', amount: 'Amount', ref: 'Ref', timeLeft: 'Time left',
  created: 'Created {t}', expired: 'Expired {t}', createdTime: 'Created Time {t}', closeTime: 'Close Time {t}', by: 'by {u}',
  slipProof: 'Slip Proof', slipVideoProof: 'Slip Video Proof', viewDetails: 'View details', copyRef: 'Copy reference',
  wallet: 'Wallet', caseDetails: 'Case details', reason: 'Reason', correctRef: 'Correct reference', remark: 'Remark', answeredBy: 'Answered by',
  createdTimeL: 'Created Time', closeTimeL: 'Close Time',
  close: 'Close', cancel: 'Cancel', submit: 'Submit', openLink: 'Open link', optional: '(optional)', addNote: 'Add a note',
  selectReason: 'Select reason',
  typeRemark: 'Type remark',
  loading: 'Loading…', slipErr: 'Could not load the slip. Try “Open link”.', videoErr: 'Could not load the video. Try “Open link”.',
  refCopied: 'Reference copied', copyBlocked: 'Copy blocked', nothingExport: 'Nothing to export', exportFailed: 'Export failed',
  notSentConn: 'Not sent. Check your connection.', notSentRetry: 'Not sent. Try again.', submitted: 'Submitted · moved to History',
  timeUp: 'Time is up. Moved to No Response.', alreadyAnswered: 'This case was already answered.', caseUpdated: 'This case was updated.',
  pinSet: 'PIN set',
  // full-screen slip viewer
  fullSlip: 'Slip proof, full view', fullVideo: 'Slip video proof, full view', play: 'Play', pause: 'Pause', seek: 'Seek',
  // PIN screen
  pinCreate: 'Create your PIN', pinCreateSub: 'Set a 6-digit PIN to open Missing.',
  pinConfirm: 'Confirm your PIN', pinConfirmSub: 'Enter the same 6 digits again.',
  pinEnter: 'Enter your PIN', pinEnterSub: 'Enter your 6-digit PIN to open Missing.',
  pinHelp: 'Please connect with Admin on Telegram group.', pinAgain: 'Wrong PIN again adds 3 more minutes.',
  pinWeak: 'PIN too easy. Choose another.', pinMismatch: "PINs don't match. Try again.", pinExists: 'A PIN is already set. Enter your PIN.',
  pinReset: 'Your PIN was reset. Create a new PIN.', pinWrong1: 'Wrong PIN. 1 try left.', pinWrongN: 'Wrong PIN. {n} tries left.',
  pinOops: 'Something went wrong. Try again.', pinLocked: 'Too many wrong tries. Try again in {t}.',
  pinShow: 'Show PIN', pinHide: 'Hide PIN', pinForgot: 'Forgot PIN?', pinChange: 'Change PIN', pinNeedHelp: 'Need help with your PIN?',
  pinAria: '6-digit PIN', ok: 'OK',
} as const;

export type MsKey = keyof typeof EN;

const BN: Record<MsKey, string> = {
  tAll: 'সব', tMissing: 'মিসিং', tVdo: 'ভিডিও কেস', tNr: 'সাড়া নেই', tHist: 'ইতিহাস',
  eAll: 'কোনো খোলা কেস নেই', eMissing: 'কোনো মিসিং কেস নেই', eVdo: 'কোনো ভিডিও কেস নেই', eNr: 'সময় পেরোনো কোনো কেস নেই', eHist: 'এখনো কোনো কেস নেই',
  tryAnother: 'অন্যভাবে খুঁজে দেখুন।', caughtUp: 'সব কাজ শেষ।',
  fAll: 'সব', provider: 'প্রোভাইডার', allWallet: 'সব ওয়ালেট', allStatus: 'সব স্ট্যাটাস', status: 'স্ট্যাটাস', method: 'মেথড', cashout: 'ক্যাশআউট', send: 'সেন্ড মানি',
  received: 'পাওয়া গেছে', notReceived: 'পাওয়া যায়নি',
  searchAria: 'শপ, রেফারেন্স বা ওয়ালেট খুঁজুন', exportAria: 'এক্সপোর্ট',
  newCase1: '{n}টি নতুন কেস · রিফ্রেশ করতে নিচে টানুন বা ট্যাপ করুন', newCaseN: '{n}টি নতুন কেস · রিফ্রেশ করতে নিচে টানুন বা ট্যাপ করুন',
  totalAmount: 'মোট পরিমাণ', totalCount: 'মোট সংখ্যা',
  pausedLine: 'বিরতি · {x} রক্ষণাবেক্ষণ চলছে',
  guideNr: 'সময়ের মধ্যে উত্তর দেওয়া হয়নি। শুধু দেখা যাবে।', guideHist: 'উত্তর দেওয়া কেস এবং সাড়া না দেওয়া কেস।', nrAuto: 'এই লেনদেনটি স্বয়ংক্রিয়ভাবে আপনার ব্যালেন্সে যোগ হবে।',
  guideB: 'টাইমার শেষ হওয়ার আগে উত্তর দিন।', guideR: 'উত্তর না দেওয়া লেনদেন আপনার রিপোর্টে যোগ হবে।',
  reference: 'রেফারেন্স', amount: 'পরিমাণ', ref: 'রেফ', timeLeft: 'বাকি সময়',
  created: 'তৈরি {t}', expired: 'মেয়াদ শেষ {t}', createdTime: 'তৈরির সময় {t}', closeTime: 'বন্ধের সময় {t}', by: 'উত্তর দিয়েছেন {u}',
  slipProof: 'স্লিপ প্রমাণ', slipVideoProof: 'স্লিপ ভিডিও প্রমাণ', viewDetails: 'বিস্তারিত দেখুন', copyRef: 'রেফারেন্স কপি করুন',
  wallet: 'ওয়ালেট', caseDetails: 'কেসের বিবরণ', reason: 'কারণ', correctRef: 'সঠিক রেফারেন্স', remark: 'মন্তব্য', answeredBy: 'উত্তরদাতা',
  createdTimeL: 'তৈরির সময়', closeTimeL: 'বন্ধের সময়',
  close: 'বন্ধ করুন', cancel: 'বাতিল', submit: 'জমা দিন', openLink: 'লিংক খুলুন', optional: '(ঐচ্ছিক)', addNote: 'একটি নোট লিখুন',
  selectReason: 'কারণ বেছে নিন',
  typeRemark: 'মন্তব্য লিখুন',
  loading: 'লোড হচ্ছে…', slipErr: 'স্লিপ লোড করা যায়নি। “লিংক খুলুন” চেষ্টা করুন।', videoErr: 'ভিডিও লোড করা যায়নি। “লিংক খুলুন” চেষ্টা করুন।',
  refCopied: 'রেফারেন্স কপি হয়েছে', copyBlocked: 'কপি করা যায়নি', nothingExport: 'এক্সপোর্ট করার কিছু নেই', exportFailed: 'এক্সপোর্ট করা যায়নি',
  notSentConn: 'পাঠানো যায়নি। ইন্টারনেট সংযোগ দেখুন।', notSentRetry: 'পাঠানো যায়নি। আবার চেষ্টা করুন।', submitted: 'জমা হয়েছে · ইতিহাসে সরানো হয়েছে',
  timeUp: 'সময় শেষ। “সাড়া নেই”-তে সরানো হয়েছে।', alreadyAnswered: 'এই কেসের উত্তর আগেই দেওয়া হয়েছে।', caseUpdated: 'এই কেসটি আপডেট হয়েছে।',
  pinSet: 'পিন সেট হয়েছে',
  fullSlip: 'স্লিপ প্রমাণ, পূর্ণ দৃশ্য', fullVideo: 'স্লিপ ভিডিও প্রমাণ, পূর্ণ দৃশ্য', play: 'চালান', pause: 'থামান', seek: 'সময় বদলান',
  pinCreate: 'আপনার পিন তৈরি করুন', pinCreateSub: 'মিসিং খুলতে ৬ সংখ্যার একটি পিন সেট করুন।',
  pinConfirm: 'আপনার পিন নিশ্চিত করুন', pinConfirmSub: 'একই ৬টি সংখ্যা আবার লিখুন।',
  pinEnter: 'আপনার পিন লিখুন', pinEnterSub: 'মিসিং খুলতে আপনার ৬ সংখ্যার পিন লিখুন।',
  pinHelp: 'অনুগ্রহ করে টেলিগ্রাম গ্রুপে অ্যাডমিনের সাথে যোগাযোগ করুন।', pinAgain: 'আবার ভুল পিন দিলে আরও ৩ মিনিট যোগ হবে।',
  pinWeak: 'পিনটি খুব সহজ। অন্য একটি বেছে নিন।', pinMismatch: 'পিন মেলেনি। আবার চেষ্টা করুন।', pinExists: 'একটি পিন আগেই সেট করা আছে। আপনার পিন লিখুন।',
  pinReset: 'আপনার পিন রিসেট করা হয়েছে। নতুন পিন তৈরি করুন।', pinWrong1: 'ভুল পিন। আর 1 বার চেষ্টা করা যাবে।', pinWrongN: 'ভুল পিন। আর {n} বার চেষ্টা করা যাবে।',
  pinOops: 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।', pinLocked: 'অনেকবার ভুল হয়েছে। {t} পরে আবার চেষ্টা করুন।',
  pinShow: 'পিন দেখান', pinHide: 'পিন লুকান', pinForgot: 'পিন ভুলে গেছেন?', pinChange: 'পিন পরিবর্তন', pinNeedHelp: 'পিন নিয়ে সাহায্য দরকার?',
  pinAria: '৬ সংখ্যার পিন', ok: 'ঠিক আছে',
};

// Not Received reasons: stored and sent in English (the server checks the
// English label); only the label on screen changes.
const REASON_BN: Record<string, string> = {
  'No Statement / No SMS': 'স্টেটমেন্ট নেই / এসএমএস নেই',
  'Incorrect Reference': 'ভুল রেফারেন্স',
  Others: 'অন্যান্য',
};

export type MsT = (k: MsKey, vars?: Record<string, string | number>) => string;

export function useMissingT() {
  const lang = useLang();
  const m: MsT = (k, vars) => {
    let s: string = (lang === 'bn' ? BN[k] : EN[k]) ?? EN[k];
    if (vars) for (const [a, b] of Object.entries(vars)) s = s.split(`{${a}}`).join(String(b));
    return s;
  };
  const reason = (label: string) => (lang === 'bn' ? REASON_BN[label] ?? label : label);
  return { lang, m, reason };
}

