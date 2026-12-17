# Voice Automation Platform
## Advanced Product Strategy, System Architecture & Implementation Master Plan

**Product type:** API-first, multi-tenant Voice Automation Platform  
**Initial deployment:** Private platform for the owner's Custom E-commerce Website  
**Expansion model:** Multi-business SaaS  
**Primary market/language:** Bangladesh / Bangla first, multilingual-ready  
**Core capability:** Event-triggered outbound calls, IVR, agent handoff, AI-assisted conversations, workflow automation, analytics and usage-based billing  
**Architecture approach:** Modular monolith first, event-driven components and independently scalable workers

---

# 1. Product Vision & Design Principles

একটি configurable platform তৈরি হবে যেখানে ব্যবসা তাদের website, CRM, ERP, order system বা অন্য software থেকে event পাঠাবে। Platform সেই event অনুযায়ী voice call, IVR, AI conversation, agent transfer, SMS/WhatsApp follow-up এবং business-system update পরিচালনা করবে।

এটি শুধু auto order confirmation software হবে না; ভবিষ্যতে বিভিন্ন ধরনের business communication workflow পরিচালনার একটি automation engine হবে।

## 1.1 Core Design Principles

1. **API-first:** সব গুরুত্বপূর্ণ কাজ API দিয়ে করা যাবে; Dashboard হবে management interface।
2. **Multi-tenant by design:** শুরু থেকেই business data isolation নিশ্চিত করতে হবে, যদিও প্রথমে একটি business ব্যবহার করবে।
3. **Provider-independent:** Voice provider পরিবর্তন বা একাধিক provider ব্যবহার করা যাবে।
4. **Workflow-driven:** Call flow, retry, conditions ও actions configurable হবে।
5. **Event-driven:** Order, payment, call, customer response এবং delivery event-এর ভিত্তিতে automation চলবে।
6. **Human-in-the-loop:** AI বা automation অনিশ্চিত হলে human agent-এর কাছে handoff হবে।
7. **Auditable:** প্রতিটি call, state change, AI action, webhook ও user action-এর history থাকবে।
8. **Cost-aware:** প্রতিটি workflow ও call-এর খরচ মাপা যাবে; budget limit থাকবে।
9. **Secure by default:** Tenant isolation, secret protection, consent, opt-out ও retention policy শুরু থেকেই থাকবে।
10. **Incremental complexity:** প্রথমে reliable transactional voice; পরে AI agent ও advanced automation।

---

# 2. Product Scope & Release Boundaries

## 2.1 Foundation Release — Private MVP

- Owner/admin workspace
- Custom website API integration
- Order event ingestion
- 60-minute delayed order confirmation
- Bangla recorded audio/TTS
- DTMF input: confirm, agent, cancellation request
- Customer care phone transfer
- Retry and quiet-hour policy
- Call logs and attempt history
- Website webhook status synchronization
- Basic reports and usage tracking
- Provider adapter abstraction
- Security, audit logs and monitoring

## 2.2 Advanced Release

- Visual workflow builder
- Multiple campaigns and event triggers
- Dynamic call scripts and variables
- Business hours, timezone and holiday calendar
- Agent queue, skills and routing
- Multi-provider routing and failover
- Customer contact preference and suppression list
- Advanced analytics and cost controls
- Voice template library
- SMS/WhatsApp fallback through approved providers
- Customer interaction timeline
- Manual call scheduling and callback requests

## 2.3 AI Voice Release

- Speech-to-text and speech recognition
- AI voice agent with controlled tools
- Intent detection and conversation summary
- Natural-language FAQ responses from approved business knowledge
- Order lookup and status query
- Human handoff with context
- Confidence thresholds and safe fallback
- Conversation quality evaluation
- AI usage and cost limits

## 2.4 SaaS Release

- Self-service business onboarding
- Business verification
- Subscription plans and usage billing
- Usage quotas and overage controls
- Multiple workspaces and team members
- Tenant-specific provider configuration
- Custom branding and templates
- Developer portal and API documentation
- Customer support and platform status page

## 2.5 Explicitly Out of Initial Scope

- Building a telecom network or SIM gateway
- Unverified bulk/predictive dialing
- Unrestricted AI calling
- Voice cloning without explicit rights and consent
- Autonomous AI decisions for sensitive/high-impact actions
- Complex microservices before actual scaling need
- Native Android/iOS apps before web platform validation

---

# 3. Business Use Cases

Platform-এ use case-গুলো আলাদা workflow হিসেবে তৈরি হবে।

| Use case | Trigger | Voice action | Result |
|---|---|---|---|
| Order confirmation | `order.created` | Confirm / agent / cancellation request | Order status update |
| Payment reminder | Payment due event | Due amount ও due date জানানো | Payment intent/log |
| Payment received | `payment.received` | Payment acknowledgement | Customer notified |
| Delivery confirmation | `shipment.out_for_delivery` | Delivery availability confirmation | Delivery note |
| Delivery feedback | `order.delivered` | Short satisfaction survey | Feedback record |
| Appointment reminder | `appointment.upcoming` | Confirm / reschedule request | Appointment update |
| Booking confirmation | `booking.created` | Booking confirm | Booking status |
| Service follow-up | `service.completed` | Feedback / support request | Ticket or feedback |
| Abandoned checkout | Eligible checkout event | Consent-compliant reminder | Checkout follow-up |
| Customer callback | Callback requested | Schedule agent callback | Callback job |

