# One-time bridge for migration 0147

This branch starts at the December 9 production release `94f38a61f2`. Keep it separate from canary. Merging this tree into canary would mix two different application versions.

The bridge adds the nullable resource permission subject and keeps the original unique index. Its workspace upserts work with both index definitions. The full candidate applies 0147 and later migrations.

## Before serving traffic

1. Rehearse on an approved, isolated restore of the database and corresponding objects. Compare account access, wallet and ledger values, messages, file references and object bytes. Reconcile concurrent writes and payments. Require a fresh verified backup for each deployment.
2. Verify active routing, deployed commit, storage mounts and all writers. Deploy this bridge by immutable image reference with its guarded bundle. Test a workspace write, then drain every legacy process before allowing the full candidate to migrate.
3. Before switching traffic to the full candidate, prepare a recovery release that supports both member grants and Trash. Test recovery after a traffic switch, including the deploy launcher's interrupted-transition recovery. Check workspace and member grants on one resource, tenant isolation and a trashed workspace document.

## Recovery limit

The bridge predates Trash. A rollback to it after the full candidate accepts writes can expose deleted resources. This bundle refuses that transition. The deployment launcher can retain a pending transition if automatic recovery is refused. Preserve that state and use a rehearsed, compatible recovery procedure. Never restore an old snapshot over newer payments or messages.

The guard runs in the target release bundle. Other launchers and manual image starts can bypass it. Keep the existing Production release in place until the backup rehearsal and recovery procedure are complete.
