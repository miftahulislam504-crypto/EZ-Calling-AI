import { NODE_TYPES, WORKFLOW_SCHEMA_VERSION } from './catalog.mjs';
import { autoLayout } from './layout.mjs';

// The template library (plan section 3 use cases). Each template is an ordinary definition: installing one creates a draft the owner can edit, test and publish.
// Spoken text is Bangla; everything else on screen is English.

const N = (id, type, config = {}, label) => ({ id, type, label: label ?? NODE_TYPES[type].label, config: type === 'trigger' ? config : { ...NODE_TYPES[type].defaults(), ...config }, position: { x: 0, y: 0 } });
const E = (from, handle, to) => ({ from, handle, to });
const build = (nodes, edges) => autoLayout({ schemaVersion: WORKFLOW_SCHEMA_VERSION, settings: {}, nodes, edges });

const OPEN = '{greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি।';
const THANKS = 'ধন্যবাদ।';
const KEYS = (...pairs) => pairs.map(([digit, label]) => ({ digit, label }));
const MENU = { maxRepeats: 1, timeoutSeconds: 8 };
const dial = (id = 'dial') => N(id, 'place_call', {}, 'Call the customer');
const bye = (id) => N(id, 'end_call', { goodbye: '' }, 'Hang up');
const say = (id, text, label = 'Say') => N(id, 'voice_prompt', { text }, label);
const retry = (target, maxRetries, gapMinutes, busy = gapMinutes) => N('retry', 'retry', { target, maxRetries, gapMinutes, busyGapMinutes: busy }, 'Try again later');
const unreachedEdges = (from = 'dial', to = 'retry') => [E(from, 'no_answer', to), E(from, 'busy', to), E(from, 'failed', to)];

const orderConfirmation = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'order.created' }, 'New order'),
  N('hold', 'wait', { mode: 'delay', minutes: 60 }, 'Wait 60 minutes'),
  N('check', 'condition', { rule: { field: 'order.status', op: 'eq', value: 'PENDING' } }, 'Still waiting?'),
  N('begin', 'update_order', { action: 'start_confirmation' }, 'Start confirmation'),
  dial(),
  say('intro', `${OPEN} আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে। আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount}।`, 'Introduce the order'),
  N('menu', 'dtmf_input', { prompt: 'অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন।', keys: KEYS(['1', 'Confirm'], ['2', 'Agent'], ['3', 'Cancel request']), ...MENU }, 'Confirm, agent or cancel'),
  say('said_ok', 'ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে।', 'Thank the customer'), bye('hangup_ok'),
  N('confirm', 'update_order', { action: 'confirm' }, 'Record confirmation'), N('done_ok', 'end', { outcome: 'confirmed' }, 'Confirmed'),
  N('agent', 'agent_transfer', {}, 'Connect to an agent'), N('done_agent', 'end', { outcome: 'agent_transferred' }, 'Agent took the call'),
  say('said_busy', 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলতে পারছেন না। আমরা শীঘ্রই আপনাকে কল করব।', 'Apologise'), bye('hangup_busy'),
  N('callback', 'schedule_callback', { dueMinutes: 30 }, 'Ask an agent to call back'), N('done_cb', 'end', { outcome: 'agent_callback' }, 'Callback requested'),
  say('said_cancel', 'আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন।', 'Acknowledge request'), bye('hangup_cancel'),
  N('cancel', 'update_order', { action: 'request_cancellation' }, 'Record cancellation request'), N('done_cancel', 'end', { outcome: 'cancellation_requested' }, 'Cancellation requested'),
  retry('dial', 2, 30, 15),
  N('alert', 'notify_staff', { title: 'Customer not reached', body: 'Order {order_number} could not be confirmed by phone. Please contact the customer.', severity: 'warning', roles: ['business_owner', 'business_admin', 'supervisor'] }, 'Tell the team'),
  N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'), N('done_skip', 'end', { outcome: 'not_needed' }, 'Nothing to do'),
], [
  E('start', 'next', 'hold'), E('hold', 'next', 'check'), E('check', 'true', 'begin'), E('check', 'false', 'done_skip'), E('begin', 'done', 'dial'),
  E('dial', 'answered', 'intro'), ...unreachedEdges(), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_ok'), E('said_ok', 'next', 'hangup_ok'), E('hangup_ok', 'next', 'confirm'), E('confirm', 'done', 'done_ok'),
  E('menu', 'key_2', 'agent'), E('agent', 'connected', 'done_agent'), E('agent', 'failed', 'said_busy'), E('said_busy', 'next', 'hangup_busy'), E('hangup_busy', 'next', 'callback'), E('callback', 'next', 'done_cb'),
  E('menu', 'key_3', 'said_cancel'), E('said_cancel', 'next', 'hangup_cancel'), E('hangup_cancel', 'next', 'cancel'), E('cancel', 'done', 'done_cancel'),
  E('retry', 'exhausted', 'alert'), E('alert', 'next', 'done_unreached'),
]);