প্রতিটি use case আলাদা campaign/template দিয়ে পরিচালিত হবে। Promotional ও transactional communication-এর consent, legal basis এবং opt-out policy আলাদা করে সংজ্ঞায়িত করতে হবে।

---

# 4. Platform Modules

## 4.1 Identity, Workspace & Tenant Management

- User registration/login
- Business workspace creation
- Business verification status
- Team invitations
- Role-based access control
- Workspace switching
- Business timezone and locale
- Tenant-level data isolation
- Session/device management
- MFA for privileged roles
- User activity and audit history

### Roles

| Role | Access |
|---|---|
| Platform Super Admin | Platform-wide administration |
| Business Owner | Full access to own workspace |
| Business Admin | Business configuration and users |
| Campaign Manager | Campaigns, workflows and reports |
| Developer | API keys, webhooks and integration |
| Supervisor | Calls, agents and quality reports |
| Agent | Assigned calls and customer context |
| Analyst | Read-only reports |

Permission checks backend-এ enforce হবে; শুধু frontend menu hide করলেই access control সম্পন্ন হবে না।

## 4.2 Integration Hub

- Website/app registration
- API key issue, revoke and rotate
- Webhook endpoint setup
- Webhook signing secret
- Integration event log
- Test event sender
- Delivery attempts and replay
- API usage and rate-limit status
- Integration health monitor
- Environment separation: test/live
- Future: CRM, ERP, payment and shipping connectors

### Integration Pattern

- Business backend → Platform: REST API / signed event
- Platform → Business backend: signed webhook
- Internal processing: event queue
- Duplicate event protection: idempotency key
- Failed delivery: exponential retry + dead-letter queue
- Reprocessing: authorized replay with audit trail

## 4.3 Event Ingestion & Normalization

সব external event একটি common internal event format-এ normalize হবে।

Standard event fields:

- `event_id`
- `event_type`
- `business_id`
- `source_id`
- `external_entity_id`
- `occurred_at`
- `received_at`
- `schema_version`
- `correlation_id`
- `idempotency_key`
- `payload`

Invalid schema, unauthorized source বা duplicate event আলাদা handling পাবে। Event payload-এর schema version থাকবে যাতে API evolution নিয়ন্ত্রিত হয়।

## 4.4 Customer Profile & Contact Policy

- Customer identity mapping
- Phone number normalization to E.164
- Verified/unverified phone indicator
- Preferred language
- Preferred contact time
- Consent source, purpose and timestamp
- Opt-out / Do Not Call status
- Contact frequency limits
- Previous call outcomes
- Customer interaction timeline
- Data retention and deletion controls

একই phone number একাধিক business-এ থাকলেও tenant boundary অতিক্রম করে customer data merge করা যাবে না।

## 4.5 Campaign & Workflow Engine

প্রতিটি campaign একটি trigger, eligibility rules, schedule, workflow version, channel, retry policy এবং completion condition নিয়ে গঠিত হবে।

### Workflow Trigger

- API event
- Scheduled date/time
- Payment due date
- Order status change
- Manual dashboard action
- Future: inbound webhook from external system

### Workflow Conditions

- Order status
- Order value range
- Product/category
- Customer language
- Customer consent/contact window
- Previous call outcome
- Attempt count
- Business hours
- Agent availability
- Customer segment

### Workflow Actions

- Place voice call
- Play audio/TTS
- Collect DTMF
- Start AI conversation
- Transfer to agent
- Schedule retry
- Send approved SMS/WhatsApp message
- Update external system
- Create support ticket
- Notify business staff
- End workflow

### Visual Workflow Builder — Future UI

Node-based editor থাকবে:

- Trigger node
- Condition/branch node
- Voice prompt node
- DTMF input node
- AI conversation node
- Agent transfer node
- Wait/delay node
- Retry node
- Webhook/API action node
- End node

Workflow publish করার আগে validation, test simulation ও versioning বাধ্যতামূলক হবে। Published workflow-এর পুরোনো execution পুরোনো version-এই চলবে; নতুন edit পুরোনো run-এর logic পরিবর্তন করবে না।

## 4.6 Voice Studio

- Bangla voice prompt library
- Recorded audio upload
- TTS provider selection
- Voice/language selection
- Pronunciation dictionary for names/brands
- Dynamic variables
- Audio preview
- Prompt versioning
- Fallback audio
- Prompt duration and quality checks
- Approved script templates

TTS output ও audio file call-এর আগে cache করা যাবে। ব্যক্তিগত তথ্যযুক্ত audio public URL-এ রাখা যাবে না।

## 4.7 IVR & Call Flow

### Fixed IVR MVP

1. Business identity and call purpose
2. Order/product summary
3. Keypad response
4. Confirm / agent / cancellation request
5. Invalid input / no input
6. Call end

### Advanced IVR

- Multi-level menu
- Language selection
- DTMF collection with validation
- Speech input
- Timeout and retry branches
- Business-specific routing
- Callback request
- Emergency/fallback route
- Workflow versioning

## 4.8 Agent & Contact Center

### Initial
- Agent profile
- Agent phone number
- Working schedule
- Availability toggle
- Transfer routing
- Fallback number/message
- Transfer outcome log

