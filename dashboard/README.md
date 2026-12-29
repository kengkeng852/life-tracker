# Kengy Money dashboard

The private desktop dashboard reports income, spending, net, weekly cash flow and spending by category. Date and category filters apply to all reports and transactions. The default date follows Bangkok time. Amounts are stored and totaled in satang.

## Run locally

Use Node.js 22.18 or later. Follow the [disposable Supabase setup](../docs/private-sync.md#configure-a-disposable-project) and apply the dashboard receipt migration along with the earlier sync migrations.

1. Copy `.env.example` in this directory to `.env.local`. Set `SUPABASE_URL` to the Supabase origin and `SUPABASE_PUBLISHABLE_KEY` to its publishable key.
2. Run the following commands from the repository root.

   ```powershell
   npm ci --prefix dashboard
   npm run dev --prefix dashboard
   ```

3. Open the local URL printed by Next.js and sign in with the provisioned sync owner account. If you already have fictional data in the mobile app, use **Sync now** there to publish its Money records.

Use **Add entry** for manual income or expense. After a successful save, pull it into the mobile app with **Sync now**. If both copies changed independently, use **Review versions** in the mobile app. If the dashboard cannot confirm a save, keep the tab open and use **Retry this entry**. The original draft stays in memory and the dashboard pauses report navigation until the save is confirmed. You can still sign out after confirming that you want to discard the draft. The entry may already have been saved to the cloud.

## Verify

```powershell
npm test --prefix dashboard
npm run typecheck --prefix dashboard
npm run build --prefix dashboard
npm run test:browser --prefix dashboard
node --test --test-name-pattern 'dashboard Money entry' src/storage/backup.test.cjs
```

The browser test starts the production build and a fictional Supabase HTTP server on loopback. It uses an installed Edge browser by default. Set `PLAYWRIGHT_CHANNEL` to another installed Chromium channel if needed. The [database tests](../docs/private-sync.md#verify-without-a-hosted-project) verify PostgreSQL access and the write protocol separately.
