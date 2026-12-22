# Language review sheet

Everything the platform says in a language other than standard Bangla is listed here, exactly as it is in the code. The wording of English and of the three regional varieties
was written by the build team with no native speaker. Regional wording in particular is an approximation of speech that is mostly not written down.

Live calls use a regional variety only after a named person of the workspace records a review on the Languages tab of Voice Studio. Test calls use it at once. Give this sheet to a native speaker of each variety.

## What to check

- Would a person from that region say it this way on the phone? Is it natural, polite and not comic?
- Is the level of respect right for a stranger calling about an order?
- Does the wording keep the same meaning as the standard Bangla line next to it (who is calling, what is asked, which key does what)?
- Is any word likely to be misheard on a poor line, or misread by the standard Bangla voice that speaks it? Add such words to the pronunciation dictionary in Voice Studio.
- Is the spelling in Bangla script the one a reader from the region would expect?

Placeholders in curly braces are filled in by the platform: `{greeting}`, `{business_name}`, `{order_number}`, `{item_summary}`, `{total_amount}`.

## Greeting at the start of a call

| Language | Greeting |
|---|---|
| Bangla | আসসালামু আলাইকুম |
| English | Hello |
| Sylheti | আসসালামু আলাইকুম |
| Chittagonian | আসসালামু আলাইকুম |
| Rangpuri | আসসালামু আলাইকুম |

## English (English), Worldwide

For customers who ask for English. The AI assistant does not speak English; the keypad menu is used.

### Fixed prompts

| Prompt | Standard Bangla | English |
|---|---|---|
| Test call notice (`test_notice`) | এটি একটি পরীক্ষামূলক কল। অনুগ্রহ করে নির্দেশনা অনুযায়ী বোতাম চাপুন। | This is a test call. Please follow the instructions and press the keys. |
| Introduction and purpose (`intro`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}. This is an automated call from {business_name}. We are calling to confirm your order number {order_number}. |
| Introduction without an order number (`intro_plain`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডারটি নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}. This is an automated call from {business_name}. We are calling to confirm your order. |
| Order summary (`order_summary`) | আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount}। | You ordered {item_summary}. The total is {total_amount}. |
| Main menu (keys 1, 2 and 3) (`menu`) | অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন। | To confirm the order, press 1. To speak to customer care, press 2. To ask to cancel the order, press 3. |
| Order confirmed (`confirmed`) | ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে। | Thank you. Your order has been confirmed. |
| Transfer to customer care (`transfer`) | অনুগ্রহ করে অপেক্ষা করুন। আপনাকে কাস্টমার কেয়ার প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে। | Please wait. We are connecting you to a customer care representative. |
| Transfer failed or nobody available (`transfer_failed`) | দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলার জন্য উপলব্ধ নেই। আমরা আপনাকে পরে আবার কল করব। | Sorry, no representative is available right now. We will call you again later. |
| Cancellation request received (`cancellation_received`) | আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন। | We have received your request to cancel the order. Our team will check it and let you know. |
| Invalid key (`invalid_input`) | দুঃখিত, আপনার দেওয়া উত্তরটি বোঝা যায়নি। অনুগ্রহ করে এক, দুই অথবা তিন চাপুন। | Sorry, we did not understand your answer. Please press 1, 2 or 3. |
| No key pressed (`no_input`) | আমরা কোনো উত্তর পাইনি। | We did not receive an answer. |
| Goodbye (`goodbye`) | ধন্যবাদ। ভালো থাকবেন। | Thank you. Goodbye. |
| Static fallback message (`fallback`) | আপনার অর্ডার সম্পর্কে একটি গুরুত্বপূর্ণ বিষয় নিশ্চিত করতে আমরা কল করেছিলাম। অনুগ্রহ করে আমাদের কাস্টমার কেয়ারে যোগাযোগ করুন। | We called to confirm something important about your order. Please contact our customer care. |

### Lines the platform speaks itself

| Moment | English |
|---|---|
| `invalid_input` | Sorry, we did not understand your answer. Please try again. |
| `no_input` | We did not receive an answer. Please try again. |
| `goodbye` | Thank you. Goodbye. |
| `transfer_failed` | Sorry, no representative is available right now. We will call you again soon. |

## Sylheti (সিলেটি), Sylhet division

Wording is Sylheti written in Bangla script. It is read by the standard Bangla voice. Draft: needs a native Sylheti speaker before live use.