// Phase 6. The assistant answers questions first; the keypad menu stays the only way an order is confirmed or a cancellation is requested.
// If the assistant cannot start, the call goes through the fixed introduction and the same menu, so a confirmation never depends on the AI.
const aiOrderConfirmation = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'order.created' }, 'New order'),
  N('hold', 'wait', { mode: 'delay', minutes: 60 }, 'Wait 60 minutes'),
  N('check', 'condition', { rule: { field: 'order.status', op: 'eq', value: 'PENDING' } }, 'Still waiting?'),
  N('begin', 'update_order', { action: 'start_confirmation' }, 'Start confirmation'),
  dial(),
  N('ai', 'ai_conversation', { goal: 'order_support', maxTurns: 6, maxSeconds: 150 }, 'Answer questions'),
  say('intro', `${OPEN} আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে। আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount}।`, 'Introduce the order'),
  N('menu', 'dtmf_input', { prompt: 'অর্ডার নম্বর {order_number} নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন।', keys: KEYS(['1', 'Confirm'], ['2', 'Agent'], ['3', 'Cancel request']), ...MENU }, 'Confirm, agent or cancel'),
  say('said_ok', 'ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে।', 'Thank the customer'), bye('hangup_ok'),
  N('confirm', 'update_order', { action: 'confirm' }, 'Record confirmation'), N('done_ok', 'end', { outcome: 'confirmed' }, 'Confirmed'),
  N('agent', 'agent_transfer', {}, 'Connect to an agent'), N('done_agent', 'end', { outcome: 'agent_transferred' }, 'Agent took the call'),
  say('said_busy', 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলতে পারছেন না। আমরা শীঘ্রই আপনাকে কল করব।', 'Apologise'), bye('hangup_busy'),
  N('callback', 'schedule_callback', { dueMinutes: 30 }, 'Ask an agent to call back'), N('done_cb', 'end', { outcome: 'agent_callback' }, 'Callback requested'),
  say('said_cancel', 'আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন।', 'Acknowledge request'), bye('hangup_cancel'),
  N('cancel', 'update_order', { action: 'request_cancellation' }, 'Record cancellation request'), N('done_cancel', 'end', { outcome: 'cancellation_requested' }, 'Cancellation requested'),
  retry('dial', 1, 30, 15),
  N('alert', 'notify_staff', { title: 'Customer not reached', body: 'Order {order_number} could not be confirmed by phone. Please contact the customer.', severity: 'warning', roles: ['business_owner', 'business_admin', 'supervisor'] }, 'Tell the team'),
  N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'), N('done_skip', 'end', { outcome: 'not_needed' }, 'Nothing to do'),
], [
  E('start', 'next', 'hold'), E('hold', 'next', 'check'), E('check', 'true', 'begin'), E('check', 'false', 'done_skip'), E('begin', 'done', 'dial'),
  E('dial', 'answered', 'ai'), ...unreachedEdges(),
  E('ai', 'completed', 'menu'), E('ai', 'handoff', 'agent'), E('ai', 'unavailable', 'intro'), E('ai', 'no_response', 'intro'), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_ok'), E('said_ok', 'next', 'hangup_ok'), E('hangup_ok', 'next', 'confirm'), E('confirm', 'done', 'done_ok'),
  E('menu', 'key_2', 'agent'), E('agent', 'connected', 'done_agent'), E('agent', 'failed', 'said_busy'), E('said_busy', 'next', 'hangup_busy'), E('hangup_busy', 'next', 'callback'), E('callback', 'next', 'done_cb'),
  E('menu', 'key_3', 'said_cancel'), E('said_cancel', 'next', 'hangup_cancel'), E('hangup_cancel', 'next', 'cancel'), E('cancel', 'done', 'done_cancel'),
  E('retry', 'exhausted', 'alert'), E('alert', 'next', 'done_unreached'),
]);

