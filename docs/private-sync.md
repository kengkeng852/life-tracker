# Private cloud sync

Kengy keeps the working copy in SQLite. More → Backup offers a manual sync for Habits, Planner, Nutrition, Money, Notes, and Reflection. After signing in, enable sync on each device and tap **Sync now**. Signing in and enabling sync send no app records. The app keeps the sign-in session in memory and asks for the owner credentials again after restarting. **Pause sync** keeps the device's sync history and pending uploads for when you re-enable it.

Each changed area has its own cloud revision. An interrupted upload retries with the same operation ID, including after an app restart. Deleting a record changes the area's next revision. If two devices change the same area independently, open **Review versions** in Backup. Compare the device and cloud copies before choosing which version to keep. Backups imported from Files still require a clean installation.

While syncing or applying a cloud version, the app shows a progress screen. A downloaded update refreshes only the screens that use that area. If an editor is open for that area, finish or discard the edit before applying the cloud version. Drafts in other areas remain open.

## Configure a disposable project

1. Start a local Supabase development stack and apply the SQL files in `supabase/migrations/` in filename order. You can also apply them to a disposable test project after reviewing their contents.
2. Enable email and password sign-in. Turn off public signup and anonymous sign-in. Create and confirm an owner account in Supabase Auth. Copy its user UUID.
3. From a trusted SQL editor, set the single sync owner. Replace the placeholder with the UUID from step 2.

   ```sql
   insert into kengy_private.sync_owner (user_id)
   values ('<owner-auth-user-uuid>'::uuid);
   ```

4. Copy `.env.example` to `.env.local`. Enter the project origin and its `sb_publishable_…` key. Restart Expo after changing the environment. Keep account credentials in Supabase Auth and enter them into the app's sign-in form. Use the publishable key with the mobile app and any owner-scoped dashboard.
5. In the app, use **Check cloud connection** to verify the deployment and sign in as the owner. Enable sync and test with fictional records. A second installation signed in as that owner can download those records after it enables sync too.

The [desktop dashboard](../dashboard/README.md) reads the latest version 9 Money payload from `public.kengy_sync_sections` with the owner's Auth session. It uses the same revision-checked write RPC as mobile. An owner-only receipt RPC lets the dashboard confirm a retried save even after another device removes the entry. Keep `kengy_private` out of the exposed Data API schemas.

## Verify without a hosted project

Use a disposable local PostgreSQL or Supabase instance with the migrations applied. As the local database administrator, execute `supabase/tests/kengy_private_sync.sql` with errors enabled. The script provisions two synthetic users, checks owner access and revision behavior, then rolls back. On a machine without a PostgreSQL service, the same script can run on PGlite 0.6.4 with a local Auth shim:

```powershell
node tools/check-private-sync-postgres.cjs "<path to the installed @electric-sql/pglite package>"
node --test src/storage/backup.test.cjs src/storage/cloud-connection.test.cjs
```

The PGlite check verifies PostgreSQL privileges, RLS and the write protocol. Physical device tests for native sign-in, offline retry and private data sync require a configured Supabase development stack or disposable test project.
