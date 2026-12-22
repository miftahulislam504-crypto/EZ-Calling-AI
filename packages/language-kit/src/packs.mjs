// Prompt packs for the fixed order confirmation script, one per language other than Bangla (the Bangla wording lives in contracts/voice.mjs).
// Every pack has the same 13 slots and the same variables as the Bangla one; a test compares them. Regional packs are drafts written without a native
// speaker. They are marked needs_review and cannot be used in live calls until a named person of the workspace signs them off.

export const ENGLISH_PACK = Object.freeze({
  test_notice: 'This is a test call. Please follow the instructions and press the keys.',
  intro: '{greeting}. This is an automated call from {business_name}. We are calling to confirm your order number {order_number}.',
  intro_plain: '{greeting}. This is an automated call from {business_name}. We are calling to confirm your order.',
  order_summary: 'You ordered {item_summary}. The total is {total_amount}.',
  menu: 'To confirm the order, press 1. To speak to customer care, press 2. To ask to cancel the order, press 3.',
  confirmed: 'Thank you. Your order has been confirmed.',
  transfer: 'Please wait. We are connecting you to a customer care representative.',
  transfer_failed: 'Sorry, no representative is available right now. We will call you again later.',
  cancellation_received: 'We have received your request to cancel the order. Our team will check it and let you know.',
  invalid_input: 'Sorry, we did not understand your answer. Please press 1, 2 or 3.',
  no_input: 'We did not receive an answer.',
  goodbye: 'Thank you. Goodbye.',
  fallback: 'We called to confirm something important about your order. Please contact our customer care.',
});

export const SYLHETI_PACK = Object.freeze({
  test_notice: 'এইডা একটা পরীক্ষার কল। দয়া কইরা নির্দেশ মতো বোতাম চাপুইন।',
  intro: '{greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করতাছি। আফনার অর্ডার নম্বর {order_number} নিশ্চিত করার লাগি এই কলডা করা অইছে।',
  intro_plain: '{greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করতাছি। আফনার অর্ডারডা নিশ্চিত করার লাগি এই কলডা করা অইছে।',
  order_summary: 'আফনে {item_summary} অর্ডার করছইন। মোট দাম {total_amount}।',
  menu: 'অর্ডারডা নিশ্চিত করতে এক চাপুইন। কাস্টমার কেয়ারর লগে কতা কইতে দুই চাপুইন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুইন।',
  confirmed: 'ধন্যবাদ। আফনার অর্ডারডা নিশ্চিত করা অইছে।',
  transfer: 'দয়া কইরা অপেক্ষা করুইন। আফনারে কাস্টমার কেয়ার প্রতিনিধির লগে যুক্ত করা অইতাছে।',
  transfer_failed: 'দুঃখিত, এই সময় কুনু প্রতিনিধি কতা কইবার লাগি নাই। আমরা আফনারে পরে আবার কল করমু।',
  cancellation_received: 'আফনার অর্ডার বাতিলের অনুরোধ নেওয়া অইছে। আমাদের প্রতিনিধি বিষয়ডা দেইখ্যা আফনারে জানাইবো।',
  invalid_input: 'দুঃখিত, আফনের উত্তরডা বুঝা যায় নাই। দয়া কইরা এক, দুই নয়তো তিন চাপুইন।',
  no_input: 'আমরা কুনু উত্তর পাই নাই।',
  goodbye: 'ধন্যবাদ। ভালা থাকইন।',
  fallback: 'আফনার অর্ডার নিয়া একটা গুরুত্বপূর্ণ বিষয় নিশ্চিত করার লাগি আমরা কল করছিলাম। দয়া কইরা আমাদের কাস্টমার কেয়ারে যোগাযোগ করুইন।',
});

export const CHITTAGONIAN_PACK = Object.freeze({
  test_notice: 'এইডা একটা পরীক্ষার কল। দয়া গরি নির্দেশ মতে বোতাম চাপেন।',
  intro: '{greeting}। আঁরা {business_name} তুন স্বয়ংক্রিয়ভাবে কল গরিদ্দি। আইন্নের অর্ডার নম্বর {order_number} নিশ্চিত গরার লাই এই কলডা গরা অইয়ে।',
  intro_plain: '{greeting}। আঁরা {business_name} তুন স্বয়ংক্রিয়ভাবে কল গরিদ্দি। আইন্নের অর্ডারডা নিশ্চিত গরার লাই এই কলডা গরা অইয়ে।',
  order_summary: 'আইন্নে {item_summary} অর্ডার গরিয়ে। মোট দাম {total_amount}।',
  menu: 'অর্ডারডা নিশ্চিত গরিবারে এক চাপেন। কাস্টমার কেয়ারর লগে কতা কইবারে দুই চাপেন। অর্ডার বাতিলের অনুরোধ গরিবারে তিন চাপেন।',
  confirmed: 'ধন্যবাদ। আইন্নের অর্ডারডা নিশ্চিত গরা অইয়ে।',
  transfer: 'দয়া গরি অপেক্ষা গরেন। আইন্নেরে কাস্টমার কেয়ার প্রতিনিধির লগে যুক্ত গরা অইদ্দে।',
  transfer_failed: 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কতা কইবার লাই নাই। আঁরা আইন্নেরে পরে আবার কল গরিম।',
  cancellation_received: 'আইন্নের অর্ডার বাতিলের অনুরোধ নেয়া অইয়ে। আঁরার প্রতিনিধি বিষয়ডা দেখি আইন্নেরে জানাইবো।',
  invalid_input: 'দুঃখিত, আইন্নের উত্তরডা বুঝা যায় নাই। দয়া গরি এক, দুই নয়তো তিন চাপেন।',
  no_input: 'আঁরা কোনো উত্তর পাই নাই।',
  goodbye: 'ধন্যবাদ। ভালা থাকেন।',
  fallback: 'আইন্নের অর্ডার নিয়ে একটা গুরুত্বপূর্ণ বিষয় নিশ্চিত গরার লাই আঁরা কল গরিয়িলাম। দয়া গরি আঁরার কাস্টমার কেয়ারে যোগাযোগ গরেন।',
});

