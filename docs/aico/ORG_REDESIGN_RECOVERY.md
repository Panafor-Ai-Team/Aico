# Organization redesign recovery checklist

Use this with the [implementation plan](./ORG_REDESIGN_PLAN.md) for releases that change stored data, billing, access, uploads or background work. This is a proposed procedure. Every box starts open. A documentation merge supplies no recovery evidence.

A push to `canary` can trigger the [deployment workflow](../../.github/workflows/deploy-canary.yml). The [deployment script](../../scripts/panachat-deploy-remote.sh) requires a strict [backup](../../scripts/panachat-backup.sh) before the new slot starts. Treat startup as the first possible migration. Waiting for traffic to switch is too late.

## 1. Before merging a data change

- [ ] Record the candidate commit, running and rollback images, worker versions, migration plan for both journals and supported ledger modes. Name a release owner and recovery owner. Agree on maximum downtime and acceptable data loss. Require zero unexplained financial differences.
- [ ] Review the generated SQL and backfill separately. Stop for unexpected drops, truncation, cascades, rewrites, duplicate posting risks, upstream journal changes or unbounded locks. Define timeouts, batch size, restart cursor, dry-run totals and a stop condition for each repair.
- [ ] Verify every active and rollback writer understands existing records after the change. Drain incompatible workers. Before adding restrictive team references, prove archived teams survive edits and retries, including requests from old clients.
- [ ] Choose a consistent recovery boundary for the database, object storage and outstanding work. Either pause and drain writers through capture or demonstrate a tested way to reconcile concurrent writes and deletions. Include uploads, scheduled jobs, callbacks, provider operations and ledger entries. Record how to preserve writes accepted after capture.
- [ ] Rehearse steps 2–4 on an isolated, representative copy with the candidate and rollback images. Disable external sends, payments, provider mutations and real credentials. Measure recovery time and replay lag. Repeat after changes to the migration or recovery path.
- [ ] Record independent security review for changes to billing, authorization or tenant isolation. Resolve blocking findings before merge. Confirm the deployment can enforce the checks required before startup. If that is impossible, hold the release.

## 2. Before the candidate starts

- [ ] Confirm the target environment, database identity, mounted storage and available space. Protect an independent recovery copy from rotation throughout the rollback window. Retain timestamps, checksums and access-controlled locations in the private release record.
- [ ] Require the SQL dump and corresponding RustFS archive from the intended capture. Verify both completely. Matching names alone cannot prove consistency. Stop on missing, truncated, unreadable, mismatched or unexpectedly empty data. If uploads are legitimately absent, document the verified empty source and retain an empty archive.
- [ ] Restore the pair into a fresh isolated database and separate object store. Validate required extensions and migrations. The [restore drill](../../scripts/panachat-restore-drill.sh) checks summary counts and can finish with a warning when the archive is absent. Require an actual object restore and file checks before proceeding.
- [ ] Establish totals at the same recovery boundary using the table below. Compare them with the restored copy. Where writes continued, account for the exact delta. If the process cannot identify what changed since capture, stop.

## 3. Prove preservation and replay

Run the comparison on the restored baseline, after upgrade, after an interrupted migration and restart, and after the compatible rollback build handles requests. Compare per organization and per affected account. Global sums alone can conceal cross-tenant transfers.

| Area                    | Evidence required                                                                                                                                                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema and history      | Both journals match the approved migration list. Restart causes no duplicate work. Compare stable IDs, counts and content digests for affected records. Document every intentional change.                                                            |
| Teams and access        | Memberships, generations, team links, invitations and assignments remain correctly scoped. Archived teams retain history. Removed and rejoined users cannot inherit prior privileges.                                                                 |
| Money                   | Compare wallet balances, signed transactions, funded allocations, prepayments, refunds and settled usage in native integer units. Verify each authorized delta exactly once. Separate commitments, holds and actual debits.                           |
| In-flight work          | Match hold IDs, epochs, cycle boundaries, pending removals, renewals, provider receipts and outbox states. Replay a timeout and a late settlement. Verify no duplicate charge, lost refund or reactivated key.                                        |
| Conversations and files | Compare topics, messages, attachments and file metadata. Match every expected object to its storage key, version where available, size and digest. Verify representative reads and denials through the app. Preserve valid deletions and revocations. |

## 4. Stop and recover

1. If any comparison fails, stop rollout and affected writers. Keep access denials in force. Preserve queues, logs, failed state and the original recovery copies. Record the last confirmed consistent point.
2. If storage remains consistent, switch to a proven compatible build and verify workers and flags. Application rollback leaves committed changes in the database. Do not run a destructive reverse migration as a shortcut.
3. For suspected corruption, retain the current system for investigation. Restore into a separate target. Recover accepted changes through the agreed boundary using verified logs or replay records. Reconcile external receipts before retrying any side effect. Never overwrite the live system with an older dump.
4. Repeat the comparisons, test tenant boundaries and obtain release and recovery owner sign-off before switching traffic or resuming jobs. Resume gradually and monitor errors, pending work age, duplicate receipts and financial differences. Stop again on divergence.

## Evidence to retain

Record the exact revision, capture boundary and time, archive verification, test environment, observed differences, recovery duration, replay coverage, reviewer and go or hold decision. Keep identifiers, secrets, backups and raw logs out of public issues and pull requests. Require a new decision when the release revision or recovery assumptions change.
