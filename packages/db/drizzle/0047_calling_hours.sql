-- Calling hours per company (14 Dec 2026): the hours of the day, India time, in which HRVoice may
-- phone the company's candidates. 9 to 20 as before unless the company changes it; 0 to 24 is any hour.
ALTER TABLE "organizations" ADD COLUMN "calling_start_hour" smallint DEFAULT 9 NOT NULL;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "calling_end_hour" smallint DEFAULT 20 NOT NULL;
--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_calling_hours_check"
  CHECK ("calling_start_hour" >= 0 AND "calling_start_hour" < "calling_end_hour" AND "calling_end_hour" <= 24);