### Advanced
- Browser-based WebRTC softphone (SIP/provider support required)
- Agent state: available, busy, wrap-up, offline
- Skill-based routing
- Queue and wait-time announcement
- Round-robin / least-busy routing
- Supervisor live view
- Callback queue
- Agent notes and disposition codes
- Customer context screen-pop
- Warm transfer where provider supports it
- Quality review and coaching

Agent console-এ customer প্রয়োজনীয় order/context দেখতে পাবে; অপ্রয়োজনীয় personal data নয়।

---

# 5. AI Voice Agent Architecture

AI Voice Agent একটি optional capability হবে; deterministic IVR ও DTMF flow সবসময় fallback হিসেবে থাকবে।

## 5.1 AI Conversation Flow

1. Call answered
2. Business identity and purpose disclosed
3. Customer response captured
4. Speech-to-text or provider real-time transcription
5. Intent and entities identified
6. Policy/knowledge retrieval
7. AI generates constrained response
8. Text-to-speech response played
9. Customer response continues the conversation
10. Completion, clarification or human handoff
11. Summary, outcome and transcript metadata stored per policy

## 5.2 AI Components

- Telephony/media gateway
- Streaming speech-to-text
- Conversation orchestrator
- LLM provider abstraction
- Approved knowledge retrieval (RAG)
- Tool/function calling
- Text-to-speech
- Conversation state manager
- Safety and policy guard
- Human handoff controller
- Evaluation and analytics pipeline

Real-time voice architecture provider-এর media streaming capability-এর ওপর নির্ভর করবে। সাধারণ call-control API দিয়ে low-latency, two-way AI conversation নিশ্চিত হয় না; আলাদা proof-of-concept প্রয়োজন।

## 5.3 AI Tools — Strict Allowlist

AI agent কেবল অনুমোদিত backend tools ব্যবহার করতে পারবে:

- `get_order_summary`
- `get_delivery_status`
- `get_payment_status`
- `create_callback_request`
- `create_support_ticket`
- `request_human_transfer`

Order cancel, refund, address change বা payment action-এর মতো consequential operation-এ explicit confirmation এবং business policy validation লাগবে। AI সরাসরি database query বা arbitrary API call করতে পারবে না।

## 5.4 AI Guardrails

- Business-approved knowledge source ছাড়া policy answer নয়।
- Unknown question হলে অনুমান না করে agent handoff।
- AI নিজের পরিচয় ও automated nature গোপন করবে না।
- Customer identity যাচাই ছাড়া sensitive order information প্রকাশ নয়।
- Payment card, password, OTP বা authentication secret চাইবে না।
- Customer request ও consent ছাড়া promotional pitch নয়।
- Low confidence, repeated misunderstanding বা complaint হলে human handoff।
- Prompt injection ও malicious customer input untrusted data হিসেবে handle হবে।
- AI-generated action-এর আগে authorization ও server-side validation হবে।
- Conversation-এর সীমা, duration ও cost cap থাকবে।
- AI response ও tool execution audit করা যাবে।

## 5.5 AI Quality Evaluation

- Intent accuracy
- Entity extraction accuracy
- Task completion rate
- Successful handoff rate
- Hallucination/unsupported claim rate
- Average response latency
- Customer interruption rate
- Call abandonment
- Cost per successful resolution
- Human review score

AI release-এর আগে representative Bangla dialect, noisy call, code-switching, regional pronunciation এবং low-network condition-এ test করতে হবে।

---

# 6. Voice Provider Strategy

## 6.1 Provider Selection Gate

বাংলাদেশে production provider নির্বাচন করার আগে real mobile network-এ যাচাই করতে হবে:

- Bangladesh mobile network outbound coverage
- Approved caller ID / number provisioning
- Bengali TTS or audio playback
- DTMF capture reliability
- Call status webhooks
- Call transfer/bridge
- Concurrent call capacity
- Rate limits and per-minute billing
- Billing increment and failed-call charges
- API uptime and support SLA
- Webhook signature/security
- Data location and retention
- Regulatory requirements and business verification
- Media streaming support for future AI agent
- Portability and exit process

কোনো provider-এর marketing page দেখে capability নিশ্চিত ধরা যাবে না। Sandbox test-এর পাশাপাশি real-network test আবশ্যক।

## 6.2 Provider Abstraction

Backend-এ common provider interface থাকবে:

```ts
interface VoiceProvider {
  createOutboundCall(input: OutboundCallInput): Promise<CallResult>;
  endCall(providerCallId: string): Promise<void>;
  transferCall(input: TransferInput): Promise<TransferResult>;
  getCallStatus(providerCallId: string): Promise<ProviderCallStatus>;
  verifyWebhook(request: ProviderWebhook): boolean;
  normalizeWebhook(request: ProviderWebhook): NormalizedCallEvent;
}
```

Advanced adapter capability:

- `supportsDtmf`
- `supportsTts`
- `supportsAudioPlayback`
- `supportsTransfer`
- `supportsMediaStreaming`
- `supportsRecording`
- `supportsCallerIdSelection`

Capability registry provider নির্বাচন করার সময় ব্যবহার হবে।

## 6.3 Multi-Provider Routing & Failover

- Business primary provider নির্বাচন করবে।
- Secondary provider configured থাকবে।
- Provider health, route availability, cost ও capability অনুযায়ী routing হবে।
- Call create request timeout হলে blind retry করা যাবে না; আগে provider status reconciliation করতে হবে।
- Provider accepted call-এর duplicate dial ঠেকাতে idempotency/correlation tracking লাগবে।
- Provider failover কেবল call তৈরি হয়নি নিশ্চিত হওয়ার পর হবে।
- Provider-specific caller ID ও compliance restrictions মানতে হবে।