const paymentReminder = () => build([
  N('start', 'trigger', { trigger: 'payment_due', offsetMinutes: -1440 }, 'Payment due soon'),
  N('check', 'condition', { rule: { field: 'event.amount', op: 'gt', value: 0 } }, 'Something is due?'), N('done_skip', 'end', { outcome: 'nothing_due' }, 'Nothing due'),
  dial(), say('intro', `${OPEN} আপনার {due_amount} পরিশোধের শেষ তারিখ {due_date}।`, 'State the amount'),
  N('menu', 'dtmf_input', { prompt: 'পরিশোধ করবেন নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন।', keys: KEYS(['1', 'Will pay'], ['2', 'Agent']), ...MENU }, 'Will pay or need help'),
  say('said_ok', 'ধন্যবাদ। আমরা আপনার প্রতিশ্রুতি নোট করেছি।', 'Thank the customer'), bye('hangup_ok'),
  N('promise', 'update_external', { outcome: 'payment_promised', fields: {} }, 'Tell your system'), N('done_ok', 'end', { outcome: 'payment_promised' }, 'Payment promised'),
  N('agent', 'agent_transfer', {}, 'Connect to an agent'), N('done_agent', 'end', { outcome: 'agent_transferred' }, 'Agent took the call'),
  say('said_busy', 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলতে পারছেন না। আমরা শীঘ্রই আপনাকে কল করব।', 'Apologise'), bye('hangup_busy'),
  N('ticket', 'create_ticket', { title: 'Customer needs help with a payment', description: 'Amount due {due_amount}, due {due_date}.', priority: 'high' }, 'Open a ticket'), N('done_ticket', 'end', { outcome: 'ticket_created' }, 'Ticket created'),
  retry('dial', 1, 240), N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [
  E('start', 'next', 'check'), E('check', 'true', 'dial'), E('check', 'false', 'done_skip'), E('dial', 'answered', 'intro'), ...unreachedEdges(), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_ok'), E('said_ok', 'next', 'hangup_ok'), E('hangup_ok', 'next', 'promise'), E('promise', 'next', 'done_ok'),
  E('menu', 'key_2', 'agent'), E('agent', 'connected', 'done_agent'), E('agent', 'failed', 'said_busy'), E('said_busy', 'next', 'hangup_busy'), E('hangup_busy', 'next', 'ticket'), E('ticket', 'next', 'done_ticket'),
  E('retry', 'exhausted', 'done_unreached'),
]);

const paymentReceived = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'payment.received' }, 'Payment received'),
  dial(), say('thanks', `${OPEN} আপনার {due_amount} পরিশোধ আমরা পেয়েছি। ${THANKS}`, 'Acknowledge payment'), bye('hangup'), N('done', 'end', { outcome: 'acknowledged' }, 'Acknowledged'),
  N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [E('start', 'next', 'dial'), E('dial', 'answered', 'thanks'), E('thanks', 'next', 'hangup'), E('hangup', 'next', 'done'), E('dial', 'no_answer', 'done_unreached'), E('dial', 'busy', 'done_unreached'), E('dial', 'failed', 'done_unreached')]);

const deliveryConfirmation = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'shipment.out_for_delivery' }, 'Out for delivery'),
  dial(), say('intro', `${OPEN} আপনার {order_number} নম্বর অর্ডারটি আজ ডেলিভারির জন্য বের হয়েছে।`, 'Announce delivery'),
  N('menu', 'dtmf_input', { prompt: 'আপনি ডেলিভারি নিতে পারবেন হলে এক চাপুন। পারবেন না হলে দুই চাপুন।', keys: KEYS(['1', 'Available'], ['2', 'Not available']), ...MENU }, 'Available to receive?'),
  say('said_ok', 'ধন্যবাদ। ডেলিভারি প্রতিনিধি শীঘ্রই আপনার কাছে পৌঁছাবেন।', 'Thank the customer'), bye('hangup_ok'), N('update_ok', 'update_external', { outcome: 'delivery_available', fields: {} }, 'Tell your system'), N('done_ok', 'end', { outcome: 'available' }, 'Customer is available'),
  say('said_no', 'ঠিক আছে। আমরা আপনার সাথে যোগাযোগ করে নতুন সময় ঠিক করব।', 'Acknowledge'), bye('hangup_no'), N('callback', 'schedule_callback', { dueMinutes: 60 }, 'Ask an agent to call back'), N('done_no', 'end', { outcome: 'reschedule_requested' }, 'Reschedule requested'),
  retry('dial', 1, 30), N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [
  E('start', 'next', 'dial'), E('dial', 'answered', 'intro'), ...unreachedEdges(), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_ok'), E('said_ok', 'next', 'hangup_ok'), E('hangup_ok', 'next', 'update_ok'), E('update_ok', 'next', 'done_ok'),
  E('menu', 'key_2', 'said_no'), E('said_no', 'next', 'hangup_no'), E('hangup_no', 'next', 'callback'), E('callback', 'next', 'done_no'), E('retry', 'exhausted', 'done_unreached'),
]);

