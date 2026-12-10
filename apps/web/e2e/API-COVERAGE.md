# API coverage of the browser suite

Every API call `apps/web` can make, the screen flow that makes it, and the test (in `apps/web/e2e/`) that
drives it. Built from `lib/api.ts`, `lib/support-api.ts`, `lib/developers.ts`, `lib/connected-systems.ts`,
`lib/careers-page.ts`, `app/admin/costs-api.ts` and `features/sources/panels/ask-link.tsx`; each client
function was checked for a real caller. The web app reaches the API through two proxies: `/backend/*`
(= the API's `/*`) and `/api/auth/*` (Better Auth).

`node e2e/coverage.mjs` (run at the end of `pnpm test:ui`) reads the network log of the run and checks this
table: a row whose Test column starts with `-` is listed as not covered, with the reason; any other row must
have been hit, and any call the browser made that is not here is reported. Keep the table in step with
`lib/*.ts`; `node e2e/coverage.mjs --strict` fails when it is not.

Spec files: `01` account, `02` jobs, `03` job Set up, `04` people, `05` advanced, `06` results,
`07` settings, `08` support and admin, `09` misc.

| Method | Route | UI flow | Test |
| --- | --- | --- | --- |
| POST | /api/auth/sign-up/email | Create account | 01 sign up creates the account |
| POST | /api/auth/sign-in/email | Sign in, wrong password | 01 a wrong password is refused |
| POST | /api/auth/sign-out | Account menu > Sign out | 01 sign out lands on the sign-in page |
| GET | /api/auth/get-session | Invite page checks who is signed in | 07 invite a teammate, they accept |
| POST | /api/auth/request-password-reset | Sign in > Reset your password | 01 password reset |
| GET | /api/auth/reset-password/:token | The emailed link (the API redirects to the new-password page) | 01 password reset |
| POST | /api/auth/reset-password | The new-password page > Update password | 01 password reset |
| POST | /api/auth/update-user | Your account > Save name | 07 Your account: change the display name |
| POST | /api/auth/change-password | Your account > Change password | 07 Your account: a wrong current password |
| GET | /backend/auth/me | Every signed-in page | 01 sign up creates the account |
| GET | /backend/auth/organizations | Account menu (workspaces) | 07 joins as themselves, then switches |
| POST | /backend/auth/switch-organization | Account menu > Switch workspace | 07 joins as themselves, then switches |
| POST | /backend/organizations | - not covered: `createOrganization` has no caller in the web app (sign-up uses `/organizations/ensure`) |
| PATCH | /backend/organization | Settings > Company > Save name | 07 Company: rename the workspace |
| POST | /backend/organizations/ensure | Create account makes the workspace | 01 sign up creates the account |
| GET | /backend/organization/settings | Settings > Calling | 07 Calling: the number, the call setups |
| PUT | /backend/organization/settings | Calling > Move forward automatically | 07 Calling: the number, the call setups |
| GET | /backend/organization/members | Settings > Team | 07 invite a teammate, they accept |
| PATCH | /backend/organization/members/:id/role | Team > change access level | 07 change a teammate's access level |
| DELETE | /backend/organization/members/:id | Team > remove | 07 remove the teammate |
| POST | /backend/organization/members/:id/password-reset | Team > email a reset link | 07 change a teammate's access level |
| GET | /backend/organization/invitations | Settings > Team > Invites | 07 invite a teammate, they accept |
| POST | /backend/organization/invitations | Team > Invite a teammate | 07 invite a teammate, they accept |
| POST | /backend/organization/invitations/:id/resend | Team > new invite link | 07 a pending invite can get a new link |
| DELETE | /backend/organization/invitations/:id | Team > revoke invite | 07 a pending invite can get a new link |
| GET | /backend/invitations/:token | Invite page preview (signed out) | 07 invite a teammate, they accept |
| POST | /backend/invitations/accept | Invite page, existing account > Join | 07 joins as themselves, then switches |
| POST | /backend/invitations/accept-new | Invite page, new account > Join | 07 invite a teammate, they accept |
| GET | /backend/roles | Team (access levels list) | 07 invite a teammate, they accept |
| GET | /backend/permissions | Team > Access levels > open one | 07 Team: an access level shows what it can do |
| GET | /backend/jobs | Jobs, People, Reports, search menu | 02 Jobs shows the Sample job |
| POST | /backend/jobs | Jobs > Create job | 02 create a job |
| GET | /backend/jobs/:id | A job's pages | 03 description: paste, save |
| PATCH | /backend/jobs/:id | Set up > description, questions, status | 03 must-ask questions |
| DELETE | /backend/jobs/:id/sample | Jobs > Delete the sample job | 09 Delete the Sample job |
| GET | /backend/jobs/:id/readiness | Job header, Next line | 03 description: paste, save |
| GET | /backend/jobs/:id/knowledge | Set up > job documents | 03 description: paste, save |
| POST | /backend/jobs/:id/knowledge | Set up > upload the description as a file | 09 Job description: upload a text file |
| POST | /backend/jobs/:id/jd/assist | Set up > Draft from notes, Clean up, Suggest | 03 Suggest from the description answers |
| POST | /backend/jobs/:id/jd/text | Set up > Save description | 03 description: paste, save |
| GET | /backend/jobs/:id/requirements | - not covered: `getJobRequirements` has no caller (requirements arrive inside `GET /jobs/:id`) |
| PUT | /backend/jobs/:id/requirements | Set up > Save requirements | 03 requirements: fill in the sheet |
| POST | /backend/jobs/:id/requirements/draft | Set up > Fill from description | 03 Fill from description answers |
| GET | /backend/jobs/:id/careers-page | Set up > careers page panel | 03 careers page: make the form |
| POST | /backend/jobs/:id/careers-page | Careers panel > Make the form | 03 careers page: make the form |
| PATCH | /backend/jobs/:id/careers-page | Careers panel > Save websites | 03 careers page: make the form |
| DELETE | /backend/jobs/:id/careers-page | Careers panel > Turn off the form | 03 careers page: make the form |
| GET | /backend/jobs/:id/candidates | People and Review tabs, People page, Reports | 04 add one person |
| GET | /backend/jobs/:id/candidates/:id | - not covered: `getJobCandidate` has no caller |
| PATCH | /backend/jobs/:id/candidates/:id | - not covered: `updateJobCandidateStatus` has no caller (decisions go through `bulk-status`) |
| POST | /backend/jobs/:id/candidates/import/preview | Add people > Upload a CSV > Check rows | 04 CSV upload: paste rows |
| POST | /backend/jobs/:id/candidates/import/confirm | Upload a CSV > Add candidates | 04 CSV upload: paste rows |
| POST | /backend/jobs/:id/candidates/bulk-status | A decision, one or many | 04 bulk decisions |
| GET | /backend/jobs/:id/candidates/:id/stage-history | Person > Details > History | 04 decide on one person |
| GET | /backend/jobs/:id/candidates/:id/results | Person > Results | 06 a person's Results |
| POST | /backend/jobs/:id/candidates/:id/review-chat | - not covered: `askJobCandidateReview` has no caller (the panel uses the stream) |
| POST | /backend/jobs/:id/candidates/:id/review-chat/stream | Results > Ask about this call | 06 Ask about this call |
| POST | /backend/jobs/:id/candidates/:id/outbound-call | Person > Call now | 04 Call now is refused cleanly |
| GET | /backend/hiring/summary | Jobs, Needs you | 02 Jobs shows the Sample job |
| POST | /backend/v1/jobs/:id/candidate-links | Add people > Send a link | 04 ask-the-candidate link |
| GET | /backend/public/candidate-links/:token | The candidate opens the link | 04 ask-the-candidate link |
| POST | /backend/public/candidate-links/:token | The candidate submits the form | 04 ask-the-candidate link |
| POST | /backend/candidates | Add people > Add one person | 04 add one person |
| PATCH | /backend/candidates/:id | Person > Details > mobile number | 04 change a mobile number |
| GET | /backend/candidates | - not covered: `listCandidates` has no caller |
| GET | /backend/candidates/:id | - not covered: `getCandidate` has no caller |
| DELETE | /backend/candidates/:id | - not covered: `deleteCandidate` has no caller (no delete-person button yet) |
| GET | /backend/candidates/:id/export | - not covered: `exportCandidate` has no caller (no export button yet) |
| GET | /backend/voice-sessions | Calls, Reports | 06 Calls lists every call |
| GET | /backend/telephony/status | Jobs, Calls, People | 02 Jobs shows the Sample job |
| POST | /backend/agents/:id/voice-sessions | Start test call (browser) | 02 Start test call on the Sample person |
| GET | /backend/agents/:id/voice-sessions/:id | - not covered: only after a browser test call connects, which needs ElevenLabs WebRTC (no keys here) |
| POST | /backend/agents/:id/voice-sessions/:id/reconcile | - not covered: same, after a browser test call |
| POST | /backend/agents/:id/voice-sessions/:id/end | - not covered: same, ending a browser test call |
| GET | /backend/agents/:id/voice-sessions/:id/recording | Person > Results > recording player | 06 a person's Results |
| POST | /backend/agents/:id/voice-deployments | - not covered: `provisionVoiceDeployment` has no caller |
| GET | /backend/agents | Jobs, Calling, Call setups | 02 Jobs shows the Sample job |
| GET | /backend/agents/packs | Create a call setup | 09 Call setups: create a new one |
| GET | /backend/agents/:id | A job's header, a call setup | 09 Call setups: the list opens |
| POST | /backend/agents | Create a call setup | 09 Call setups: create a new one |
| GET | /backend/agents/:id/versions | A call setup's page | 09 Call setups: the list opens |
| POST | /backend/agents/:id/versions | Call setup > Save numbers (a new draft) | 09 Call setups: team numbers are saved |
| PATCH | /backend/agents/:id/versions/:id | Call setup > Save numbers | 09 Call setups: team numbers are saved |
| POST | /backend/agents/:id/versions/:id/publish | Create a call setup > Publish | 09 Call setups: create a new one |
| POST | /backend/agents/:id/:action | Call setup > Pause / bring back | 09 Call setups: Pause and then bring the setup back |
| GET | /backend/sessions | A call setup's page (conversations) | 09 Call setups: the list opens |
| POST | /backend/sessions | - not covered: the text-chat test of an agent is not on any screen a workspace owner reaches |
| GET | /backend/sessions/:id/events | - not covered: same |
| POST | /backend/sessions/:id/events | - not covered: same |
| GET | /backend/sessions/:id/tool-executions | - not covered: same |
| GET | /backend/tools | A call setup's page | 09 Call setups: the list opens |
| POST | /backend/tools/install-builtins | - not covered: `installBuiltInTools` has no caller |
| PATCH | /backend/tools/:id | - not covered: `setToolEnabled` has no caller |
| GET | /backend/agents/:id/tools | A call setup's page | 09 Call setups: the list opens |
| POST | /backend/agents/:id/tools | - not covered: tool grants are not on a screen a workspace owner reaches |
| DELETE | /backend/agents/:id/tools/:id | - not covered: same |
| GET | /backend/agents/:id/knowledge | - not covered: `listAgentKnowledge` has no caller (knowledge is per job and per company now) |
| POST | /backend/agents/:id/knowledge | - not covered: `attachAgentKnowledge` has no caller |
| DELETE | /backend/agents/:id/knowledge/:id | - not covered: `detachAgentKnowledge` has no caller |
| GET | /backend/knowledge/sources | Settings > Company (document sets) | 07 Company: a document set can be made |
| POST | /backend/knowledge/sources | Company > Document sets > make one | 07 Company: a document set can be made |
| DELETE | /backend/knowledge/sources/:id | Company > Document sets > remove | 07 Company: a document set can be made |
| GET | /backend/knowledge/documents | Settings > Company | 07 Company: add a company document |
| POST | /backend/knowledge/documents | Company > Add document; job description file | 07 Company: add a company document |
| DELETE | /backend/knowledge/documents/:id | Company > Remove | 07 Company: add a company document |
| POST | /backend/knowledge/documents/:id/reindex | - not covered: the Retry button shows only for a document that failed to read, and none fails here |
| POST | /backend/knowledge/search | Company > Check what HRVoice can find | 07 Company: add a company document |
| GET | /backend/audit | Settings > Activity | 07 Activity: changes are listed |
| POST | /backend/audit/exports | - not covered: `recordAuditExport` has no caller (the CSV download records it server-side) |
| POST | /backend/audit/export.csv | Activity > download CSV | 07 Activity: changes are listed |
| GET | /backend/audit/export.csv | - not covered: `auditExportCsvUrl` has no caller |
| POST | /backend/support/tickets | Get help > send a message | 08 customer: Get help sends a message |
| GET | /backend/support/tickets | Get help > your conversations | 08 customer: Get help sends a message |
| GET | /backend/support/tickets/:id | Get help > open a conversation | 08 customer: Get help sends a message |
| POST | /backend/support/tickets/:id/messages | Get help > reply | 08 customer: writes back to reopen |
| POST | /backend/support/tickets/:id/close | Get help > Mark as solved | 08 customer: writes back to reopen |
| GET | /backend/admin/support/tickets | Support inbox (platform admin) | 08 platform admin: the message is in the Support inbox |
| GET | /backend/admin/support/tickets/:id | Support inbox > open a ticket | 08 platform admin: the message is in the Support inbox |
| POST | /backend/admin/support/tickets/:id/messages | Support inbox > reply | 08 platform admin: the message is in the Support inbox |
| PATCH | /backend/admin/support/tickets/:id | Support inbox > status | 08 platform admin: the message is in the Support inbox |
| POST | /backend/admin/support/tickets/:id/link | Support inbox > Give to a company | 08 visitor chat |
| GET | /backend/admin/support/organizations | Support inbox > Give to a company | 08 visitor chat |
| POST | /backend/public/support/chats | Public site chat > Talk to a person | 08 visitor chat |
| GET | /backend/public/support/chats/:token | Public site chat (reload / poll) | 08 visitor chat |
| POST | /backend/public/support/chats/:token/messages | Public site chat > send again | 08 visitor chat |
| GET | /backend/status | Get help > status notice | 08 customer: Get help sends a message |
| GET | /backend/organization/api-keys | Settings > Advanced > API keys | 05 API keys: create a test key |
| POST | /backend/organization/api-keys | Advanced > Create key | 05 API keys: create a test key |
| DELETE | /backend/organization/api-keys/:id | Advanced > Revoke | 05 API keys: revoke one |
| GET | /backend/organization/webhooks | Advanced > Webhooks | 05 Webhooks: add an endpoint |
| POST | /backend/organization/webhooks | Advanced > Add endpoint | 05 Webhooks: add an endpoint |
| DELETE | /backend/organization/webhooks/:id | Advanced > delete an endpoint | 05 Webhooks: an endpoint can be deleted |
| GET | /backend/organization/webhooks/deliveries | Advanced > Delivery log | 06 Delivery log shows the webhook messages |
| POST | /backend/organization/webhooks/deliveries/:id/resend | Delivery log > Send again | 06 Delivery log shows the webhook messages |
| GET | /backend/organization/usage | Advanced > Usage | 05 Usage: pick a month |
| GET | /backend/integrations/zoho | Settings nav, job page (Zoho status) | 09 Zoho Recruit: with no Zoho keys |
| POST | /backend/integrations/zoho/connect | - not covered: the connect screen exists only when Zoho keys are set on the server (none here); the test checks the "not available" state |
| GET | /backend/integrations/zoho/job-openings | - not covered: needs a connected Zoho account |
| PUT | /backend/integrations/zoho/links | - not covered: needs a connected Zoho account |
| POST | /backend/integrations/zoho/sync | - not covered: needs a connected Zoho account |
| POST | /backend/integrations/zoho/notes/retry | - not covered: needs a connected Zoho account |
| DELETE | /backend/integrations/zoho | - not covered: needs a connected Zoho account |
| GET | /backend/admin/costs/summary | Costs (platform admin) | 08 platform admin: Costs shows the cross-company dashboard |
| GET | /backend/admin/costs/services | Costs > services | 08 platform admin: Costs shows the cross-company dashboard |
| PATCH | /backend/admin/costs/services/:key | Costs > edit a rate or status | 08 platform admin: Costs shows the cross-company dashboard |
| GET | /backend/admin/costs/calls | Costs > calls | 08 platform admin: Costs shows the cross-company dashboard |
| POST | /backend/admin/costs/calls/:id/rating | Costs > Quality rating | 08 platform admin: Costs shows the cross-company dashboard |
| POST | /backend/admin/costs/jobs/:id/engine | Job Set up > Voice engine (platform admin) | 08 platform admin: inside a workspace, a job's Set up |

Not through `/backend` or `/api/auth`, so not in the table: the careers-page widget (`/embed.js`, which calls
the API's `/public/embed/:key` from a customer's own website; covered by `pnpm test:clients`) and the
server-side fetch of `/v1/openapi.json` by the Developers page (loaded in 09 "Public pages load").