---

# 7. Advanced System Architecture

## 7.1 Recommended Architecture: Modular Monolith + Dedicated Workers

শুরুতে একটি NestJS modular monolith থাকবে। Call execution, webhook delivery ও scheduled processing আলাদা worker process হিসেবে deploy হবে। Traffic ও team size বাড়লে নির্দিষ্ট module আলাদা service করা যাবে।

```text
Custom Website / CRM / ERP
          |
          | API + Signed Events
          v
   API Gateway / NestJS
          |
   Authentication / Tenant Guard
          |
   Event Ingestion + Validation
          |
   PostgreSQL Transaction
          |
   Transactional Outbox
          |
          v
     Redis / BullMQ
          |
   +------+------+----------------+
   |             |                |
Scheduler    Call Worker     Webhook Worker
   |             |                |
   |        Voice Provider        |
   |             |                |
   |        Customer Phone        |
   |             |                |
   |       Provider Webhooks      |
   |             |                |
   +-------- Event Processor -----+
                 |
       State Machine / Workflow
                 |
       +---------+----------+
       |         |          |
     Orders    Agents    Analytics
       |         |          |
       +---------+----------+
                 |
           Dashboard / API
```

## 7.2 Core Infrastructure

| Component | Recommended technology | Purpose |
|---|---|---|
| Admin UI | Next.js + TypeScript | Dashboard |
| Backend | NestJS + TypeScript | APIs and domain logic |
| Database | PostgreSQL | Durable business data |
| ORM | Prisma | Data access and migrations |
| Queue | Redis + BullMQ | Delayed/retry jobs |
| Event outbox | PostgreSQL | Reliable event publishing |
| Realtime | WebSocket/SSE | Live call status |
| Object storage | S3-compatible | Audio/export files |
| Cache | Redis | Short-lived cache and locks |
| Observability | OpenTelemetry | Traces, metrics, logs |
| Error tracking | Sentry or equivalent | Application errors |
| Deployment | Docker | Reproducible services |

প্রথমে Kafka বা Kubernetes বাধ্যতামূলক নয়। Event volume, throughput এবং operational capacity প্রমাণিত হলে প্রয়োজন অনুযায়ী যোগ হবে।

## 7.3 Data Flow Reliability Patterns

- Transactional outbox: DB commit ও event publish-এর gap কমানো।
- Idempotent consumer: duplicate event-এ duplicate action না হওয়া।
- Retry with backoff: transient failure নিয়ন্ত্রিত retry।
- Dead-letter queue: বারবার failed event আলাদা রাখা।
- Circuit breaker: failing provider-এ request সাময়িক বন্ধ।
- Rate limiter: provider ও business-level call limits।
- Distributed lock: একই logical call একাধিক worker যেন শুরু না করে।
- Reconciliation job: provider ও platform state mismatch খুঁজে বের করা।
- Correlation ID: একটি order থেকে call ও webhook পর্যন্ত trace করা।
- Replay tool: অনুমোদিত operator event পুনরায় process করতে পারবে।

---

# 8. State Management & Business Rules

## 8.1 Separate State Machines

Order state, workflow execution state, call state এবং agent state আলাদা state machine হবে।

### Order State

- `PENDING`
- `CONFIRMATION_PENDING`
- `CONFIRMED`
- `CANCELLATION_REQUESTED`
- `CANCELLED`
- `PROCESSING`
- `SHIPPED`
- `DELIVERED`

### Call State

- `SCHEDULED`
- `QUEUED`
- `SUBMITTING`
- `RINGING`
- `ANSWERED`
- `IN_PROGRESS`
- `COMPLETED`
- `NO_ANSWER`
- `BUSY`
- `FAILED`
- `TRANSFER_PENDING`
- `TRANSFERRED`
- `CANCELLED`

### Workflow State

- `DRAFT`
- `PUBLISHED`
- `RUNNING`
- `WAITING`
- `PAUSED`
- `COMPLETED`
- `FAILED`
- `CANCELLED`

### Agent State

- `OFFLINE`
- `AVAILABLE`
- `RINGING`
- `BUSY`
- `WRAP_UP`

State transition server-side rules দিয়ে validate হবে। Provider callback সরাসরি arbitrary state overwrite করতে পারবে না।

## 8.2 Critical Business Rules

- Customer confirm করলে pending retry cancel।
- Website থেকে order cancelled event এলে scheduled call cancel।
- একই order-এর active confirmation workflow একটিই থাকবে।
- Customer opt-out করলে non-essential future call block।
- Quiet hours-এর মধ্যে call হবে না।
- Order update হলে call script-এ কোন version/data ব্যবহার হবে তা নির্দিষ্ট থাকবে।
- Cancellation request ও actual cancellation আলাদা থাকবে।
- Agent transfer failure হলে fallback route চলবে।
- Provider call outcome ও customer intent আলাদা field-এ থাকবে।
- External website update ব্যর্থ হলেও platform-এর internal event history অক্ষত থাকবে।

---

# 9. Scheduling, Retry & Contact Policy Engine

