# Finance Audit Pro

A single-owner weekly collection ledger for English and Telugu users. Angular and Capacitor share one web build. Supabase Auth identifies the owner. PostgreSQL owns payment posting, installment allocation, reversal and reconciliation. IndexedDB stores pending offline collections.

## Local development

Use Node 24 and the npm version in package.json. Run `npm ci` and `npm start`. Use a development Supabase project and the environment files in src/environments. Provision an existing owner UUID in public.app_owners as described in migration 202611110006. Disable public registrations in Supabase Auth. Never place the service role key in browser configuration.

Run `npm test`, `npm run test:ledger`, `npm run lint`, `npm run format:check` and `npm run build`. The ledger suite creates a disposable PostgreSQL database with simulated Auth functions, applies the migrations, checks ownership and balances, and restores a snapshot into a separate engine. It needs no deployment credentials. For Android, run `npx cap copy android` after building, then run `gradlew.bat assembleDebug` from android with the Android SDK and Java configured.

## Release procedure

1. Pause collections during the upgrade. Reconcile any old failed or syncing outbox rows against the ledger before retrying. Requests saved before this release may have reached the server without a retry key.
2. Verify a restorable backup and the owner's app_owners.user_id. Review the existing app_owners rows and confirm only the intended account is provisioned.
3. Apply outstanding migrations in filename order through 202612210002_daily_collections.sql on staging first. Deploy the web client, updated Android build and whatsapp-send-report function together. Refresh existing browser tabs. Older clients cannot post without the new request key.
4. Check a partial installment, retry, reversal, and pending gateway reconciliation using test data. Review old completed online_payments with a null payment_id manually to avoid posting the same receipt twice. A ledger reversal does not refund money at the gateway.
5. Verify the WhatsApp gateway and recipient on a test account with permission to send. Confirm the received message and audit entry. Production credentials and external delivery are outside the local tests.

Dates for collections and overdue totals use India time. Overdue means an unpaid amount with a due date before today. A current-week overdue installment appears in both measures. Offline navigation requires an owner check earlier in the same browser tab. Unsynced payments exist only on the originating device. Sync them before clearing site data or switching devices.

## Backup and recovery

Use a managed full database backup for disaster recovery, including Supabase Auth. Keep a separate copy of uploaded R2 objects and function configuration. For a supplemental public schema archive, use the PostgreSQL client tools with a configured PG service and password file. Run `node scripts/ledger-archive.mjs backup <service-name> <new-file.dump>` outside source control on encrypted storage. Run `node scripts/ledger-archive.mjs restore <isolated-service-name> <file.dump>` only against a fresh recovery database with matching Auth users, auth functions, roles and extensions. The restore uses a single transaction and never drops existing objects. Compare payment counts, reversal history, allocation totals and balances with the source before any cutover. Restrict archive access because settings can include gateway credentials.

The older design and review notes are historical. Use the current migrations, package.json and application routes for the implemented stack.

## Version 1.1 collections

The Collections page groups active customers by the existing village filter. The daily target is the remaining amount due through today plus today's payments applied to those installments. Advances appear only in received totals until their due date. Amounts reflect posted data. Refresh after syncing another device. The FIFO cash button posts the entire displayed amount immediately, with a server-side balance check. Use the normal form for partial payments, advances, other methods, offline entries and LIFO. Use Ledger to reverse mistakes with a reason or download a PDF for a verified unreversed payment. PDFs use a rendered page to preserve Telugu text.

## Optional WhatsApp automation

1. Apply migrations through 202612210002_daily_collections.sql. Deploy whatsapp-send-report with normal JWT verification. Deploy whatsapp-dispatch using the dedicated scheduler secret with `supabase functions deploy whatsapp-dispatch --no-verify-jwt`. This endpoint rejects requests without its separate secret. Keep these credentials out of the web app.
2. Configure the OpenWA connection in Settings. Set the function secrets DISPATCH_SECRET to a fresh random secret of at least 32 characters, DISPATCH_GATEWAY_URL to the exact trusted HTTPS base URL, and DISPATCH_ENABLED to false. Use separate credentials per environment.
3. Configure Vault with the full function URL and matching secret as described in scripts/schedule-whatsapp.sql. On staging, install the optional schedule using that script. It runs every five minutes. Check cron and HTTP responses. The disabled worker returns the eligible count without reserving messages or contacting the gateway.
4. In Settings, add each subscription separately after confirming permission. Bare ten-digit numbers use India country code 91. Use international format with a leading plus for other countries. A changed customer phone needs renewed consent. Disable and replace outdated subscriptions. No production subscription is created automatically.
5. Only after approval, test with an authorized recipient in an isolated staging project. Set DISPATCH_ENABLED to true for that test. Enabling can send eligible messages immediately, including confirmations for records created in the previous 24 hours after subscription. Confirm receipt on the device and inspect Recent send attempts. Keep production disabled until verified.

All times are IST. Installment reminders run on the due date, overdue reminders on Mondays, and balance statements on Sundays between 09:00 and 17:59. Owner summaries start at 20:00 and reflect the ledger at dispatch. Customer statements show due and outstanding amounts. No reminders are backfilled after a missed window. Each run takes up to ten sends and polls up to three accepted messages for delivery evidence for 72 hours. Accepted means the gateway returned an ID. Delivered requires a delivery or read receipt. Check the gateway for unknown, failed or stuck sending rows. The worker never automatically retries an ambiguous send. Switch DISPATCH_ENABLED off to pause new runs. Previously queued or in-flight calls may finish.