const deliveryFeedback = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'order.delivered' }, 'Order delivered'), N('hold', 'wait', { mode: 'delay', minutes: 120 }, 'Wait 2 hours'),
  dial(), say('intro', `${OPEN} আপনার {order_number} নম্বর অর্ডারটি ডেলিভারির পর আপনার মতামত জানতে চাই।`, 'Ask for feedback'),
  N('menu', 'dtmf_input', { prompt: 'সেবায় সন্তুষ্ট হলে এক চাপুন। মোটামুটি হলে দুই চাপুন। অসন্তুষ্ট হলে তিন চাপুন।', keys: KEYS(['1', 'Satisfied'], ['2', 'Neutral'], ['3', 'Unhappy']), ...MENU }, 'How was it?'),
  say('said_1', 'আপনার মতামতের জন্য ধন্যবাদ।', 'Thank the customer'), bye('hangup_1'), N('rec_1', 'update_external', { outcome: 'satisfied', fields: {} }, 'Tell your system'), N('done_1', 'end', { outcome: 'satisfied' }, 'Satisfied'),
  say('said_2', 'আপনার মতামতের জন্য ধন্যবাদ।', 'Thank the customer'), bye('hangup_2'), N('rec_2', 'update_external', { outcome: 'neutral', fields: {} }, 'Tell your system'), N('done_2', 'end', { outcome: 'neutral' }, 'Neutral'),
  say('said_3', 'অসুবিধার জন্য আমরা দুঃখিত। আমাদের প্রতিনিধি আপনার সাথে যোগাযোগ করবেন।', 'Apologise'), bye('hangup_3'),
  N('ticket', 'create_ticket', { title: 'Unhappy customer after delivery of order {order_number}', description: 'The customer pressed 3 in the delivery survey.', priority: 'high' }, 'Open a ticket'),
  N('alert', 'notify_staff', { title: 'Unhappy customer', body: 'Order {order_number} received a low rating. A ticket was opened.', severity: 'warning', roles: ['business_owner', 'business_admin', 'supervisor'] }, 'Tell the team'), N('done_3', 'end', { outcome: 'unhappy' }, 'Unhappy'),
  N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [
  E('start', 'next', 'hold'), E('hold', 'next', 'dial'), E('dial', 'answered', 'intro'), E('dial', 'no_answer', 'done_unreached'), E('dial', 'busy', 'done_unreached'), E('dial', 'failed', 'done_unreached'), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_1'), E('said_1', 'next', 'hangup_1'), E('hangup_1', 'next', 'rec_1'), E('rec_1', 'next', 'done_1'),
  E('menu', 'key_2', 'said_2'), E('said_2', 'next', 'hangup_2'), E('hangup_2', 'next', 'rec_2'), E('rec_2', 'next', 'done_2'),
  E('menu', 'key_3', 'said_3'), E('said_3', 'next', 'hangup_3'), E('hangup_3', 'next', 'ticket'), E('ticket', 'next', 'alert'), E('alert', 'next', 'done_3'),
]);