- Business timezone-aware scheduling
- Business working hours
- Weekly schedule and holidays
- Customer preferred time
- Quiet hours
- Maximum attempts per workflow
- Minimum gap between calls
- Daily/weekly customer contact cap
- Campaign priority
- Provider concurrency limit
- Retry by failure reason
- Manual pause/resume
- Global emergency stop
- Per-business call budget
- Consent and suppression check before every attempt

Retry সব failure-এর জন্য একই হবে না:

| Outcome | Suggested handling |
|---|---|
| No answer | Policy-based delayed retry |
| Busy | Longer/shorter retry by policy |
| Invalid number | Stop and flag |
| Rejected call | Stop or manual review |
| Provider outage | Queue until provider recovers |
| Customer confirmed | Stop workflow |
| Customer opt-out | Suppress future non-essential calls |
| Agent unavailable | Fallback/callback request |

---

# 10. Database & Data Model

প্রধান relational entities:

| Table | Purpose |
|---|---|
| users | Platform accounts |
| businesses | Tenant/workspace |
| business_members | Roles and membership |
| websites | Connected systems |
| api_keys | Integration credentials |
| webhook_endpoints | Outgoing destinations |
| webhook_deliveries | Delivery attempts |
| external_events | Ingested source events |
| customers | Tenant-scoped customer profiles |
| contact_consents | Purpose-specific consent records |
| suppression_entries | Opt-out / Do Not Call |
| orders | External order mirror |
| order_events | Order history |
| campaigns | Campaign configuration |
| workflow_versions | Published workflow snapshots |
| workflow_executions | Workflow runs |
| workflow_steps | Step execution history |
| voice_scripts | Voice prompt templates |
| audio_assets | Recorded/generated audio metadata |
| ivr_flows | IVR definitions |
| agents | Agent profiles |
| agent_presence | Agent availability |
| call_jobs | Scheduled call jobs |
| calls | Logical call records |
| call_attempts | Dial attempts |
| call_events | DTMF/provider events |
| provider_accounts | Provider configuration |
| provider_routes | Provider routing policy |
| usage_records | Minutes, calls and AI usage |
| invoices | SaaS billing |
| audit_logs | Administrative actions |
| outbox_events | Transactional outbox |
| dead_letter_events | Failed event records |

## 10.1 Data Rules

- Every tenant-owned record has `business_id`.
- Tenant-scoped unique constraints are enforced.
- External order ID unique per business/source.
- Provider call ID unique per provider account where available.
- Phone numbers stored normalized.
- Secrets encrypted; API key hashes stored where feasible.
- UTC timestamps in storage; business timezone in UI.
- Audio/transcript retention configurable and purpose-limited.
- PII access logged and role-restricted.
- Database migrations version-controlled.
- Backup and restore process tested.

---

# 11. API & Integration Contract

All public APIs use `/api/v1` and documented OpenAPI specification.

