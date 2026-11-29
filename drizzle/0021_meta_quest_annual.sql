CREATE TABLE "meta_memberships" (
	"owner_id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"tier" text DEFAULT 'free' NOT NULL,
	"status" text DEFAULT 'expired' NOT NULL,
	"current_period_end" timestamp with time zone DEFAULT to_timestamp(0) NOT NULL,
	CONSTRAINT "meta_memberships_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "meta_memberships" ADD CONSTRAINT "meta_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;