const appointmentReminder = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'appointment.upcoming' }, 'Appointment coming up'), N('hold', 'wait', { mode: 'until_field', field: 'event.starts_at', offsetMinutes: -120 }, 'Wait until 2 hours before'),
  dial(), say('intro', `${OPEN} আপনার {appointment_time} এ একটি অ্যাপয়েন্টমেন্ট আছে।`, 'Remind the customer'),
  N('menu', 'dtmf_input', { prompt: 'আসতে পারবেন নিশ্চিত করতে এক চাপুন। সময় পরিবর্তন করতে চাইলে দুই চাপুন।', keys: KEYS(['1', 'Confirm'], ['2', 'Reschedule']), ...MENU }, 'Confirm or reschedule'),
  say('said_ok', 'ধন্যবাদ। আপনার অ্যাপয়েন্টমেন্ট নিশ্চিত করা হয়েছে।', 'Thank the customer'), bye('hangup_ok'), N('rec', 'update_external', { outcome: 'appointment_confirmed', fields: {} }, 'Tell your system'), N('done_ok', 'end', { outcome: 'confirmed' }, 'Confirmed'),
  say('said_re', 'ঠিক আছে। আমাদের প্রতিনিধি আপনাকে কল করে নতুন সময় ঠিক করবেন।', 'Acknowledge'), bye('hangup_re'), N('callback', 'schedule_callback', { dueMinutes: 30 }, 'Ask an agent to call back'), N('done_re', 'end', { outcome: 'reschedule_requested' }, 'Reschedule requested'),
  retry('dial', 1, 20), N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [
  E('start', 'next', 'hold'), E('hold', 'next', 'dial'), E('dial', 'answered', 'intro'), ...unreachedEdges(), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_ok'), E('said_ok', 'next', 'hangup_ok'), E('hangup_ok', 'next', 'rec'), E('rec', 'next', 'done_ok'),
  E('menu', 'key_2', 'said_re'), E('said_re', 'next', 'hangup_re'), E('hangup_re', 'next', 'callback'), E('callback', 'next', 'done_re'), E('retry', 'exhausted', 'done_unreached'),
]);

const bookingConfirmation = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'booking.created' }, 'New booking'),
  dial(), say('intro', `${OPEN} আপনার বুকিং {reference} নিশ্চিত করার জন্য এই কলটি করা হয়েছে।`, 'Introduce the booking'),
  N('menu', 'dtmf_input', { prompt: 'বুকিং নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন।', keys: KEYS(['1', 'Confirm'], ['2', 'Agent']), ...MENU }, 'Confirm or talk to an agent'),
  say('said_ok', 'ধন্যবাদ। আপনার বুকিং নিশ্চিত করা হয়েছে।', 'Thank the customer'), bye('hangup_ok'), N('rec', 'update_external', { outcome: 'booking_confirmed', fields: {} }, 'Tell your system'), N('done_ok', 'end', { outcome: 'confirmed' }, 'Confirmed'),
  N('agent', 'agent_transfer', {}, 'Connect to an agent'), N('done_agent', 'end', { outcome: 'agent_transferred' }, 'Agent took the call'),
  say('said_busy', 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলতে পারছেন না। আমরা শীঘ্রই আপনাকে কল করব।', 'Apologise'), bye('hangup_busy'), N('callback', 'schedule_callback', { dueMinutes: 30 }, 'Ask an agent to call back'), N('done_cb', 'end', { outcome: 'agent_callback' }, 'Callback requested'),
  retry('dial', 2, 30, 15), N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [
  E('start', 'next', 'dial'), E('dial', 'answered', 'intro'), ...unreachedEdges(), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_ok'), E('said_ok', 'next', 'hangup_ok'), E('hangup_ok', 'next', 'rec'), E('rec', 'next', 'done_ok'),
  E('menu', 'key_2', 'agent'), E('agent', 'connected', 'done_agent'), E('agent', 'failed', 'said_busy'), E('said_busy', 'next', 'hangup_busy'), E('hangup_busy', 'next', 'callback'), E('callback', 'next', 'done_cb'), E('retry', 'exhausted', 'done_unreached'),
]);