### Fixed prompts

| Prompt | Standard Bangla | Sylheti |
|---|---|---|
| Test call notice (`test_notice`) | এটি একটি পরীক্ষামূলক কল। অনুগ্রহ করে নির্দেশনা অনুযায়ী বোতাম চাপুন। | এইডা একটা পরীক্ষার কল। দয়া কইরা নির্দেশ মতো বোতাম চাপুইন। |
| Introduction and purpose (`intro`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করতাছি। আফনার অর্ডার নম্বর {order_number} নিশ্চিত করার লাগি এই কলডা করা অইছে। |
| Introduction without an order number (`intro_plain`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডারটি নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করতাছি। আফনার অর্ডারডা নিশ্চিত করার লাগি এই কলডা করা অইছে। |
| Order summary (`order_summary`) | আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount}। | আফনে {item_summary} অর্ডার করছইন। মোট দাম {total_amount}। |
| Main menu (keys 1, 2 and 3) (`menu`) | অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন। | অর্ডারডা নিশ্চিত করতে এক চাপুইন। কাস্টমার কেয়ারর লগে কতা কইতে দুই চাপুইন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুইন। |
| Order confirmed (`confirmed`) | ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে। | ধন্যবাদ। আফনার অর্ডারডা নিশ্চিত করা অইছে। |
| Transfer to customer care (`transfer`) | অনুগ্রহ করে অপেক্ষা করুন। আপনাকে কাস্টমার কেয়ার প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে। | দয়া কইরা অপেক্ষা করুইন। আফনারে কাস্টমার কেয়ার প্রতিনিধির লগে যুক্ত করা অইতাছে। |
| Transfer failed or nobody available (`transfer_failed`) | দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলার জন্য উপলব্ধ নেই। আমরা আপনাকে পরে আবার কল করব। | দুঃখিত, এই সময় কুনু প্রতিনিধি কতা কইবার লাগি নাই। আমরা আফনারে পরে আবার কল করমু। |
| Cancellation request received (`cancellation_received`) | আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন। | আফনার অর্ডার বাতিলের অনুরোধ নেওয়া অইছে। আমাদের প্রতিনিধি বিষয়ডা দেইখ্যা আফনারে জানাইবো। |
| Invalid key (`invalid_input`) | দুঃখিত, আপনার দেওয়া উত্তরটি বোঝা যায়নি। অনুগ্রহ করে এক, দুই অথবা তিন চাপুন। | দুঃখিত, আফনের উত্তরডা বুঝা যায় নাই। দয়া কইরা এক, দুই নয়তো তিন চাপুইন। |
| No key pressed (`no_input`) | আমরা কোনো উত্তর পাইনি। | আমরা কুনু উত্তর পাই নাই। |
| Goodbye (`goodbye`) | ধন্যবাদ। ভালো থাকবেন। | ধন্যবাদ। ভালা থাকইন। |
| Static fallback message (`fallback`) | আপনার অর্ডার সম্পর্কে একটি গুরুত্বপূর্ণ বিষয় নিশ্চিত করতে আমরা কল করেছিলাম। অনুগ্রহ করে আমাদের কাস্টমার কেয়ারে যোগাযোগ করুন। | আফনার অর্ডার নিয়া একটা গুরুত্বপূর্ণ বিষয় নিশ্চিত করার লাগি আমরা কল করছিলাম। দয়া কইরা আমাদের কাস্টমার কেয়ারে যোগাযোগ করুইন। |

### Lines the platform speaks itself

| Moment | Sylheti |
|---|---|
| `invalid_input` | দুঃখিত, আফনের উত্তরডা বুঝা যায় নাই। দয়া কইরা আবার চেষ্টা করুইন। |
| `no_input` | আমরা কুনু উত্তর পাই নাই। দয়া কইরা আবার চেষ্টা করুইন। |
| `goodbye` | ধন্যবাদ। ভালা থাকইন। |
| `transfer_failed` | দুঃখিত, এই সময় কুনু প্রতিনিধি কতা কইবার লাগি নাই। আমরা আফনারে তাড়াতাড়ি কল করমু। |

## Chittagonian (চাটগাঁইয়া), Chattogram division

Wording is Chittagonian written in Bangla script. It is read by the standard Bangla voice. Draft: needs a native speaker before live use.

### Fixed prompts

| Prompt | Standard Bangla | Chittagonian |
|---|---|---|
| Test call notice (`test_notice`) | এটি একটি পরীক্ষামূলক কল। অনুগ্রহ করে নির্দেশনা অনুযায়ী বোতাম চাপুন। | এইডা একটা পরীক্ষার কল। দয়া গরি নির্দেশ মতে বোতাম চাপেন। |
| Introduction and purpose (`intro`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}। আঁরা {business_name} তুন স্বয়ংক্রিয়ভাবে কল গরিদ্দি। আইন্নের অর্ডার নম্বর {order_number} নিশ্চিত গরার লাই এই কলডা গরা অইয়ে। |
| Introduction without an order number (`intro_plain`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডারটি নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}। আঁরা {business_name} তুন স্বয়ংক্রিয়ভাবে কল গরিদ্দি। আইন্নের অর্ডারডা নিশ্চিত গরার লাই এই কলডা গরা অইয়ে। |
| Order summary (`order_summary`) | আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount}। | আইন্নে {item_summary} অর্ডার গরিয়ে। মোট দাম {total_amount}। |
| Main menu (keys 1, 2 and 3) (`menu`) | অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন। | অর্ডারডা নিশ্চিত গরিবারে এক চাপেন। কাস্টমার কেয়ারর লগে কতা কইবারে দুই চাপেন। অর্ডার বাতিলের অনুরোধ গরিবারে তিন চাপেন। |
| Order confirmed (`confirmed`) | ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে। | ধন্যবাদ। আইন্নের অর্ডারডা নিশ্চিত গরা অইয়ে। |
| Transfer to customer care (`transfer`) | অনুগ্রহ করে অপেক্ষা করুন। আপনাকে কাস্টমার কেয়ার প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে। | দয়া গরি অপেক্ষা গরেন। আইন্নেরে কাস্টমার কেয়ার প্রতিনিধির লগে যুক্ত গরা অইদ্দে। |
| Transfer failed or nobody available (`transfer_failed`) | দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলার জন্য উপলব্ধ নেই। আমরা আপনাকে পরে আবার কল করব। | দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কতা কইবার লাই নাই। আঁরা আইন্নেরে পরে আবার কল গরিম। |
| Cancellation request received (`cancellation_received`) | আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন। | আইন্নের অর্ডার বাতিলের অনুরোধ নেয়া অইয়ে। আঁরার প্রতিনিধি বিষয়ডা দেখি আইন্নেরে জানাইবো। |
| Invalid key (`invalid_input`) | দুঃখিত, আপনার দেওয়া উত্তরটি বোঝা যায়নি। অনুগ্রহ করে এক, দুই অথবা তিন চাপুন। | দুঃখিত, আইন্নের উত্তরডা বুঝা যায় নাই। দয়া গরি এক, দুই নয়তো তিন চাপেন। |
| No key pressed (`no_input`) | আমরা কোনো উত্তর পাইনি। | আঁরা কোনো উত্তর পাই নাই। |
| Goodbye (`goodbye`) | ধন্যবাদ। ভালো থাকবেন। | ধন্যবাদ। ভালা থাকেন। |
| Static fallback message (`fallback`) | আপনার অর্ডার সম্পর্কে একটি গুরুত্বপূর্ণ বিষয় নিশ্চিত করতে আমরা কল করেছিলাম। অনুগ্রহ করে আমাদের কাস্টমার কেয়ারে যোগাযোগ করুন। | আইন্নের অর্ডার নিয়ে একটা গুরুত্বপূর্ণ বিষয় নিশ্চিত গরার লাই আঁরা কল গরিয়িলাম। দয়া গরি আঁরার কাস্টমার কেয়ারে যোগাযোগ গরেন। |

