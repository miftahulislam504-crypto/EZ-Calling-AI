// Voice prompt catalog for the fixed order confirmation IVR (plan sections 4.6 and 4.7). Wording is the Bangla prompt pack in
// docs/phase-0/bangla-prompt-pack.md. A native Bangla speaker must still review every prompt before production use.

/** @typedef {{ key: string, code: string, label: string, variables: string[], collectsDigit?: boolean, staticAudioAllowed: boolean }} PromptSlot */

/** @type {readonly PromptSlot[]} */
export const PROMPT_SLOTS = Object.freeze([
  { key: 'test_notice', code: 'P12', label: 'Test call notice', variables: [], staticAudioAllowed: true },
  { key: 'intro', code: 'P01', label: 'Introduction and purpose', variables: ['greeting', 'business_name', 'order_number'], staticAudioAllowed: false },
  { key: 'intro_plain', code: 'P01B', label: 'Introduction without an order number', variables: ['greeting', 'business_name'], staticAudioAllowed: false },
  { key: 'order_summary', code: 'P02', label: 'Order summary', variables: ['item_summary', 'total_amount'], staticAudioAllowed: false },
  { key: 'menu', code: 'P03', label: 'Main menu (keys 1, 2 and 3)', variables: [], collectsDigit: true, staticAudioAllowed: true },
  { key: 'confirmed', code: 'P04', label: 'Order confirmed', variables: [], staticAudioAllowed: true },
  { key: 'transfer', code: 'P05', label: 'Transfer to customer care', variables: [], staticAudioAllowed: true },
  { key: 'transfer_failed', code: 'P06', label: 'Transfer failed or nobody available', variables: [], staticAudioAllowed: true },
  { key: 'cancellation_received', code: 'P07', label: 'Cancellation request received', variables: [], staticAudioAllowed: true },
  { key: 'invalid_input', code: 'P08', label: 'Invalid key', variables: [], staticAudioAllowed: true },
  { key: 'no_input', code: 'P09', label: 'No key pressed', variables: [], staticAudioAllowed: true },
  { key: 'goodbye', code: 'P10', label: 'Goodbye', variables: [], staticAudioAllowed: true },
  { key: 'fallback', code: 'P11', label: 'Static fallback message', variables: [], staticAudioAllowed: true },
]);
export const PROMPT_SLOT_KEYS = Object.freeze(PROMPT_SLOTS.map((s) => s.key));
export const VOICE_VARIABLES = Object.freeze(['greeting', 'business_name', 'order_number', 'item_summary', 'total_amount']);

export const DEFAULT_PROMPT_TEXT = Object.freeze({
  test_notice: 'এটি একটি পরীক্ষামূলক কল। অনুগ্রহ করে নির্দেশনা অনুযায়ী বোতাম চাপুন।',
  intro: '{greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে।',
  intro_plain: '{greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডারটি নিশ্চিত করার জন্য এই কলটি করা হয়েছে।',
  order_summary: 'আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount}।',
  menu: 'অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন।',
  confirmed: 'ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে।',
  transfer: 'অনুগ্রহ করে অপেক্ষা করুন। আপনাকে কাস্টমার কেয়ার প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে।',
  transfer_failed: 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলার জন্য উপলব্ধ নেই। আমরা আপনাকে পরে আবার কল করব।',
  cancellation_received: 'আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন।',
  invalid_input: 'দুঃখিত, আপনার দেওয়া উত্তরটি বোঝা যায়নি। অনুগ্রহ করে এক, দুই অথবা তিন চাপুন।',
  no_input: 'আমরা কোনো উত্তর পাইনি।',
  goodbye: 'ধন্যবাদ। ভালো থাকবেন।',
  fallback: 'আপনার অর্ডার সম্পর্কে একটি গুরুত্বপূর্ণ বিষয় নিশ্চিত করতে আমরা কল করেছিলাম। অনুগ্রহ করে আমাদের কাস্টমার কেয়ারে যোগাযোগ করুন।',
});

/** Owner decision (2026-11-30): calls open with "আসসালামু আলাইকুম". It can still be changed per campaign. */
export const DEFAULT_GREETING = 'আসসালামু আলাইকুম';
/** The earlier default, kept so a campaign that still holds it can be recognised and moved to the new one. */
export const PREVIOUS_DEFAULT_GREETING = 'হ্যালো';

/** The fixed IVR (Phase 3). Phase 5 replaces it with versioned workflow definitions. */
export const FIXED_IVR = Object.freeze({
  id: 'fixed-order-confirmation', version: 1,
  menuTimeoutSeconds: 8, maxMenuRepeats: 1, transferTimeoutSeconds: 25,
  steps: Object.freeze(['intro', 'order_summary', 'menu']),
});

export const AUDIO_LIMITS = Object.freeze({ maxBytes: 700_000, maxSeconds: 30, recommendedSampleRates: Object.freeze([8000, 16000]), types: Object.freeze(['audio/wav', 'audio/mpeg']) });
