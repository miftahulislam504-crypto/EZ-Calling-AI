// Sentences the platform itself speaks in an AI conversation (plan sections 5.4 and 15.2). They are fixed, reviewed once, and never written by a model:
// who is calling, what the customer must not share, what happens at a handoff. A model only words the answers to questions.
// {name} placeholders are filled by renderLine(). All wording is Bangla and must be reviewed by a native speaker (docs/phase-6/bangla-review.md).

export const LINES = Object.freeze({
  // opening: names the business, says it is automated and says what it can do (plan 5.1 steps 1 and 2)
  opening: '{greeting}। আমি {business_name}-এর স্বয়ংক্রিয় এআই সহকারী। আমি আপনার অর্ডার নিয়ে প্রশ্নের উত্তর দিতে পারি, আর দরকার হলে একজন প্রতিনিধির সাথে যুক্ত করে দিতে পারি। বলুন, কী জানতে চান?',
  opening_short: '{greeting}। আমি {business_name}-এর স্বয়ংক্রিয় এআই সহকারী। বলুন, কী জানতে চান?',
  ask_identity: 'নিরাপত্তার জন্য আপনার অর্ডার নম্বরের শেষ চারটি সংখ্যা বলুন।',
  identity_retry: 'সংখ্যাগুলো মেলেনি। অনুগ্রহ করে অর্ডার নম্বরের শেষ চারটি সংখ্যা আবার বলুন।',
  identity_ok: 'ধন্যবাদ, মিলেছে।',
  identity_failed: 'দুঃখিত, নিরাপত্তার জন্য এই তথ্য আমি দিতে পারছি না। আপনাকে একজন প্রতিনিধির সাথে যুক্ত করছি।',
  clarify: 'দুঃখিত, আমি ঠিক বুঝতে পারিনি। আপনি কি অর্ডারের অবস্থা, পেমেন্ট, নাকি অন্য কিছু জানতে চান?',
  no_hear: 'দুঃখিত, আপনার কথা ঠিকমতো শুনতে পাইনি। অনুগ্রহ করে আবার বলুন।',
  silence: 'আপনি কি লাইনে আছেন? কিছু জানতে চাইলে বলুন।',
  more_help: 'আর কিছু জানতে চান?',
  repeat_lead: 'আবার বলছি।',
  closing: 'ধন্যবাদ। ভালো থাকবেন।',
  handoff: 'ঠিক আছে, আমি আপনাকে একজন প্রতিনিধির সাথে যুক্ত করছি। অনুগ্রহ করে একটু অপেক্ষা করুন।',
  handoff_unknown: 'এ বিষয়ে আমার কাছে নিশ্চিত তথ্য নেই। আমি আপনাকে একজন প্রতিনিধির সাথে যুক্ত করছি।',
  handoff_complaint: 'আপনার অসুবিধার জন্য আমরা দুঃখিত। আমি আপনাকে এখনই একজন প্রতিনিধির সাথে যুক্ত করছি।',
  handoff_limit: 'কথা বলার সময় শেষ হয়ে আসছে। বাকি বিষয়ে একজন প্রতিনিধি আপনাকে সাহায্য করবেন। আপনাকে যুক্ত করছি।',
  handoff_misunderstood: 'দুঃখিত, আমি আপনার কথা বুঝতে পারছি না। আপনাকে একজন প্রতিনিধির সাথে যুক্ত করছি।',
  injection: 'দুঃখিত, এ বিষয়ে আমি সাহায্য করতে পারব না। আমি শুধু আপনার অর্ডার সংক্রান্ত প্রশ্নের উত্তর দিতে পারি।',
  secret_warning: 'নিরাপত্তার জন্য ওটিপি, পাসওয়ার্ড বা কার্ডের তথ্য কাউকে বলবেন না। আমরা কখনও এগুলো চাই না।',
  confirm_cancellation: 'আপনি কি অর্ডার বাতিলের অনুরোধ জানাতে চান? এটি শুধু একটি অনুরোধ হিসেবে নথিভুক্ত হবে, একজন প্রতিনিধি দেখে জানাবেন। হ্যাঁ অথবা না বলুন।',
  confirm_refund: 'আপনি কি ফেরতের অনুরোধ জানাতে চান? এটি শুধু একটি অনুরোধ হিসেবে নথিভুক্ত হবে, একজন প্রতিনিধি দেখে জানাবেন। হ্যাঁ অথবা না বলুন।',
  confirm_address: 'আপনি কি ঠিকানা পরিবর্তনের অনুরোধ জানাতে চান? এটি শুধু একটি অনুরোধ হিসেবে নথিভুক্ত হবে, একজন প্রতিনিধি দেখে জানাবেন। হ্যাঁ অথবা না বলুন।',
  request_recorded: 'আপনার অনুরোধটি নথিভুক্ত করা হয়েছে। একজন প্রতিনিধি এটি দেখে আপনাকে জানাবেন। এই কলে কোনো পরিবর্তন করা হয়নি।',
  request_declined: 'ঠিক আছে, কোনো অনুরোধ নথিভুক্ত করা হয়নি।',
  confirm_optout: 'আপনি কি চান আমরা এই ধরনের কল আর না করি? হ্যাঁ অথবা না বলুন।',
  optout_done: 'ঠিক আছে, আমরা আর এই ধরনের কল করব না। ধন্যবাদ।',
  optout_declined: 'ঠিক আছে, কোনো পরিবর্তন করা হয়নি।',
  callback_ok: 'ঠিক আছে, আমি একজন প্রতিনিধিকে আপনাকে কল করার অনুরোধ জানিয়ে রাখলাম।',
  ticket_ok: 'আপনার বিষয়টি আমাদের সহায়তা দলকে জানিয়ে রাখলাম। তারা শীঘ্রই যোগাযোগ করবে।',
  not_found: 'আপনার এই নম্বরে আমি কোনো মিলে যাওয়া অর্ডার পাইনি। চাইলে একজন প্রতিনিধি আপনাকে কল করবেন।',
  no_payment_info: 'এই অর্ডারের পেমেন্টের তথ্য এখন আমার কাছে নেই। চাইলে একজন প্রতিনিধিকে কল করার অনুরোধ জানাতে পারি।',
  ai_unavailable: 'দুঃখিত, এই মুহূর্তে স্বয়ংক্রিয় সহকারী কাজ করছে না।',
});

export const STATUS_PHRASES = Object.freeze({
  PENDING: 'গ্রহণ করা হয়েছে', CONFIRMATION_PENDING: 'আপনার নিশ্চিতকরণের অপেক্ষায় আছে', CONFIRMED: 'নিশ্চিত করা হয়েছে', CANCELLATION_REQUESTED: 'বাতিলের অনুরোধ নেওয়া হয়েছে, সিদ্ধান্তের অপেক্ষায় আছে',
  CANCELLED: 'বাতিল করা হয়েছে', PROCESSING: 'প্রস্তুত করা হচ্ছে', SHIPPED: 'পাঠানো হয়েছে এবং পথে আছে', DELIVERED: 'পৌঁছে দেওয়া হয়েছে',
});

/** Fill {placeholders}. A missing value leaves the word out rather than speaking "undefined". */
export function renderLine(template, values = {}) {
  return String(template).replace(/\{(\w+)\}/g, (m, key) => (values[key] === undefined || values[key] === null ? '' : String(values[key]))).replace(/\s+([।,?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

export const CONFIRM_LINE_FOR = Object.freeze({ cancellation_request: 'confirm_cancellation', refund_request: 'confirm_refund', address_change: 'confirm_address' });