### Lines the platform speaks itself

| Moment | Chittagonian |
|---|---|
| `invalid_input` | দুঃখিত, আইন্নের উত্তরডা বুঝা যায় নাই। দয়া গরি আবার চেষ্টা গরেন। |
| `no_input` | আঁরা কোনো উত্তর পাই নাই। দয়া গরি আবার চেষ্টা গরেন। |
| `goodbye` | ধন্যবাদ। ভালা থাকেন। |
| `transfer_failed` | দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কতা কইবার লাই নাই। আঁরা আইন্নেরে তাড়াতাড়ি কল গরিম। |

## Rangpuri (রংপুরী), Rangpur division

Wording is Rangpuri written in Bangla script. It is read by the standard Bangla voice. Draft: needs a native speaker before live use.

### Fixed prompts

| Prompt | Standard Bangla | Rangpuri |
|---|---|---|
| Test call notice (`test_notice`) | এটি একটি পরীক্ষামূলক কল। অনুগ্রহ করে নির্দেশনা অনুযায়ী বোতাম চাপুন। | এইটা একটা পরীক্ষার কল। দয়া করি নির্দেশ মতো বোতাম চাপেন। |
| Introduction and purpose (`intro`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করছোং। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্যে এই কলটা করা হইছে। |
| Introduction without an order number (`intro_plain`) | {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডারটি নিশ্চিত করার জন্য এই কলটি করা হয়েছে। | {greeting}। আমরা {business_name} থাকি স্বয়ংক্রিয়ভাবে কল করছোং। আপনার অর্ডারটা নিশ্চিত করার জন্যে এই কলটা করা হইছে। |
| Order summary (`order_summary`) | আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount}। | আপনি {item_summary} অর্ডার করিছেন। মোট দাম {total_amount}। |
| Main menu (keys 1, 2 and 3) (`menu`) | অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন। | অর্ডারটা নিশ্চিত করির জন্যে এক চাপেন। কাস্টমার কেয়ারের সাথে কথা কবার জন্যে দুই চাপেন। অর্ডার বাতিলের অনুরোধ করির জন্যে তিন চাপেন। |
| Order confirmed (`confirmed`) | ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে। | ধন্যবাদ। আপনার অর্ডারটা নিশ্চিত করা হইছে। |
| Transfer to customer care (`transfer`) | অনুগ্রহ করে অপেক্ষা করুন। আপনাকে কাস্টমার কেয়ার প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে। | দয়া করি অপেক্ষা করেন। আপনাক কাস্টমার কেয়ার প্রতিনিধির সাথে যুক্ত করা হচ্ছে। |
| Transfer failed or nobody available (`transfer_failed`) | দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলার জন্য উপলব্ধ নেই। আমরা আপনাকে পরে আবার কল করব। | দুঃখিত, এখন কোনো প্রতিনিধি কথা কবার জন্যে নাই। আমরা আপনাক পরে আবার কল করিম। |
| Cancellation request received (`cancellation_received`) | আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন। | আপনার অর্ডার বাতিলের অনুরোধ নেওয়া হইছে। আমাদের প্রতিনিধি বিষয়টা দেখি আপনাক জানাইবে। |
| Invalid key (`invalid_input`) | দুঃখিত, আপনার দেওয়া উত্তরটি বোঝা যায়নি। অনুগ্রহ করে এক, দুই অথবা তিন চাপুন। | দুঃখিত, আপনার উত্তরটা বুঝা যায় নাই। দয়া করি এক, দুই নয়তো তিন চাপেন। |
| No key pressed (`no_input`) | আমরা কোনো উত্তর পাইনি। | আমরা কোনো উত্তর পাই নাই। |
| Goodbye (`goodbye`) | ধন্যবাদ। ভালো থাকবেন। | ধন্যবাদ। ভালো থাকেন। |
| Static fallback message (`fallback`) | আপনার অর্ডার সম্পর্কে একটি গুরুত্বপূর্ণ বিষয় নিশ্চিত করতে আমরা কল করেছিলাম। অনুগ্রহ করে আমাদের কাস্টমার কেয়ারে যোগাযোগ করুন। | আপনার অর্ডার নিয়া একটা জরুরি বিষয় নিশ্চিত করির জন্যে আমরা কল করিছিলাম। দয়া করি আমাদের কাস্টমার কেয়ারে যোগাযোগ করেন। |

### Lines the platform speaks itself

| Moment | Rangpuri |
|---|---|
| `invalid_input` | দুঃখিত, আপনার উত্তরটা বুঝা যায় নাই। দয়া করি আবার চেষ্টা করেন। |
| `no_input` | আমরা কোনো উত্তর পাই নাই। দয়া করি আবার চেষ্টা করেন। |
| `goodbye` | ধন্যবাদ। ভালো থাকেন। |
| `transfer_failed` | দুঃখিত, এখন কোনো প্রতিনিধি কথা কবার জন্যে নাই। আমরা আপনাক তাড়াতাড়ি কল করিম। |

## Review record

| Language | Reviewer | Region or dialect | Date | What was changed |
|---|---|---|---|---|
| | | | | |
