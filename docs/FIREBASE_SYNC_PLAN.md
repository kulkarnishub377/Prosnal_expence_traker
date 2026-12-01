# Cross-device sync with Firebase — build plan

Status: **planned, not started.** Nothing in this document exists in the code yet.
Audience: the app owner (to make the decisions in section 2) and whoever builds it later.

---

## 1. Goal, scope, and what must not change

**Goal.** Sign in once on each device and have the same ledger everywhere: an entry added on the phone shows up on the laptop within seconds, and the app keeps working with no internet.

**Must stay true**
- **Local-first.** The app works exactly as today with sync off, offline, or signed out. Sync is an add-on, never a dependency.
- **IndexedDB remains the source of truth on each device.** The cloud is a replica and a courier, not the master copy.
- **No build step for the app itself.** Classic `<script>` loading, still opens from `index.html`.
- **Nothing is lost silently.** Every risky path (first merge, reset, restore, mass delete) has a safety net.

**Not in v1 (explicitly)**
- Sharing one ledger between two people (see open question Q7).
- Push notifications / reminders (separate topic; decided to leave for now).
- Field-by-field merging inside a record (last edit wins per record, with two exceptions in 5.4).
- Web version of the portable single-file build (`dist/personal-ledger-portable.html`) — it cannot load the Firebase SDK; sync is simply unavailable there.

---

## 2. Decisions needed from the owner

Each has a recommendation; building can start on the recommendations.

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Where is the app hosted? | **Firebase Hosting** (free, same Google project) / GitHub Pages | **Firebase Hosting.** Google sign-in by redirect is unreliable when the app and the sign-in domain differ (browsers block the cross-site storage it relies on). Same-domain hosting avoids that. Needs a Phase 0 test either way. |
| Q2 | Sign-in method | Google only / Google + email link | **Google first**, email link as fallback for devices where Google sign-in misbehaves (notably iPhone home-screen apps). |
| Q3 | Receipt photos | Not synced / in Firestore documents (no card) / Firebase Storage (card on file) | **In Firestore documents**, only if photos fit (see 9). Falls back to "not synced" for oversized ones. Avoids the card requirement. |
| Q4 | Encrypt data so Google can't read it? | Off / optional later / always on | **Optional, Phase 5.** The record format reserves room for it from day one. Trade-off: forget the passphrase and the cloud copy is unrecoverable. |
| Q5 | Database region | e.g. `asia-south1` (Mumbai) | **`asia-south1`.** Cannot be changed later. |
| Q6 | Who may sign in? | Anyone with Google / only listed emails | **Only listed emails** (enforced in security rules), so strangers can't use your project quota. |
| Q7 | Will a second person (spouse) ever share the ledger? | Never / maybe later | If "maybe": store data under `ledgers/{ledgerId}` with a members list from day one. If "never": `users/{uid}` (simpler, used throughout this plan). Moving later means a one-off data copy. |

---

## 3. What the current code does (findings that shape the design)

Verified by reading the code, not assumed:

