-- ---------------------------------------------------------------------------
-- Products per member (15 Dec 2026). Owners and admins see every product. Anyone else sees only the
-- products the admin picked when inviting them (or later on Members). Values are product ids:
-- hrvoice, customervoice, salesvoice, receptionvoice.
-- ---------------------------------------------------------------------------

ALTER TABLE "organization_memberships" ADD COLUMN "products" text[] DEFAULT ARRAY['hrvoice'] NOT NULL;
--> statement-breakpoint
ALTER TABLE "organization_invitations" ADD COLUMN "products" text[] DEFAULT ARRAY['hrvoice'] NOT NULL;
