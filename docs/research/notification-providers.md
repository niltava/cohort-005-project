# In-app notification providers for Cadence

Research for issue #6, "Compare in-app notification providers". All sources were checked on **2026-11-25**. Only the in-app feed is covered. Email, push and SMS are out of scope.

## Question

Which hosted in-app notification providers fit Cadence, and how do they compare?

Hard constraints:

- a free tier that covers dev and course usage
- a prebuilt React inbox (bell, feed and unread count)
- a Node server SDK for triggering notifications
- no self-hosting

## Cadence context that matters

- Auth is a cookie session (`app/lib/session.ts`). The DevUI panel (`app/components/dev-ui.tsx`) switches the current user by posting a `userId`, and loaders then re-run as that user.
- User IDs are integers, and every provider wants a string ID. Use `String(user.id)` everywhere, and maybe a prefix per environment.
- **How every option fits:** compute the viewer credential (a token or a hash) on the server in the root or app-layout loader, from the session user. Pass it to the provider component, and put `key={userId}` on that component so a DevUI user switch remounts the feed. The browser then never holds a long-lived secret, and a user switch needs no special handling.

## Summary table

| | Knock | Novu Cloud | Courier | SuprSend | MagicBell |
|---|---|---|---|---|---|
| Free tier | 10k messages/mo, unlimited feed retention, no hard cap | 10k workflow runs/mo, **5 workflows**, 3 seats, 24h activity log | 10k sends/mo (Test env counts) | 10k notifications/mo, **SuprSend branding on inbox** | **1k deliveries/mo**, 1 project |
| React package | `@knocklabs/react` | `@novu/react` | `@trycourier/courier-react` | `@suprsend/react` | `@magicbell/react` |
| Node trigger | `knock.workflows.trigger(key, {recipients, data, actor})` | `novu.trigger({workflowId, to:{subscriberId}, payload})` (`@novu/api`) | `client.send.message({message:{to:{user_id}, template, routing}})` | `supr_client.workflows.trigger(new WorkflowTriggerRequest(body))` | `broadcasts.create({title, content, recipients})` (`magicbell` ProjectClient) |
| Recipient creation | Inline on trigger (object recipients), `users` API, or auto on `KnockProvider` mount | Auto-created on trigger or on first Inbox session | `to.user_id` or inline contact details, no pre-create needed | Inline recipients auto-created or updated on trigger | Recipients by `external_id` or email on broadcast |
| Viewer auth | RS256 JWT signed locally with `signUserToken` (`sub`, `exp`, 1h default), required in "enhanced security mode" | HMAC-SHA256(secret, subscriberId), hex, as `subscriberHash`, no expiry | JWT minted by an **API call** to `POST /auth/issue-token` (scopes `user_id:X inbox:read:messages inbox:write:events`) | ES256 JWT signed locally (`entity_type: subscriber`, `entity_id`, `exp`) | HS256 JWT signed locally with the project secret (`user_external_id` or `user_email`, `api_key`) |
| Real-time | WebSocket, optional cross-tab sync | Real-time sync (docs don't name the transport) | WebSocket via `inbox.listenForUpdates()` | Socket, with connection-state UI | Not confirmed in primary docs |
| States | unseen, seen, read, interacted, archived | read/unread, seen, archived, snoozed | read, opened, archived (timestamps) | seen, read/unread, archived/unarchived (independent flags), clicked | read/unread (React docs). Others not confirmed |
| Customisation | `renderItem`, `renderHeader`, `--rnf-*` CSS vars, own stylesheet, headless client | `appearance` (`variables`, `elements` with Tailwind classes or callbacks, `icons`), dark theme, headless hooks | Theme objects, feeds and tabs with filters, `useCourier` for a custom UI | `theme`, `notificationComponent`, `bellComponent`, `badgeComponent`, tabs/stores, headless | CSS vars and classes, `ItemComponent`, `ButtonComponent`, `unstyled` |
| First paid step | Starter $250/mo (50k msgs) | Pro from $30/mo (30k runs, $1.20/1k extra) | Business $0.005/send, all sends billed | Essentials $100/mo (50k) | Startup $249/mo (50k) |

## Candidates

### Knock

- **Free tier (Developer):** $0 with 10,000 messages/month, unlimited stored profiles, workflows and seats, and 30-day logs. In-app feed features are all on Free: unlimited feeds per recipient, prebuilt components and **unlimited feed retention**. Knock doesn't hard-cap usage. If you go over, they contact you about adding billing. Source: <https://knock.app/pricing>
- **Past free:** Starter is $250/month for 50k messages, then $0.005/message. It removes Knock branding. Source: <https://knock.app/pricing>
- **Trigger:** `new Knock({ apiKey })`, then `client.workflows.trigger('key', { recipients, data })`. Workflows, including the in-app feed channel step, are built in the dashboard. Sources: <https://github.com/knocklabs/knock-node>, <https://docs.knock.app/api-reference/workflows/trigger>
- **Recipients:** every identify is an upsert. Three routes:
  - inline on trigger, by passing `recipients: [{ id, name }]` objects instead of ID strings
  - the users API
  - automatically when `KnockProvider` mounts with `user={{ id }}`

  `id` is the only required field. Source: <https://docs.knock.app/managing-recipients/identifying-recipients>
- **Viewer auth:** the client uses a public API key.
  - With "enhanced security mode" on, Knock also requires a JWT that your backend signs with **RS256** using a dashboard-generated signing key (`KNOCK_SIGNING_KEY`).
  - Claims: `sub` = user ID, plus `iat` and `exp`. The default lifetime is 3600s.
  - Helper: `signUserToken(userId, { expiresInSeconds })` from `@knocklabs/node`.
  - Expiry: `onUserTokenExpiring` lets the client refresh the token. Calling `authenticate` again with a new user or token restarts the real-time connection.
  - Optional `grants` scope the token to tenants or objects.

  Source: <https://docs.knock.app/in-app-ui/security-and-authentication>
- **Cadence fit:** sign the token in the layout loader from the session user, with no network call, and pass it as `userToken` on `KnockFeedProvider`. In local dev you can leave enhanced security off and skip the token. Turn it on before production.
- **React UI:** `KnockProvider` and `KnockFeedProvider` (`feedId`, `userToken`, `colorMode`) wrap three components:
  - `NotificationIconButton`, a bell with a badge. `badgeCountType="unread"` makes the badge count unread instead of unseen.
  - `NotificationFeedPopover`
  - `NotificationFeed`, with `renderItem`, `renderHeader` and filter status

  Styling uses `--rnf-*` CSS variables, or you replace the stylesheet with your own `rnf-` classes. Source: <https://docs.knock.app/in-app-ui/react/feed>
- **Real-time:** WebSockets. `__experimentalCrossBrowserUpdates` syncs tabs over BroadcastChannel. Idle tabs disconnect automatically. Source: as above.
- **Semantics:** the states are unseen, seen, read, interacted and archived.
  - Opening the feed marks items seen.
  - The badge counts unseen items by default.
  - Clicking an item marks it read.
  - The "x" archives an item, and archived items can still be fetched with `archived: only`.
  - "Mark all as read" is built in.
  - Content can't change after send. To update it, archive the old message and re-trigger.

  Source: <https://docs.knock.app/integrations/in-app/knock>

### Novu Cloud

- **Free tier:** 10,000 workflow runs/month (no overage on Free) and unlimited subscribers. Other Free limits:
  - **up to 5 workflows**
  - 2 environments (Dev and Prod)
  - 3 team members
  - **24-hour activity feed retention**
  - all channels, including In-app

  Source: <https://novu.co/pricing>
- **Branding:** in production the Inbox shows Novu branding. Development and keyless mode show a striped footer instead. Removing the branding is a Pro feature. Sources: <https://docs.novu.co/platform/inbox/configuration/styling>, <https://novu.co/pricing>
- **Past free:** Pro starts at $30/month with 30k runs, then $1.20 per 1k. It raises the limits to 20 workflows and 7-day retention. This is the cheapest paid step of the group. Source: <https://novu.co/pricing>
- **Trigger:** `@novu/api` uses `novu.trigger({ workflowId, to: { subscriberId }, payload })`. Only the workflow ID and subscriber ID are required. The legacy `@novu/node` package has a different signature, so don't follow old examples. Sources: <https://docs.novu.co/platform/workflow/trigger-workflow>, <https://docs.novu.co/platform/sdks/server/typescript>
- **Recipients:** a subscriber is **auto-created** on trigger if it doesn't exist. The Inbox also creates one on the first session, using the `subscriber` prop (`firstName`, `email`, `data`). Updating an existing profile from the client requires HMAC. Source: <https://docs.novu.co/platform/inbox/overview>
- **Viewer auth:** the public `applicationIdentifier` plus `subscriberId`. With "Security HMAC encryption" turned on for the Novu In-App integration, the Inbox also needs `subscriberHash = HMAC-SHA256(NOVU_SECRET_KEY, subscriberId)` as hex. Without the hash, the Inbox won't load. Source: <https://docs.novu.co/platform/inbox/prepare-for-production>
- **Cadence fit:** this is the simplest option. One `createHmac` call in the loader, and the hash never expires, so there's no refresh logic. The trade-off is that a leaked hash is valid forever for that user, and there's no expiry or revocation short of rotating the secret.
- **React UI:** the `<Inbox />` component renders the bell with a live unread count, a popover with tabs and filters, and a preferences panel. It takes `routerPush` for client-side navigation.
  - **Styling:** `appearance` holds `baseTheme` (dark), `variables`, and per-element `elements`. Elements accept a style object, Tailwind or CSS classes, or a callback that receives `unreadCount` or `notification`. `icons` and `animations` complete the set.
  - **Headless:** hooks in `@novu/react`, or `@novu/js`.

  Sources: <https://docs.novu.co/platform/quickstart/react>, <https://docs.novu.co/platform/inbox/configuration/styling>
- **Real-time:** the docs say Inbox interactions sync in real time but don't name the transport. Source: <https://docs.novu.co/platform/inbox/overview>
- **Semantics:**
  - `seen`, `read`, `unread`, `archive` and `unarchive`, plus `readAll` and `archiveAll`.
  - **Snooze** (cloud only, SDK ≥ 3.3.0, at least 3 minutes out). A snoozed item can't be read or archived. Unsnoozing restores its previous state.

  Sources: <https://docs.novu.co/platform/sdks/javascript>, <https://docs.novu.co/platform/inbox/features/snooze>
- **Caveat:** the 5-workflow cap on Free is fine for a course (one workflow per notification type) but limits how many notification types we can have.

### Courier

- **Free tier (Developer):** 10,000 sends/month. A send is one template to one recipient. Multi-channel still counts as one send, and Test and custom environments count toward the limit. Inbox has no fee beyond the per-send price. Sources: <https://www.courier.com/pricing>, <https://www.courier.com/docs/workspaces/billing>
- **Past free:** Business is $0.005/send pay-as-you-go. Once a card is added, **every send is billed, including the first 10k**. Source: <https://www.courier.com/pricing>
- **Trigger:** `client.send.message({ message: { to: { user_id }, template, data, routing } })`. Content can be inline (Elemental) instead of a template. Source: <https://www.courier.com/docs/platform/sending/send-message>
- **Recipients:** `to.user_id` (a stored profile) or inline contact details. No pre-create step is required. Source: as above.
- **Viewer auth:** the backend calls **Courier's `POST /auth/issue-token`** with the secret API key to mint a JWT.
  - Scopes: `user_id:<id> inbox:read:messages inbox:write:events`.
  - Without `expires_in`, the token never expires.
  - The SDK doesn't refresh tokens. The app must call `signIn({ userId, jwt })` again.

  Source: <https://www.courier.com/docs/platform/inbox/authentication>
- **Cadence fit:** workable, but it's the only option that needs an outbound HTTP call to the provider to mint a viewer credential. Doing that in every layout loader adds latency, so we'd cache the token in the cookie session per user. On a DevUI switch, `key={userId}` remounts the component, or we call `signOut` then `signIn`.
- **React UI:** `CourierInbox` and `CourierInboxPopupMenu`, plus `CourierToast` and `CourierPreferences`.
  - Theming goes through `CourierInboxTheme`.
  - Feeds and tabs filter by tags, archived, read or date.
  - `useCourier()` exposes `inbox.totalUnreadCount` and message actions for custom UI.
  - Client-only, so it needs a `'use client'`-style guard. In React Router, render it client-side only.

  Source: <https://www.courier.com/docs/sdk-libraries/courier-react-web>
- **Real-time:** WebSocket. You must call `inbox.listenForUpdates()` after sign-in, or the inbox loads once and never updates. Source: as above.
- **Semantics:** each message has `read`, `opened` and `archived` timestamps, plus click and open tracking. Source: as above.

### SuprSend

- **Free tier:** $0 for 10,000 notifications/month, unlimited channels and team members. The in-app inbox is included **but shows SuprSend branding**. Source: <https://www.suprsend.com/pricing>
- **Past free:**
  - Essentials: $100/month for 50k notifications, then $2 per 1k. Removes the branding.
  - Business: $250/month. Needed for batching and digests, and for user preferences.

  Source: <https://www.suprsend.com/pricing>
- **Trigger:** `@suprsend/node-sdk` (≥ 1.10.0). Create `new Suprsend(key, secret)`, then call `workflows.trigger(new WorkflowTriggerRequest({ workflow, recipients, data }, { tenant_id, idempotency_key }))`. Source: <https://docs.suprsend.com/docs/node-trigger-workflow-from-api>
- **Recipients:** inline recipients (`distinct_id`) are **auto-created or updated** on trigger. `$skip_create: true` stops the auto-create. Source: as above.
- **Viewer auth:** a JWT signed on the backend with **ES256** using a dashboard signing key (PEM).
  - Claims: `entity_type: "subscriber"`, `entity_id`, `exp`, `iat`, and an optional tenant `scope`.
  - The docs' Node example (with `jsonwebtoken`) has a bug, a duplicate `secret` declaration.
  - The older HMAC `subscriber_id` auth and `@suprsend/react-inbox` are end-of-support.

  Sources: <https://docs.suprsend.com/docs/client-authentication>, <https://docs.suprsend.com/docs/inbox-react>
- **Cadence fit:** same as Knock, signed locally in the loader.
- **React UI:** `@suprsend/react` `Inbox` inside `SuprSendProvider`.
  - Customisation slots: `theme` and `themeType`, `notificationComponent`, `bellComponent`, `badgeComponent`, and empty and loader states.
  - Multiple `stores` render as tabs with unread counts.
  - A headless option is available.

  Source: <https://docs.suprsend.com/docs/react-in-app-feed>
- **Real-time:** a socket connection. The UI shows connection state (ONLINE, CONNECTING, DEGRADED, AUTH_ERROR, OFFLINE). Source: as above.
- **Semantics:**
  - `seen` is set automatically when an item scrolls into view (Interaction Observer).
  - `read`/`unread` and `archived`/`unarchived` are independent, reversible flags. Archiving keeps the read status.
  - `clicked` is tracked, and "mark all as read" is built in.

  Sources: <https://docs.suprsend.com/reference/bulk-update-messages>, <https://docs.suprsend.com/changelog/interaction-observer-seen-tracking-in-inbox>

### MagicBell

- **Free tier (Builder):** $0 with **1,000 deliveries/month**. Each channel a notification reaches counts as one delivery. Unlimited users. Source: <https://www.magicbell.com/pricing>
- **Past free:** Startup is $249/month for 50k deliveries, then $0.0025 each. Source: as above.
- **Trigger:** the `magicbell` npm package's `ProjectClient` (`apiKey`, `apiSecret`) calls `broadcasts.create({ title, content, recipients: [{ external_id | email }] })`. A broadcast takes up to 1,000 recipients. Sources: <https://magicbell.com/docs/primitives/broadcast>, `magicbell` package README (v4.x). Primary SDK docs returned 404 on the check date.
- **Viewer auth:** a user JWT signed on the backend with **HS256** using the project secret key. Claims are `user_external_id` (or `user_email`) and `api_key`. The token is passed as `token` to the React provider. Sources: <https://www.magicbell.com/docs/api/authentication/user>, <https://www.magicbell.com/docs/libraries/react>
- **React UI:** `@magicbell/react` provides `Inbox`, `FloatingInbox` (whose default trigger is an `InboxButton` bell), `InlineNotification` and `UserPreferences`. Customisation is CSS vars and classes, `ItemComponent`, `ButtonComponent` or `unstyled`. Source: <https://www.magicbell.com/docs/libraries/react>
- **Real-time and semantics:** the docs I checked don't describe them, beyond read/unread in the Inbox. **Not verified.**
- **Verdict:** 1k deliveries is tight even for course dev work with seeded data, and parts of the docs 404'd or contradict each other. Not recommended.

### Others considered

- **Engagespot:** reportedly offers a free tier of 10k events/month, a React feed component and a Node SDK. Its official pricing page returned 404 on the check date, and the only figures found were on third-party aggregators. **Not verified**, so I left it out of the comparison. Revisit it only if the shortlist fails.
- **Novu self-hosted, Stream Activity Feeds, OneSignal and similar:** excluded. They require self-hosting (Novu OSS), offer no prebuilt bell-and-inbox web component (Stream feeds), or don't have an in-app feed (OneSignal is push-first).

## Recommended shortlist

1. **Knock**:
   - The most complete feed model: unseen, seen, read, interacted and archived, with unlimited feed retention on Free.
   - A generous Free tier that doesn't hard-cap usage.
   - Polished React components with `renderItem` and CSS-variable theming.
   - An expiring RS256 token signed locally (`signUserToken`), which drops straight into a React Router loader.
   - Dev can run without tokens until enhanced security is turned on.
   - Downside: the first paid tier is a steep $250/month.
2. **Novu Cloud**:
   - The simplest integration: one HMAC line in the loader, and subscribers auto-create on trigger or on the first Inbox render.
   - A rich `appearance` API with Tailwind-friendly `elements` callbacks.
   - Snooze and archive.
   - The cheapest upgrade path ($30/month).
   - Downsides: the Free limits of 5 workflows and 24h activity retention, Novu branding on the production Inbox, and an HMAC credential that never expires.

Runner-up: **Courier**. Its free tier is equivalent and pay-as-you-go pricing is cheap past it. It ranks lower only because each viewer token is minted with a network round-trip to Courier, and a few React wiring steps (`listenForUpdates`, client-only rendering) need care.

Not recommended: **SuprSend** (branding on Free, and preferences and digests are locked to $250/month) and **MagicBell** (1k deliveries on Free, and the docs are thin or inconsistent).

These are recommendations only. The decision is a separate ticket.