1. **All writes funnel through `persist()`** ([js/state.js:25](../js/state.js#L25)). One hook point to detect changes — no need to edit 30 save functions.
2. **Deletes are removals, not markers.** Transactions move to `ledger.trash` with a `deletedAt`; goals, debts, recurring rules are filtered out of their arrays ([state.js:584](../js/state.js#L584)). A merge with an older copy would bring them back.
3. **Only transactions carry `updatedAt`.** Accounts, categories, goals, debts, recurring rules and budgets have none, so "which copy is newer" is unknowable today.
4. **The existing merge ignores budgets and settings** ([state.js:746](../js/state.js#L746)) and cannot propagate deletions.
5. **Auto-posted recurring bills use random IDs** ([state.js:460](../js/state.js#L460)). Two devices opening the app on the due date would each post the bill, and sync would keep both → **duplicate entries.** Must become deterministic IDs.
6. **A goal's `savedAmount` is a running total** ([state.js:566](../js/state.js#L566)), and a debt's `payments` is an array inside one record. Two devices changing them offline would overwrite each other.
7. **Settings mix shared and device-only values.** PIN hash/salt, theme, privacy toggle, last-backup markers must **never** sync.
8. **IDs are `prefix_<12 hex of a UUID>`** ([js/namespace.js:60](../js/namespace.js#L60)) — safe from collisions at personal scale.
9. **Storage can silently fall back** (IndexedDB unresponsive → localStorage mirror; already hardened). A device that boots with an *empty* ledger because of a storage fault must not be allowed to tell the cloud "everything was deleted" (see the mass-delete guard, 7.5).
10. **Balances are computed**, not stored — so they never need syncing.

---

## 4. Architecture

```
┌────────────────────────── each device ──────────────────────────┐
│  UI ── state.js ── persist() ──► IndexedDB  (source of truth)   │
│                         │                                       │
│                         ▼ notifyLocalChange()                   │
│                 ┌───────────────┐   diff vs. last-synced hashes │
│                 │ sync-engine.js│   stamp updatedAt, tombstones │
│                 │  (no Firebase)│   merge rules, safety guards  │
│                 └──────┬────────┘                               │
│                        │ Transport interface                    │
│                 ┌──────▼─────────┐                              │
│                 │firebase-       │  lazy-loaded only when sync  │
│                 │transport.js    │  is switched on              │
│                 └──────┬─────────┘                              │
└────────────────────────┼────────────────────────────────────────┘
                         ▼
              Firestore  users/{uid}/records/*   (+ devices/, meta/)
```

Key choices and why:

- **Engine is separate from Firebase.** `sync-engine.js` talks to a small `Transport` interface (`signIn`, `signOut`, `push(records)`, `subscribe(cursor, onChange)`, `wipe()`). A fake in-memory transport lets us test two devices in a browser tab with no network and no account. Swapping Firebase for something else later touches one file.
- **Change detection by diffing, not instrumenting.** On each `persist()`, compare every record's content hash with the hash stored at last sync. Changed → dirty. Missing → deleted → tombstone. This also stamps `updatedAt` for record types that have none, with zero edits to the save functions.
- **We don't rely on Firebase's offline queue.** The Firestore client uses an in-memory cache. Dirty records are re-derived from IndexedDB at every start, and a record's hash is only updated *after* the server acknowledges the write. A crash or closed tab can't lose a change.
- **Lazy-load the SDK.** `import()` it only after the user turns sync on. Non-sync users download nothing; `file://` still works for them.
- **Vendor the SDK in the repo** (pinned version under `vendor/firebase/`) and cache it in the service worker once sync is on, so the app stays installable and offline. Never load it from a CDN at runtime.

---

## 5. Data model

### 5.1 Firestore layout (single-user form)

```
users/{uid}/
  records/{type}:{id}      one document per record (all types in ONE collection)
  devices/{deviceId}       name, platform, lastSeenAt, lastPulledAt
  meta/schema              { minClient: 1, writtenBy: <client version> }
```

One `records` collection means **one listener and one cursor** for everything.

### 5.2 Record document

| Field | Meaning |
|---|---|
| `type` | `transaction`, `account`, `category`, `recurring`, `goal`, `debt`, `budget`, `budgetOverall`, `settings`, `receipt` |
| `id` | the record's own id (document id is `type:id`) |
| `data` | the record content; omitted when `deleted` is true |
| `updatedAt` | client time (ISO) of the edit — used to decide the winner |
| `deleted` | `true` = tombstone |
| `deviceId` | which device wrote it |
| `serverUpdatedAt` | Firestore server timestamp — used to **pull** changes in order (client clocks can't be trusted for this) |
| `schema` | integer record-format version |
| `enc` / `ct` / `iv` | reserved for optional encryption (Phase 5) |

### 5.3 What becomes a record

| Local structure | Record(s) |
|---|---|
| `transactions[]` | `transaction:<id>` each. A transaction in the trash is the same record carrying `trashedAt`; restoring clears it. The local split between `transactions` and `trash` is rebuilt when applying. |
| `accounts[]`, `categories[]`, `goals[]`, `debts[]`, `recurring[]` | one record each |
| `budgets.categories{}` | `budget:<categoryId>` each (so editing one category limit doesn't overwrite another) |
| `budgets.overall` | `budgetOverall:main` |
| `settings` | `settings:main`, **allow-list only**: `currency`, `numberLocale`, `backupReminderDays` |
| receipts | `receipt:<receiptId>` (Phase 4) |

**Never synced:** `pinEnabled`, `pinHash`, `pinSalt`, `pinLength`, `theme`, `hideBalances`, `lastBackupAt`, `lastDiskSyncAt`, `linkedBackupName`. Settings shows a one-line note: "PIN, theme and hide-balances stay on each device."

### 5.4 Conflict rules

1. **Default: last edit wins, per record.** Compare `updatedAt`; clamp any `updatedAt` more than 5 minutes in the future to "now" (guards a phone with a wrong clock); ties broken by `deviceId`.
2. **Deletion vs. edit:** the newer one wins. A delete is a tombstone with its own `updatedAt`.
3. **Debts — merge instead of overwrite.** Take the union of `payments` by payment id, then recompute `paidAmount` and `settled`. Prevents losing a repayment recorded on another device.
4. **Goals — stop using a bare counter.** Change `savedAmount` into the sum of a `contributions[]` list (each with its own id) so concurrent contributions both survive. Existing goals migrate by creating one "opening balance" contribution. *(This is the one change to existing data shape; it ships in Phase 1.)*
5. **Auto-posted recurring bills get deterministic ids:** `tx_auto_<ruleId>_<dueDate>`. Two devices posting the same occurrence produce the *same* record, which merges to one. `rule.completedCount` is recomputed from posted occurrences rather than incremented blindly.
6. **Singletons** (`settings:main`, `budgetOverall:main`): last edit wins.

All silent merges are logged to a short on-device "Sync activity" list so nothing changes without a trace.

---

## 6. Authentication

- **Firebase Auth, Google provider.** Email-link as fallback (Q2).
- Firebase web config (API key etc.) is **public by design**; protection comes from security rules and the email allow-list, not from hiding the key.
- Add the app's domain under *Authentication → Settings → Authorized domains*.
- Sign-in persists in the browser (months). Offline, the app doesn't need it; sync resumes when online.
- Optional: enable **App Check** (reCAPTCHA) to reduce abuse of the project from outside the app. Not required for v1.

**Phase 0 spike (do this before anything else):** a one-page test that signs in and writes one document on **(a)** Android Chrome installed as an app, **(b)** iPhone home-screen app, **(c)** desktop Chrome — hosted on the exact domain chosen in Q1. If (b) fails with Google, switch that platform to email-link. Do not build further until this is settled.

---

## 7. Security

### 7.1 Firestore rules (starting point)

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    function owner(uid) {
      return request.auth != null
          && request.auth.uid == uid
          && request.auth.token.email_verified == true
          && request.auth.token.email in ['YOU@gmail.com'];   // Q6 allow-list
    }

    match /users/{uid}/records/{recId} {
      allow read: if owner(uid);
      allow create, update: if owner(uid)
        && request.resource.data.keys().hasOnly(
             ['type','id','data','updatedAt','deleted','deviceId','serverUpdatedAt','schema','enc','ct','iv'])
        && request.resource.data.type in
             ['transaction','account','category','recurring','goal','debt',
              'budget','budgetOverall','settings','receipt']
        && recId == request.resource.data.type + ':' + request.resource.data.id
        && request.resource.data.serverUpdatedAt == request.time;
      allow delete: if owner(uid);   // used only by "wipe cloud copy" and tombstone cleanup
    }

    match /users/{uid}/devices/{deviceId} { allow read, write: if owner(uid); }
    match /users/{uid}/meta/{doc}         { allow read, write: if owner(uid); }

    match /{document=**} { allow read, write: if false; }
  }
}
```

Rules must be covered by emulator tests (section 12) before launch.

### 7.2 Local safety
- PIN lock continues to guard each device; it is not synced.
- Sign-out leaves local data untouched (with an explicit extra option to clear it).

### 7.3 Privacy statement (must go in README and Settings)
Entries are stored in *your* Firebase project, on Google servers. Without encryption (Phase 5) Google can technically read them. With encryption, only someone with your passphrase can.

### 7.4 Quotas and cost
Free (Spark) plan. At personal scale usage is a tiny fraction of the daily allowance, but **confirm current quotas on the Firebase pricing page before launch** and set a budget alert. Initial upload of N records costs about N writes (5,000 entries ≈ 5,000 writes, spread over the first sync).

### 7.5 Guards against self-inflicted damage
- **Mass-delete guard.** If one diff would tombstone more than 100 records *or* more than 30% of all records, pause and ask: "240 entries are missing on this device. Send these deletions to your other devices?" (default: No, keep paused). This is the protection against a storage fault booting an empty ledger.
- **Reset / Restore / Import-replace while sync is on** must offer an explicit choice: *"Do this everywhere"* or *"Turn off sync on this device, then do it"*. Never default to everywhere.
- **First merge takes a safety snapshot** using the existing `savePreRestoreSnapshot`, so **Undo** keeps working.
- **Schema guard.** If the cloud says `minClient` is newer than this app understands, stop syncing and show "Update the app to keep syncing."

---

## 8. Sync engine behaviour

### 8.1 Local state kept in IndexedDB (`meta` store, key `sync_state`)
`deviceId`, `deviceName`, `cursor` (last server timestamp pulled), `lastSyncAt`, `hashes{ docId → hash }`, `activityLog[]` (last 50 events), `enabled`, `paused` (+ reason).

### 8.2 Push (local → cloud)
1. `persist()` calls `notifyLocalChange()` → debounce **3 s**.
2. Diff current ledger against `hashes` → upserts and tombstones. Stamp `updatedAt = now` on each changed record.
3. Run guards (7.5). Chunk into batches of ≤ 400 writes. Each write sets `serverUpdatedAt = serverTimestamp()`.
4. **Only after the server acknowledges a batch**, update `hashes` for its records.
5. Also flush on: tab hidden, `online` event, and a manual **Sync now**.

### 8.3 Pull (cloud → local)
1. One real-time listener on `records` ordered by `serverUpdatedAt`, starting from `cursor` **minus 5 s** (overlap) — duplicates are filtered by comparing `updatedAt` and hash.
2. Skip our own echoes (`deviceId` equals ours / `hasPendingWrites`).
3. Collect a batch of changes, then apply them **together** through one `applyRemoteChanges()` in `state.js`: merge by 5.4, rebuild `transactions`/`trash`, set the local `hashes` for applied records (so they don't re-upload), `persist()` once, notify the UI once.
4. Advance `cursor` to the max `serverUpdatedAt` seen.
5. Listener runs while the app is visible; paused ~60 s after the tab hides, and a catch-up pull runs on return.

### 8.4 Bootstrap flows

| Situation | Behaviour |
|---|---|
| Cloud empty, device has data | Upload everything (progress shown). |
| Cloud has data, device is pristine (no entries, setup not done, or sample data only) | Adopt the cloud copy, no prompt. |
| Cloud has data **and** device has real data | Dialog: **Merge both** (default) / **Replace this device with the cloud copy** / **Cancel**. A safety snapshot is taken first. |
| Signed in with a *different* account on a second device | Treated as an empty cloud (the first row). |
| Device not seen for > 90 days | Marked stale; on return it gets the merge dialog above rather than silently syncing. |

### 8.5 Tombstone cleanup
Because every device reports `lastPulledAt`, a tombstone can be removed once it is older than the **oldest active device's** `lastPulledAt` (devices unseen for 90 days don't count — they re-merge on return). Any signed-in device may run the cleanup, at most once a day.

### 8.6 Failure handling
Offline → status "N changes waiting", retry on `online`. Permission error → "Sign in again". Quota exceeded → pause with explanation. Unknown error → exponential backoff (5 s → 5 min) and a visible **Retry**. Nothing blocks the rest of the app.

---

## 9. Receipts (Phase 4)

- Receipts already live in the IndexedDB `receipts` store as compressed data URLs.
- **Preferred path:** store each as a `receipt:<id>` record in Firestore with the image as base64. A Firestore document is capped at roughly 1 MiB and base64 adds about a third, so an image must be ≲ 700 KB. **First task: measure the real compressed size** produced today (the compression code is not in `app.js`; find it and check dimensions/quality).
- Oversized or failed receipts stay device-only, are marked **"Not synced"** in the entry, and have a retry.
- Upload receipts **after** entries (entries must never wait on photos). Download lazily — only when an entry's receipt is opened or on Wi-Fi after the main sync.
- Alternative if photos routinely exceed the cap: Firebase Storage (reported to require a billing card even within free limits — verify), at `users/{uid}/receipts/{id}`.

---

## 10. UI / UX

**Header:** a small cloud icon beside the privacy toggle (hidden when sync is off). States: synced, syncing (animated), offline with count, needs attention. Tap → Settings → Sync.

**Settings → new card "Sync across devices"** (placed just under Backup & restore):
- Off state: one line of benefit, privacy note, **Turn on sync** button.
- On state: account email, **Synced 2 min ago**, **Sync now**, device list (name, platform, last seen; rename; remove), **Sync activity** (expandable), **Turn off sync**, **Delete my cloud copy**.
- Note: "PIN, theme and hide-balances stay on each device."

**Dialogs** (plain language, one decision each): first merge (8.4), mass-delete pause (7.5), reset/restore choice (7.5), update-required, stale-device return.

**Copy rules:** same words for the same action everywhere ("Sync now" → toast "Synced"), errors say what happened and what to do.

**Accessibility:** status is announced via an `aria-live` region; the icon has a text label; dialogs reuse the existing modal focus handling.

---

## 11. Code changes — by file

| File | Change |
|---|---|
| `js/sync/sync-engine.js` *(new, classic script)* | Hashing, diff, tombstones, push/pull orchestration, guards, activity log, state machine. No Firebase imports. |
| `js/sync/merge.js` *(new)* | Pure merge functions (LWW, debts, goals, settings allow-list). Easy to unit test. |
| `js/sync/firebase-transport.js` *(new, ES module, lazy)* | Auth, Firestore access, device registry, wipe. The only file that knows Firebase. |
| `js/sync/firebase-config.js` *(new)* | Public project config + `SYNC_AVAILABLE` flag. |
| `vendor/firebase/` *(new)* | Pinned SDK files. |
| `js/state.js` | `persist()` calls `App.sync?.notifyLocalChange()`; new `applyRemoteChanges()`; stamp `updatedAt` on every record type; goal contributions; deterministic auto-post ids; reset/import hooks. |
| `js/views/goals.js` | Show saved amount from contributions; contribution history. |
| `js/views/settings.js` | New Sync card; guard dialogs for reset/restore/import. |
| `js/app.js` / `index.html` | Header status icon; boot wiring; `aria-live` region. |
| `css/components.css` | Sync card and status styles. |
| `sw.js` | Cache `vendor/firebase/*` when sync is first enabled; bump cache version. |
| `firestore.rules`, `firebase.json` | Rules and (if Q1 = Hosting) hosting config. |
| `tools/build_portable.py` | Ensure the portable bundle still builds with sync disabled. |
| `tests/self-test.html` + `tests/sync-sim.html` *(new)* | See section 12. |
| `README.md`, `USER_GUIDE.md`, `guide.html`, `llms*.txt`, `KNOWLEDGE_GRAPH.md`, `knowledge-graph.json` | Document sync and the privacy statement. |

Schema bump: `ledger.schemaVersion` 1 → 2 (goal contributions, `updatedAt` everywhere), with a one-way migration in `normalizeLedgerData` and a pre-migration snapshot.

---

## 12. Testing plan

**Unit (pure, in `self-test.html`)** — merge rules: newer wins, tie-break, future-dated clamp, delete vs. edit both ways, debt payment union, goal contributions from two devices, settings allow-list excludes PIN/theme, deterministic auto-post id dedup, trash round-trip.

**Two-device simulator (`tests/sync-sim.html`)** — two engines with separate local stores sharing a fake transport that can go offline, delay, reorder, and duplicate messages. Scenarios: edit same entry on both; delete on A while B edits; both offline then reconnect; both auto-post the same bill; one device boots empty (mass-delete guard fires); stale-device return; 5,000-entry bootstrap.

**Rules tests** — Firebase emulator (Firestore + Auth): stranger denied, wrong email denied, malformed record denied, mismatched doc id denied, owner allowed. *Prerequisite: Node 18+ and Java 11+ for the emulators. This repo has no Node toolchain today; this is a dev-only requirement, the app itself stays build-free.*

**Real-device checks (manual checklist)** — sign-in on the three Phase 0 targets; add entry on phone → appears on laptop; airplane mode edits then reconnect; sign-out/in; reset with sync on; installed-app offline start; PIN stays per device.

**Existing checks must keep passing:** the 8 self-tests, all pages render without console errors.

---

## 13. Phases, effort, and "done" criteria

| Phase | Work | Est. | Done when |
|---|---|---|---|
| **0** | Create Firebase project (region, Auth, Firestore, Hosting decision). Spike page on 3 devices. | 0.5 d | Sign-in and one write succeed on Android app, iPhone app, desktop. Q1/Q2 settled. |
| **1** | Engine core with fake transport: record model, diff/hash, merge rules, tombstones, `applyRemoteChanges`, schema 2 migration, goal contributions, deterministic auto-post ids. | 1 d | Unit tests + simulator scenarios pass. No cloud involved. |
| **2** | Firebase transport, auth, push/pull, bootstrap flows, device registry, rules file. | 1 d | Two real devices stay in sync including offline catch-up and deletions. |
| **3** | UI: header status, Settings card, dialogs, mass-delete and reset/restore guards, activity log. | 0.5–1 d | Every state reachable and readable on phone and desktop; copy reviewed. |
| **4** | Receipt sync (Firestore docs) with "Not synced" fallback. | 0.5 d | Photo added on one device opens on the other; oversized photo handled gracefully. |
| **5** *(optional)* | Passphrase encryption (PBKDF2 → AES-GCM via WebCrypto). | 0.5–1 d | Cloud documents unreadable without the passphrase; wrong passphrase gives a clear error. |
| **6** | Rules emulator tests, docs, SW cache bump, portable rebuild, release checklist. | 0.5 d | All checks in section 12 green. |

**Total ≈ 4–5 days** (3.5–4 without Phase 5). Phases 1 and 2 can ship behind a hidden flag first.

---

## 14. Rollout and rollback

- Ship with `SYNC_AVAILABLE = false` until Phase 3 is complete; enable per device from Settings.
- **Rollback is always safe:** turning sync off or signing out leaves the local ledger intact; the cloud copy can be deleted from Settings.
- Keep the manual **Download full backup** prominent — it remains the last line of defence and should be recommended before first enabling sync.

---

## 15. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Google sign-in fails in iPhone home-screen app or via redirect on GitHub Pages | Sync unusable on that device | Phase 0 spike; Firebase Hosting; email-link fallback |
| Empty/corrupt local ledger pushes mass deletions | Data loss everywhere | Mass-delete guard, safety snapshots, existing storage fallback fixes |
| Clock skew on a device | Wrong "newest" winner | Future-clamp, server timestamps for ordering, activity log |
| Concurrent offline edits to the same record | One edit lost (last wins) | Per-record granularity, debt/goal special merges, activity log |
| Duplicate auto-posted bills | Wrong balances | Deterministic ids (5.4 #5) |
| Free-quota overrun | Sync pauses | Debounce, batching, cursor-based pull, budget alert |
| SDK size / offline availability | Slower first enable | Lazy load, vendored + cached by SW |
| Forgotten passphrase (Phase 5) | Cloud copy unrecoverable | Clear warning at setup; local data unaffected; manual backups |

---

## 16. Pre-build checklist

- [ ] Owner answers Q1–Q7 (recommendations apply if no answer).
- [ ] Google account to own the Firebase project; email(s) for the allow-list.
- [ ] Decide the hosting domain.
- [ ] Confirm current Firebase free-plan limits and (if Storage is chosen) billing requirements.
- [ ] Measure typical receipt size.
- [ ] Install Node + Java **only if** running the rules emulator tests.
- [ ] Back up the current ledger (Download full backup) before the schema-2 migration is first run on real data.
