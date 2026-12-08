# Security Specification: NusaNet Ops RT-RW Net

## 1. Data Invariants
1. **Identity Integrity**: Every document across `users`, `packages`, `nodes`, `customers`, `devices`, `partners`, `salesLeads`, `transactions`, and `tickets` must carry `ownerId == request.auth.uid` on creation. `ownerId` and `createdAt` are strictly immutable after creation.
2. **Temporal Integrity**: `createdAt` on creation and `updatedAt` on both creation and update must strictly equal `request.time`. Client-forged timestamps are rejected.
3. **Email Verification Gate**: All authenticated reads and writes require `request.auth != null && request.auth.token.email_verified == true`. Unverified tokens are rejected even if the email string matches an admin address.
4. **PII Isolation**: Customer PII (`phone`, `address`) and user private contacts (`users/{uid}/private/{docId}`) are never readable via blanket `isSignedIn()`. Reads are strictly scoped to `isAdmin()`, `ownerId == request.auth.uid`, or `portalUid == request.auth.uid`.
5. **Relational Integrity**: Sub-collection `users/{uid}/private/{docId}` requires parent `/users/{uid}` to exist (`exists(...)`). `tickets` creation by a customer requires the referenced `/customers/{customerId}` document to exist.
6. **Terminal State Locking**: Once a `FinancialTransaction` reaches `status == 'lunas' | 'batal'`, a `SupportTicket` reaches `status == 'selesai'`, or a `SalesLead` reaches `stage == 'aktif' | 'batal'`, non-admin updates are strictly blocked.
7. **ID Poisoning & Payload Bounds**: Every document ID path variable is validated with `isValidId(id)` (`^[a-zA-Z0-9_-]+$`, max 128 chars) on single-doc operations. Every string has an explicit `.size()` bound.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Admin Email Spoof**: `{ uid: "attacker", email: "achmadkosyiem@gmail.com", email_verified: false }` attempting read/write on `/customers/c1`. -> `PERMISSION_DENIED`.
2. **Self-Assigned Admin Role**: Authenticated user creates `/users/{uid}` with `role: "admin"` instead of `"pelanggan"`. -> `PERMISSION_DENIED`.
3. **Shadow Ghost Field Injection**: Creating `/packages/pkg1` with valid fields plus `"isPromoted": true`. -> `PERMISSION_DENIED`.
4. **Timestamp Forgery**: Creating `/transactions/tx1` with `createdAt` set to a past client date instead of `request.time`. -> `PERMISSION_DENIED`.
5. **OwnerId Hijack on Create**: Non-admin user creating `/salesLeads/lead1` with `ownerId: "victim_uid"`. -> `PERMISSION_DENIED`.
6. **Immutable Field Mutation**: Updating `/customers/c1` to change `ownerId` or `createdAt`. -> `PERMISSION_DENIED`.
7. **ID Poisoning**: Creating `/nodes/../../etc/passwd` or 500-char doc ID. -> `PERMISSION_DENIED`.
8. **Blanket List Scraping**: Non-admin authenticated user executing `list` on `/customers` without `where('portalUid', '==', uid)`. -> `PERMISSION_DENIED`.
9. **Cross-Tenant PII Read**: Authenticated user A reading `/users/userB/private/contact`. -> `PERMISSION_DENIED`.
10. **Terminal State Reversal**: Non-admin updating `/transactions/tx1` where existing `status == "lunas"` back to `"pending"`. -> `PERMISSION_DENIED`.
11. **Value Poisoning on Whitelisted Key**: Portal user updating `/devices/d1` `ssid` with a 500-character string or numeric type. -> `PERMISSION_DENIED`.
12. **Orphaned Ticket Creation**: Creating `/tickets/t1` referencing non-existent `customerId: "nonexistent_cust"`. -> `PERMISSION_DENIED`.