## 11.1 Website → Platform

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/events` | Submit business event |
| POST | `/api/v1/orders` | Create/sync order |
| PATCH | `/api/v1/orders/:id` | Update order |
| POST | `/api/v1/orders/:id/cancel` | Cancel or request cancellation |
| GET | `/api/v1/integrations/health` | Check connection |

## 11.2 Platform → Website Events

- `call.scheduled`
- `call.started`
- `call.completed`
- `call.failed`
- `order.confirmed`
- `order.cancellation_requested`
- `agent.requested`
- `callback.scheduled`
- `workflow.completed`

## 11.3 API Contract Requirements

- HTTPS only
- API key scoped to business and environment
- HMAC signed webhook
- Timestamp and replay protection
- Idempotency key
- Request schema validation
- Rate limiting
- API versioning
- Pagination and filtering
- Consistent error response
- Correlation ID
- OpenAPI/Swagger documentation
- Sandbox/test environment

## 11.4 Example Order Event

```json
{
  "event_id": "evt_10001",
  "event_type": "order.created",
  "occurred_at": "2026-11-22T10:00:00Z",
  "schema_version": "1.0",
  "data": {
    "order_id": "ORD-10001",
    "customer": {
      "name": "Customer Name",
      "phone": "+8801XXXXXXXXX",
      "language": "bn"
    },
    "items": [
      {
        "name": "Product A",
        "quantity": 2
      }
    ],
    "total_amount": 1200,
    "currency": "BDT",
    "status": "PENDING"
  }
}
```

শুধু call-এর জন্য প্রয়োজনীয় তথ্য পাঠাতে হবে। Customer consent ও contact eligibility platform-এ যাচাই না করে call job তৈরি করা যাবে না।

---

# 12. Dashboard & User Experience

## 12.1 Main Navigation

1. Overview
2. Workflows
3. Campaigns
4. Orders/Events
5. Calls
6. Live Monitor
7. Agents
8. Voice Studio
9. Integrations
10. Customers & Contact Policy
11. Analytics
12. Usage & Billing
13. Team & Roles
14. Settings

## 12.2 Overview

- Orders/events received
- Calls scheduled
- Calls in progress
- Answered calls
- Confirmed orders
- Cancellation requests
- Agent transfers
- Failed calls
- Retry queue
- Minutes and estimated cost
- Workflow success rate
- Provider health

## 12.3 Live Monitor

- Active calls
- Current campaign
- Call duration
- Provider status
- Agent availability
- Queue depth
- Failed/blocked jobs
- Emergency pause

Live monitor শুধু authorized supervisor/admin access করবে। Call recording/transcript default-এ প্রকাশ করা হবে না।

## 12.4 UX Principles

- Desktop ও mobile responsive
- বাংলা ও English localization
- Clear status labels
- Search, filters and saved views
- Bulk actions with confirmation
- Destructive actions require confirmation
- Empty/loading/error states
- Keyboard accessibility
- Audit trail on important changes
- Workflow preview before publish
- Test call before campaign activation

---

# 13. Analytics, Intelligence & Optimization

## 13.1 Operational Analytics

- Answer rate
- Confirmation rate
- Cancellation request rate
- Agent transfer rate
- No-answer rate
- Failure rate
- Average call duration
- Average attempts per order
- Provider-wise success
- Campaign-wise performance
- Hour/day performance
- Cost per call
- Cost per confirmed order
- Workflow completion time

## 13.2 Business Intelligence

- Order confirmation funnel
- Call outcome by product/category
- Contact time effectiveness
- Customer segment performance
- Agent resolution metrics
- Retry effectiveness
- Provider cost comparison
- Campaign ROI where reliable revenue data is available

## 13.3 Future Optimization

- Best-time-to-contact recommendations
- Retry timing optimization
- Provider route recommendation
- Voice script A/B testing
- Workflow conversion comparison
- Anomaly detection for unusual call cost/failure
- Forecasting call volume and provider capacity

Optimization must respect consent, contact limits, quiet hours and business rules; conversion uplift must not override customer preference.

---

# 14. Billing, Plans & SaaS Commercial Model

SaaS launch-এর সময় usage-based billing model রাখা হবে।

### Billable Usage

- Connected phone minutes
- Call attempts (provider billing rules অনুযায়ী)
- AI conversation minutes/tokens
- Speech-to-text usage
- TTS characters/audio generation
- SMS/WhatsApp messages
- Storage/recording where enabled
- Premium integrations

### SaaS Features

- Free trial with strict quota
- Starter / Growth / Business plans
- Monthly included usage
- Overage policy
- Usage alerts
- Spending cap
- Prepaid wallet or postpaid invoice (business/legal feasibility অনুযায়ী)
- Invoice and payment history
- Failed payment handling
- Plan upgrade/downgrade
- Tenant suspension policy

Billing calculation immutable usage ledger থেকে হবে। Provider invoice ও internal usage reconciliation করতে হবে। Customer-facing cost estimate এবং actual billed amount আলাদা হতে পারে।

---

# 15. Security, Privacy & Regulatory Controls

## 15.1 Application Security

- HTTPS everywhere
- RBAC and least privilege
- Tenant isolation enforced in backend and database
- MFA for owner/admin
- API key rotation and scope
- Encrypted provider secrets
- Signed webhooks
- Rate limits and abuse protection
- Input validation
- SQL injection/XSS/CSRF protections
- Secure session and cookie settings
- Dependency and container scanning
- Audit logging
- Backup encryption
- Secret manager for production
- Admin access review

## 15.2 Voice & Customer Privacy

- Identify business and call purpose at call start.
- Transactional and promotional calls separated.
- Consent/legal basis captured by purpose and source.
- Respect opt-out and Do Not Call status.
- Contact frequency limits.
- Quiet hours and timezone policy.
- Call recording disabled by default.
- Recording/transcript only with appropriate legal basis, notice and access controls.
- Retention period defined for call metadata, audio and transcripts separately.
- Customer data export/deletion process.
- No sensitive data in logs or voice prompts.
- No OTP/password/payment card collection by AI.
- Human escalation for complaints and uncertain cases.

বাংলাদেশে commercial calling, caller ID, telecom provider authorization, data protection, consumer protection এবং cross-border data processing-এর প্রযোজ্য আইন/নিয়ম launch-এর আগে qualified legal/compliance advisor ও licensed provider দিয়ে যাচাই করতে হবে। Platform-এর consent ও opt-out controls আইনগত অনুমোদনের বিকল্প নয়।

---

# 16. Reliability, Observability & Operations

## 16.1 Monitoring Metrics

- API latency and error rate
- Queue depth and oldest job age
- Worker health
- Provider API latency/error
- Call answer/completion rate
- Webhook delivery success
- Retry/dead-letter count
- Active concurrent calls
- Redis/PostgreSQL health
- Cost/minute anomalies
- AI latency and failure
- Tenant-level quota usage

## 16.2 Alerts

- Provider outage
- Sudden call failure spike
- Queue backlog
- Insufficient provider balance
- Abnormal spending
- Webhook delivery failures
- Database/Redis outage
- Call volume exceeds configured limit
- Unauthorized API activity
- AI agent handoff/error spike

## 16.3 Operational Controls

- Global emergency stop
- Business-level pause
- Campaign-level pause
- Provider route disable
- Per-business concurrency cap
- Daily spend cap
- Queue drain/replay tools
- Manual call cancellation
- Incident timeline
- Status page
- Backup restore drills
- Deployment rollback

---

# 17. Testing & Quality Strategy

## 17.1 Automated Tests

- Unit tests for domain rules
- API contract tests
- Database migration tests
- Tenant isolation tests
- Queue retry/idempotency tests
- Provider adapter contract tests
- Webhook signature tests
- Workflow state transition tests
- Permission tests
- Billing calculation tests
- Frontend component tests

## 17.2 End-to-End Voice Tests

- Real mobile network outbound call
- Bangla audio intelligibility
- DTMF `1`, `2`, `3`
- Invalid/no input
- No-answer/busy/failed
- Agent transfer and fallback
- Customer hangs up mid-flow
- Provider callback delay/out-of-order
- Duplicate provider webhook
- Provider timeout reconciliation
- Retry and quiet-hour enforcement
- Customer opt-out suppression
- Order cancelled before scheduled call
- Queue restart and recovery

## 17.3 Load & Resilience

- Concurrent call capacity test
- Queue burst test
- Provider rate-limit test
- Database connection saturation
- Redis restart
- Worker crash/restart
- Webhook endpoint unavailable
- Provider outage simulation
- Recovery time measurement
- Cost spike simulation

## 17.4 Launch Acceptance

- No duplicate call for duplicate event
- No call after confirmed/cancelled/opted-out state
- Correct business timezone and quiet hours
- Correct DTMF outcome
- Correct external order sync
- Provider status reconciled
- Tenant isolation passes
- Spending and concurrency limits work
- Audit logs available
- Backup restore verified
- Support and incident process ready

---

# 18. Deployment & Environment Strategy

## Environments

- Local development
- Automated test
- Staging/sandbox
- Production

## Production Processes

```text
voice-automation-platform/
  dashboard
  api
  scheduler-worker
  call-worker
  webhook-worker
  workflow-worker
  postgres
  redis
  object-storage
  monitoring
