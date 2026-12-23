-- The live demo on the website: how many conversations each visitor address had, and what they cost us.
-- No names, no words said, no recording: those stay in the server's memory for a few minutes and are never written down.
CREATE TABLE "demo_calls" (
  "id" uuid PRIMARY KEY,
  -- A keyed hash of the visitor's address, never the address.
  "visitor" text NOT NULL,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  -- The browser really joined. One that never did costs nothing and is not counted against the visitor for long.
  "connected" boolean NOT NULL DEFAULT false,
  "seconds" integer,
  -- An estimate while the conversation runs, then the real cost.
  "cost_inr" numeric(10,4) NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX "demo_calls_started_idx" ON "demo_calls" ("started_at");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "demo_calls" TO platform_app;
