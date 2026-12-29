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

## Optional AI explanations

The owner can preview the exact aggregate report data before confirming a request to OpenAI. The request includes the selected dates, satang totals and transaction count. The dashboard recalculates the report before sending and rejects expired or changed previews. The AI explanation appears alongside the original Money report.

AI explanations are disabled by default. For a single-host deployment, initialize a new ledger on persistent storage outside the repository, using an existing directory writable only by your dashboard service account.

```powershell
node dashboard/scripts/init-assistant-ledger.cjs <absolute-path-to-new-ledger>
```

Set the server-only `KENGY_ASSISTANT_LEDGER` to that absolute path, configure `OPENAI_API_KEY`, and set `KENGY_ASSISTANT_ENABLED=true`. Restart the server. All dashboard processes must share the same ledger on the same host. Preserve it across restarts and deployments. Use a single authoritative ledger and pause AI calls if its current state is lost or uncertain.

The dashboard reserves up to the model's documented context window and the request's 512-token output limit before sending. It uses GPT-6 Luna's Standard long-context cache-write and output rates plus 10% headroom. It reduces the reservation using reported token usage after a successful response. Uncertain requests keep their reservation, and a submitted preview cannot be sent twice. The app-wide cap is **USD 2.40 per UTC calendar month**, within the USD 3 project target. The cap applies to calls through this dashboard. Review the pricing assumptions before enabling the feature. [Model limits](https://developers.openai.com/api/docs/models/gpt-6-luna) · [Pricing](https://developers.openai.com/api/docs/pricing?context-length=long)

## Verify

```powershell
npm test --prefix dashboard
npm run typecheck --prefix dashboard
npm run build --prefix dashboard
npm run test:browser --prefix dashboard
node --test --test-name-pattern 'dashboard Money entry' src/storage/backup.test.cjs
```

The browser test starts the production build and a fictional Supabase HTTP server on loopback. It uses an installed Edge browser by default. Set `PLAYWRIGHT_CHANNEL` to another installed Chromium channel if needed. The [database tests](../docs/private-sync.md#verify-without-a-hosted-project) verify PostgreSQL access and the write protocol separately.