```

প্রথম release-এ সব worker একই codebase থেকে আলাদা process হিসেবে চালানো যাবে। প্রয়োজন অনুযায়ী scale independently করা হবে।

### Deployment Requirements

- Dockerized services
- CI/CD pipeline
- Automated lint, typecheck and tests
- Database migration gate
- Environment-specific secrets
- Health/readiness endpoints
- Graceful worker shutdown
- Rolling deployment where supported
- Rollback plan
- Automated database backups
- Restore test
- Log/metric retention policy

---

# 19. Suggested Monorepo Structure

```text
voice-automation-platform/
├── apps/
│   ├── dashboard/                 # Next.js
│   ├── api/                       # NestJS HTTP API
│   ├── scheduler-worker/           # Delayed workflow scheduling
│   ├── call-worker/                # Outbound call execution
│   ├── webhook-worker/             # Provider/business webhook delivery
│   └── workflow-worker/            # Workflow step execution
│
├── packages/
│   ├── contracts/                  # API/event schemas
│   ├── shared-types/
│   ├── validation/
│   ├── provider-sdk/
│   ├── workflow-engine/
│   ├── observability/
│   ├── config/
│   └── ui/
│
├── infrastructure/
│   ├── docker/
│   ├── deployment/
│   ├── monitoring/
│   └── scripts/
│
├── prisma/
│   ├── schema.prisma
│   └── migrations/
│
├── docs/
│   ├── product-requirements.md
│   ├── architecture.md
│   ├── database-design.md
│   ├── api-specification.md
│   ├── provider-integration.md
│   ├── workflow-engine.md
│   ├── security-and-compliance.md
│   ├── runbook.md
│   └── deployment-guide.md
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── contract/
│   ├── e2e/
│   ├── load/
│   └── fixtures/
│
├── .env.example
├── docker-compose.yml
├── package.json
└── README.md
```

### Backend Modules

```text
src/
├── auth/
├── users/
├── businesses/
├── members/
├── permissions/
├── websites/
├── api-keys/
├── integrations/
├── events/
├── customers/
├── contact-policy/
├── orders/
├── campaigns/
├── workflows/
├── workflow-versions/
├── workflow-executions/
├── voice-studio/
├── ivr/
├── providers/
├── calls/
├── call-jobs/
├── agents/
├── routing/
├── webhooks/
├── analytics/
├── usage/
├── billing/
├── audit/
├── observability/
└── common/
```

---

# 20. Development Roadmap & Milestones

## Phase 0 — Product Discovery & Technical Validation

- Define first business use case
- Map exact order lifecycle
- Define confirmation/cancellation rules
- Shortlist providers
- Test Bangla prompt and DTMF
- Test agent transfer
- Confirm local number/caller ID requirements
- Measure cost, concurrency and call quality
- Validate provider webhook and status API
- Document provider limitations

**Exit criteria:** One provider completes real-network test reliably; commercial and regulatory requirements understood.

## Phase 1 — Platform Foundation

- Monorepo and coding standards
- NestJS modular backend
- Next.js dashboard foundation
- PostgreSQL/Prisma
- Redis/BullMQ
- Authentication and tenant model
- RBAC and audit log
- CI/CD and environment setup
- Logging and monitoring

**Exit criteria:** Secure workspace and deployable backend foundation.

## Phase 2 — Integration & Event Layer

- Website registration
- API key and signing secret
- Order/event API
- Event schema validation
- Idempotency
- Transactional outbox
- Outgoing webhook delivery
- Integration logs and replay

**Exit criteria:** Custom website reliably sends order events and receives status updates.

## Phase 3 — Reliable Voice MVP

- Provider adapter
- Delayed call scheduler
- Call worker
- Voice script and audio
- DTMF capture
- Confirm/agent/cancellation branches
- Call state machine
- Retry and quiet-hour engine
- Provider webhook processor
- Call attempt history

**Exit criteria:** End-to-end order confirmation works on real mobile networks.

## Phase 4 — Agent & Operations

- Agent directory
- Availability
- Transfer routing
- Fallback
- Call details/timeline
- Live monitor
- Failure queue
- Emergency stop
- Cost and usage dashboard

**Exit criteria:** Human handoff and operational control are production-usable.

## Phase 5 — Advanced Workflow Platform

- Workflow definition schema
- Workflow versioning
- Conditions and branching
- Wait/delay nodes
- Multiple triggers/actions
- Workflow simulator
- Visual builder
- Campaign analytics
- Template library

**Exit criteria:** New use cases can be configured without writing custom business logic for each campaign.

## Phase 6 — AI Voice Agent

- Media streaming provider proof of concept
- Speech-to-text
- Conversation orchestrator
- Approved knowledge retrieval
- Tool allowlist
- TTS response
- Confidence and handoff
- Conversation evaluation
- AI cost controls
- Consent and retention controls

**Exit criteria:** AI handles a limited, approved use case with measurable accuracy and reliable human fallback.

## Phase 7 — Multi-business SaaS

- Self-service onboarding
- Business verification
- Plans and quotas
- Usage ledger
- Billing/invoices
- Tenant provider settings
- Team and role management
- Developer portal
- Customer support operations

**Exit criteria:** Independent businesses can safely onboard, integrate, operate and pay.

## Phase 8 — Scale & Ecosystem

- Multi-provider routing
- Advanced agent console
- Additional channels
- CRM/ERP connectors
- Advanced analytics
- Workflow marketplace/templates
- Public API SDKs
- Regional language support
- High availability and scale improvements

**Exit criteria:** Platform supports a growing number of tenants and use cases with controlled operating cost.

---

# 21. Build Priority

| Priority | Capability | Why |
|---|---|---|
| P0 | Provider real-network proof | Core dependency |
| P0 | Tenant-safe backend foundation | Avoids expensive redesign |
| P0 | Website API/event integration | Product entry point |
| P0 | Queue + delayed scheduler | Reliable timing |
| P0 | Outbound call + DTMF | Core value |
| P0 | Webhook + idempotency | Correct synchronization |
| P0 | Retry + quiet hours + opt-out | Safe operation |
| P1 | Agent transfer | Human support |
| P1 | Call logs and analytics | Operational visibility |
| P1 | Spend/concurrency controls | Cost protection |
| P1 | Monitoring and recovery | Production reliability |
| P2 | Workflow builder | Configurable use cases |
| P2 | Multi-provider routing | Resilience and cost choice |
| P2 | SaaS billing/onboarding | Commercial expansion |
| P3 | AI voice agent | Advanced interaction |
| P3 | Omnichannel automation | Broader platform |
| P3 | Optimization/forecasting | Mature platform intelligence |

---

# 22. Key Product Decisions

1. **Start with transactional voice automation.** First make order confirmation reliable before adding AI.
2. **Use a modular monolith.** Keep code modular and workers independently deployable; do not start with microservices.
3. **PostgreSQL is the source of truth.** Redis/BullMQ is for job execution, not permanent business records.
4. **Build provider abstraction early.** Avoid tying core business logic to one telephony provider.
5. **Keep deterministic IVR available.** AI failure must not break essential order confirmation.
6. **Treat every call as a cost-bearing operation.** Enforce quotas, caps and reconciliation.
7. **Separate customer intent from business state.** A cancellation request is not always a completed cancellation.
8. **Build consent and suppression into the execution path.** Do not add them as a late compliance patch.
9. **Version workflows and scripts.** Running calls must use a predictable configuration snapshot.
10. **Introduce AI only after call data and operational processes are stable.**

---

# 23. Final Target Architecture

The mature platform will contain these connected capability layers:

1. **Integration Layer:** API, webhooks, SDKs and connectors.
2. **Event Layer:** Event ingestion, validation, normalization and routing.
3. **Automation Layer:** Campaigns, workflow engine, scheduler and rules.
4. **Voice Layer:** Provider adapters, outbound calls, IVR, TTS and DTMF.
5. **AI Layer:** Speech, LLM orchestration, knowledge retrieval and guardrails.
6. **Human Layer:** Agent routing, queues, softphone and supervisor tools.
7. **Customer Layer:** Profile, consent, preferences and interaction history.
8. **Analytics Layer:** Operational metrics, conversion, quality and cost.
9. **Commercial Layer:** Tenant management, plans, usage ledger and billing.
10. **Platform Operations:** Security, observability, audit, backup and incident control.

## Final MVP Definition

নিজস্ব Custom E-commerce Website থেকে order event গ্রহণ করে, eligibility ও consent যাচাই করে, default ৬০ মিনিট পর নির্ধারিত সময়ে বাংলা voice call করবে। Customer keypad-এ `1` চাপলে order confirmation, `2` চাপলে customer care transfer এবং `3` চাপলে cancellation policy অনুযায়ী cancellation request তৈরি হবে। No-answer হলে configured retry চলবে। প্রতিটি call, attempt, response ও status change dashboard এবং website webhook-এ synchronized থাকবে।

## Long-Term Product Definition

একটি API-first, multi-tenant Voice Automation Platform যেখানে যেকোনো অনুমোদিত ব্যবসা নিজস্ব website/CRM/ERP যুক্ত করে workflow তৈরি, voice/AI call পরিচালনা, human agent handoff, customer communication policy, analytics এবং usage billing একটি কেন্দ্রীয় system থেকে পরিচালনা করতে পারবে।
