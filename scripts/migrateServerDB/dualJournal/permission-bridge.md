# Upgrading through migration 0147

Migration 0147 splits the unique resource permission index into workspace and member indexes. The original writer cannot use these partial indexes. Both blue and green share the database.

1. Use a clean checkout of `94f38a61f2f9d81a9560df1a0ec88d723609fbcd`. From that checkout, set `PATCH` to the absolute path of this directory's `permission-bridge.patch` in the new checkout. Run `git apply --check "$PATCH"` and then `git apply "$PATCH"`. Build the prior release with this patch and keep its guarded deployment bundle for rollback.
2. Rehearse with an isolated copy of the previous database. Back up the target database before upgrading. Deploy the bridge first. Its Docker migration runner adds the nullable column while retaining the old index. Confirm the active image carries `io.panafor.permission-schema=bridge` and verify a workspace permission write. Drain every unpatched writer, including workers and other replicas.
3. Use the guarded deployment bundle for the new image with label `member`. Verify the migration ledger, search readiness, a workspace grant and a member-specific grant on the same resource. Confirm a different member cannot use the individual grant.
4. If the new application fails, restore the bridge image with the guarded deploy script and leave the migrated database in place. Verify that a workspace update preserves individual grants. The bridge understands workspace-wide access only. Avoid administering individual grants until the new version is active again.

Never use the original image against the migrated database. The deploy guard checks the active and incoming images. It cannot check other hosts, old deployment scripts or manual database changes. Fresh installations on an empty database can bootstrap directly with the new image.