export const RANGPURI_PACK = Object.freeze({
  test_notice: 'এইটা একটা পরীক্ষার কল। দয়া করি নির্দেশ মতো বোতাম চাপেন।',
  intro: '{greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করছোং। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্যে এই কলটা করা হইছে।',
  intro_plain: '{greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করছোং। আপনার অর্ডারটা নিশ্চিত করার জন্যে এই কলটা করা হইছে।',
  order_summary: 'আপনি {item_summary} অর্ডার করিছেন। মোট দাম {total_amount}।',
  menu: 'অর্ডারটা নিশ্চিত করির জন্যে এক চাপেন। কাস্টমার কেয়ারের সাথে কথা কবার জন্যে দুই চাপেন। অর্ডার বাতিলের অনুরোধ করির জন্যে তিন চাপেন।',
  confirmed: 'ধন্যবাদ। আপনার অর্ডারটা নিশ্চিত করা হইছে।',
  transfer: 'দয়া করি অপেক্ষা করেন। আপনাক কাস্টমার কেয়ার প্রতিনিধির সাথে যুক্ত করা হচ্ছে।',
  transfer_failed: 'দুঃখিত, এখন কোনো প্রতিনিধি কথা কবার জন্যে নাই। আমরা আপনাক পরে আবার কল করিম।',
  cancellation_received: 'আপনার অর্ডার বাতিলের অনুরোধ নেওয়া হইছে। আমাদের প্রতিনিধি বিষয়টা দেখি আপনাক জানাইবে।',
  invalid_input: 'দুঃখিত, আপনার উত্তরটা বুঝা যায় নাই। দয়া করি এক, দুই নয়তো তিন চাপেন।',
  no_input: 'আমরা কোনো উত্তর পাই নাই।',
  goodbye: 'ধন্যবাদ। ভালো থাকেন।',
  fallback: 'আপনার অর্ডার নিয়া একটা জরুরি বিষয় নিশ্চিত করির জন্যে আমরা কল করিছিলাম। দয়া করি আমাদের কাস্টমার কেয়ারে যোগাযোগ করেন।',
});

/** The built-in wording of every language that is not Bangla. Bangla comes from DEFAULT_PROMPT_TEXT in the contracts. */
export const PROMPT_PACKS = Object.freeze({ en: ENGLISH_PACK, syl: SYLHETI_PACK, ctg: CHITTAGONIAN_PACK, rkt: RANGPURI_PACK });

/** The greeting that opens a call, by language. A campaign that keeps the Bangla default greeting gets the one of the call's language. */
export const GREETINGS = Object.freeze({ bn: 'আসসালামু আলাইকুম', en: 'Hello', syl: 'আসসালামু আলাইকুম', ctg: 'আসসালামু আলাইকুম', rkt: 'আসসালামু আলাইকুম' });

/** What the platform itself says when a workflow has no wording for the moment. Bangla stays in the call flow file; these are the other languages. */
export const SYSTEM_LINE_PACKS = Object.freeze({
  en: { invalid_input: 'Sorry, we did not understand your answer. Please try again.', no_input: 'We did not receive an answer. Please try again.', goodbye: 'Thank you. Goodbye.', transfer_failed: 'Sorry, no representative is available right now. We will call you again soon.' },
  syl: { invalid_input: 'দুঃখিত, আফনের উত্তরডা বুঝা যায় নাই। দয়া কইরা আবার চেষ্টা করুইন।', no_input: 'আমরা কুনু উত্তর পাই নাই। দয়া কইরা আবার চেষ্টা করুইন।', goodbye: 'ধন্যবাদ। ভালা থাকইন।', transfer_failed: 'দুঃখিত, এই সময় কুনু প্রতিনিধি কতা কইবার লাগি নাই। আমরা আফনারে তাড়াতাড়ি কল করমু।' },
  ctg: { invalid_input: 'দুঃখিত, আইন্নের উত্তরডা বুঝা যায় নাই। দয়া গরি আবার চেষ্টা গরেন।', no_input: 'আঁরা কোনো উত্তর পাই নাই। দয়া গরি আবার চেষ্টা গরেন।', goodbye: 'ধন্যবাদ। ভালা থাকেন।', transfer_failed: 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কতা কইবার লাই নাই। আঁরা আইন্নেরে তাড়াতাড়ি কল গরিম।' },
  rkt: { invalid_input: 'দুঃখিত, আপনার উত্তরটা বুঝা যায় নাই। দয়া করি আবার চেষ্টা করেন।', no_input: 'আমরা কোনো উত্তর পাই নাই। দয়া করি আবার চেষ্টা করেন।', goodbye: 'ধন্যবাদ। ভালো থাকেন।', transfer_failed: 'দুঃখিত, এখন কোনো প্রতিনিধি কথা কবার জন্যে নাই। আমরা আপনাক তাড়াতাড়ি কল করিম।' },
});

/** A system line in a language, or null when the language has none (Bangla: the call flow's own lines are used). */
export const systemLine = (language, key) => SYSTEM_LINE_PACKS[language]?.[key] ?? null;