const serviceFollowup = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'service.completed' }, 'Service completed'), N('hold', 'wait', { mode: 'delay', minutes: 1440 }, 'Wait one day'),
  dial(), say('intro', `${OPEN} আমাদের সেবা সম্পর্কে আপনার মতামত জানতে চাই।`, 'Ask for feedback'),
  N('menu', 'dtmf_input', { prompt: 'সেবায় সন্তুষ্ট হলে এক চাপুন। সহায়তা প্রয়োজন হলে দুই চাপুন।', keys: KEYS(['1', 'Satisfied'], ['2', 'Needs help']), ...MENU }, 'Satisfied or needs help'),
  say('said_ok', 'আপনার মতামতের জন্য ধন্যবাদ।', 'Thank the customer'), bye('hangup_ok'), N('rec', 'update_external', { outcome: 'satisfied', fields: {} }, 'Tell your system'), N('done_ok', 'end', { outcome: 'satisfied' }, 'Satisfied'),
  N('agent', 'agent_transfer', {}, 'Connect to an agent'), N('done_agent', 'end', { outcome: 'agent_transferred' }, 'Agent took the call'),
  say('said_busy', 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলতে পারছেন না। আমরা আপনার জন্য একটি সহায়তা অনুরোধ খুলছি।', 'Apologise'), bye('hangup_busy'),
  N('ticket', 'create_ticket', { title: 'Customer needs help after a service', description: 'The customer asked for help in the follow-up call.', priority: 'normal' }, 'Open a ticket'), N('done_ticket', 'end', { outcome: 'ticket_created' }, 'Ticket created'),
  N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [
  E('start', 'next', 'hold'), E('hold', 'next', 'dial'), E('dial', 'answered', 'intro'), E('dial', 'no_answer', 'done_unreached'), E('dial', 'busy', 'done_unreached'), E('dial', 'failed', 'done_unreached'), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'said_ok'), E('said_ok', 'next', 'hangup_ok'), E('hangup_ok', 'next', 'rec'), E('rec', 'next', 'done_ok'),
  E('menu', 'key_2', 'agent'), E('agent', 'connected', 'done_agent'), E('agent', 'failed', 'said_busy'), E('said_busy', 'next', 'hangup_busy'), E('hangup_busy', 'next', 'ticket'), E('ticket', 'next', 'done_ticket'),
]);

const abandonedCheckout = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'checkout.abandoned' }, 'Checkout abandoned'),
  N('consent', 'condition', { rule: { field: 'customer.consent_promotional', op: 'is_true' } }, 'Agreed to promotional contact?'), N('done_none', 'end', { outcome: 'no_consent' }, 'No consent'),
  N('hold', 'wait', { mode: 'delay', minutes: 60 }, 'Wait one hour'), dial(), say('intro', `${OPEN} আপনি {item_summary} কার্টে রেখে গেছেন। কেনাকাটা সম্পন্ন করতে সহায়তা লাগলে জানান।`, 'Mention the cart'),
  N('menu', 'dtmf_input', { prompt: 'সহায়তা পেতে এক চাপুন। আর কল না পেতে চাইলে দুই চাপুন।', keys: KEYS(['1', 'Wants help'], ['2', 'Stop calls']), ...MENU }, 'Help or stop calls'),
  N('agent', 'agent_transfer', {}, 'Connect to an agent'), N('done_agent', 'end', { outcome: 'agent_transferred' }, 'Agent took the call'),
  say('said_busy', 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলতে পারছেন না। আমরা পরে আপনাকে কল করব।', 'Apologise'), bye('hangup_busy'), N('callback', 'schedule_callback', { dueMinutes: 120 }, 'Ask an agent to call back'), N('done_cb', 'end', { outcome: 'agent_callback' }, 'Callback requested'),
  say('said_stop', 'ঠিক আছে। আমরা আর এ ধরনের কল করব না।', 'Acknowledge'), bye('hangup_stop'), N('optout', 'update_customer', { action: 'opt_out' }, 'Record opt-out'), N('done_stop', 'end', { outcome: 'opted_out' }, 'Opted out'),
  N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [
  E('start', 'next', 'consent'), E('consent', 'true', 'hold'), E('consent', 'false', 'done_none'), E('hold', 'next', 'dial'), E('dial', 'answered', 'intro'),
  E('dial', 'no_answer', 'done_unreached'), E('dial', 'busy', 'done_unreached'), E('dial', 'failed', 'done_unreached'), E('intro', 'next', 'menu'),
  E('menu', 'key_1', 'agent'), E('agent', 'connected', 'done_agent'), E('agent', 'failed', 'said_busy'), E('said_busy', 'next', 'hangup_busy'), E('hangup_busy', 'next', 'callback'), E('callback', 'next', 'done_cb'),
  E('menu', 'key_2', 'said_stop'), E('said_stop', 'next', 'hangup_stop'), E('hangup_stop', 'next', 'optout'), E('optout', 'next', 'done_stop'),
]);

