# GAS backend synchronization contract

This repository currently contains the SakuRapi browser client, but does not contain
the deployed Google Apps Script project source (\`Code.gs\`, \`doPost\`, sheet setup, or
Drive upload handlers). The requirements below are therefore the server-side work
that must be checked against the separately deployed GAS project before declaring
end-to-end synchronization repaired.

## Request transport

The browser sends a JSON request body using \`POST\` to the configured Web App \`/exec\`
URL. It deliberately uses \`Content-Type: text/plain;charset=utf-8\` to avoid a browser
CORS preflight. The GAS \`doPost(e)\` handler must parse \`e.postData.contents\`.

\`\`\`json
{
  "action": "transactions.create",
  "v": 1,
  "auth": "session-token-or-null",
  "idem": "stable-operation-key",
  "payload": {}
}
\`\`\`

All handlers must return the same JSON envelope:

\`\`\`json
{
  "status": "success",
  "code": "OK",
  "message": "",
  "data": {},
  "meta": {
    "schemaVersion": "1.0.0",
    "timestamp": "2026-11-29T00:00:00.000Z"
  }
}
\`\`\`

For an application error, use \`status: "error"\`, a stable machine-readable \`code\`,
and a safe user-facing \`message\`. In particular, use \`LOCK_TIMEOUT\` only when the
operation has not been applied and the caller may safely retry with the same key.
A JSON envelope should be returned for application errors; do not return an HTML
login page or an Apps Script exception page as the normal API response.

## Required action/data contract

The current UI calls these actions:

- Reads: \`transactions.list\`, \`wallets.list\`, \`budgets.list\`.
- Writes: \`auth.login\`, \`auth.logout\`, \`auth.verifyPin\`, \`transactions.create\`,
  \`transactions.transfer\`, \`transactions.delete\`, \`file.ticket\`, and \`file.upload\`.

Read responses must contain arrays in \`data.transactions\`, \`data.wallets\`, and
\`data.budgets\` respectively. A missing or wrongly typed collection is a contract
failure, not an empty collection.

\`transactions.create\` must return \`data.transaction.id\` and an \`uploadNonce\`
when receipt upload is enabled. The UI uses \`stepUpToken\` from
\`auth.verifyPin\` for \`transactions.delete\`.

## Exactly-once effects for writes

The browser now keeps an idempotency key stable for an uncertain retry of the same
logical request during the current page session. That alone cannot guarantee exactly
once: the deployed GAS backend must enforce it durably.

For every mutating action:

1. Require a non-empty \`idem\` key, except explicitly exempted authentication actions.
2. Acquire a \`LockService\` script/document lock before checking and applying a write.
3. Under the lock, check the durable ledger for that key. If it already exists, return
   the previously stored result and do not apply the operation again.
4. Apply the business mutation and persist the key with that mutation in the same
   durable record or operation journal. Do not rely only on \`CacheService\` or a
   short-lived in-memory map.
5. Flush spreadsheet writes before returning success, then release the lock in
   \`finally\`.

The idempotency journal must survive a browser refresh and a GAS execution restart.
Where the data model cannot store the key in the business row itself, use a durable
operation journal with a recovery/reconciliation procedure for partial failures
between Sheets and Properties/Drive.

### Action-specific safeguards

- \`transactions.create\`: persist the operation key with the transaction row. A
  retry must return the same transaction ID and upload nonce.
- \`transactions.transfer\`: treat debit and credit as one logical transfer. A retry
  must not debit or credit either wallet again. Store a durable transfer record keyed
  by \`idem\` and reconcile both sides before reporting success.
- \`transactions.delete\`: archive the same transaction only once; validate
  \`expected_updated_at\` and the server-verified \`stepUpToken\`.
- \`file.upload\`: enforce uniqueness for the entity + upload nonce before creating a
  Drive file. Store the resulting Drive file ID against the transaction/receipt
  record; a retry must return that existing file rather than create another one.
- \`file.ticket\`: issue a bounded, single-purpose ticket and validate its binding to
  the entity, entity ID, upload nonce, and expiry during upload.

## Client-side behavior added in this branch

- An invalid non-empty \`/exec\` URL now returns \`CONFIG_ERROR\`; it no longer silently
  switches to Preview Mode. Preview Mode is only selected when the URL is blank.
- Writes are not retried automatically after a transport failure, because the client
  cannot know whether GAS committed the operation before the response was lost.
- A retry of the same write payload during the current browser session reuses the
  same idempotency key. Authentication sessions are separated.
- Reads are deduplicated only when action, payload, and session match.
- HTTP errors, invalid JSON/HTML responses, and malformed response envelopes are
  surfaced distinctly.
- Data refreshes are serialized. A refresh requested while another is running is
  queued, preventing a pre-write response from becoming the final displayed state.
- The three datasets are applied as one validated snapshot; a partial response does
  not overwrite previously loaded data.

## Deployment verification still required

Before deploying the frontend branch, inspect the actual GAS project and verify:

- the deployed version matches the source being reviewed;
- \`doPost(e)\` accepts the payload and returns the envelope above;
- all actions listed above exist and match the payload/response contract;
- idempotency is durable and guarded by a lock;
- spreadsheet row headers, date/amount types, wallet balance rules, and archived
  transaction filtering match the UI;
- Drive receipt permissions remain private and a retry does not create duplicate files;
- the Web App deployment is accessible to the intended audience and does not return
  a Google sign-in HTML page to the browser client.

Do not mark production synchronization as fully verified until these server-side
checks pass against the deployed Web App and its target Spreadsheet/Drive.