const customerCallback = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'callback.requested' }, 'Callback requested'),
  N('alert', 'notify_staff', { title: 'Callback requested', body: 'A customer asked for a callback. It is scheduled for an agent.', severity: 'info', roles: ['business_owner', 'business_admin', 'supervisor', 'agent'] }, 'Tell the team'),
  N('callback', 'schedule_callback', { dueMinutes: 30 }, 'Schedule the callback'), N('done', 'end', { outcome: 'callback_scheduled' }, 'Callback scheduled'),
], [E('start', 'next', 'alert'), E('alert', 'next', 'callback'), E('callback', 'next', 'done')]);

/** @type {readonly { key: string, name: string, useCase: string, description: string, purpose: 'transactional' | 'promotional', trigger: string, requires: string[], build: () => any }[]} */
export const WORKFLOW_TEMPLATES = Object.freeze([
  { key: 'order_confirmation', name: 'Order confirmation', useCase: 'Order confirmation', description: 'Waits 60 minutes after a new order, calls the customer, and lets them confirm, talk to an agent or ask to cancel. Retries when nobody answers.', purpose: 'transactional', trigger: 'order.created', requires: ['Order events from your website'], build: orderConfirmation },
  { key: 'payment_reminder', name: 'Payment reminder', useCase: 'Payment reminder', description: 'Calls a day before a payment is due to say the amount and date, and records a promise to pay or a request for help.', purpose: 'transactional', trigger: 'payment.due', requires: ['payment.due events with customer, amount and due_at'], build: paymentReminder },
  { key: 'payment_received', name: 'Payment acknowledgement', useCase: 'Payment received', description: 'Calls to thank the customer when a payment arrives.', purpose: 'transactional', trigger: 'payment.received', requires: ['payment.received events with customer and amount'], build: paymentReceived },
  { key: 'delivery_confirmation', name: 'Delivery confirmation', useCase: 'Delivery confirmation', description: 'Calls when a parcel is out for delivery and asks whether the customer can receive it.', purpose: 'transactional', trigger: 'shipment.out_for_delivery', requires: ['shipment.out_for_delivery events with customer and order_id'], build: deliveryConfirmation },
  { key: 'delivery_feedback', name: 'Delivery feedback survey', useCase: 'Delivery feedback', description: 'Two hours after delivery, asks for a rating. An unhappy rating opens a ticket and alerts the team.', purpose: 'transactional', trigger: 'order.delivered', requires: ['Order events from your website'], build: deliveryFeedback },
  { key: 'appointment_reminder', name: 'Appointment reminder', useCase: 'Appointment reminder', description: 'Calls two hours before an appointment. The customer confirms or asks to reschedule.', purpose: 'transactional', trigger: 'appointment.upcoming', requires: ['appointment.upcoming events with customer and starts_at'], build: appointmentReminder },
  { key: 'booking_confirmation', name: 'Booking confirmation', useCase: 'Booking confirmation', description: 'Calls after a booking is created so the customer can confirm or speak to an agent.', purpose: 'transactional', trigger: 'booking.created', requires: ['booking.created events with customer and reference'], build: bookingConfirmation },
  { key: 'service_followup', name: 'Service follow-up', useCase: 'Service follow-up', description: 'The day after a service, asks if the customer is satisfied and opens a ticket if they need help.', purpose: 'transactional', trigger: 'service.completed', requires: ['service.completed events with customer'], build: serviceFollowup },
  { key: 'abandoned_checkout', name: 'Abandoned checkout reminder', useCase: 'Abandoned checkout', description: 'Only for customers who agreed to promotional contact. Offers help, and honours a request to stop calling.', purpose: 'promotional', trigger: 'checkout.abandoned', requires: ['checkout.abandoned events with customer and consent', 'Promotional consent on the customer'], build: abandonedCheckout },
  { key: 'customer_callback', name: 'Customer callback', useCase: 'Customer callback', description: 'Turns a callback request into a scheduled agent callback and tells the team.', purpose: 'transactional', trigger: 'callback.requested', requires: ['callback.requested events with customer'], build: customerCallback },
  { key: 'ai_order_confirmation', name: 'Order confirmation with AI assistant', useCase: 'Order confirmation', description: 'Like order confirmation, but an AI assistant first answers the customer\'s questions about the order. Confirming and cancelling stay on the keypad. If the assistant is off or cannot start, the normal introduction and menu run.', purpose: 'transactional', trigger: 'order.created', requires: ['Order events from your website', 'The AI assistant switched on (Voice Studio, AI assistant)'], build: aiOrderConfirmation },
]);

export const templateByKey = (key) => WORKFLOW_TEMPLATES.find((t) => t.key === key) ?? null;
