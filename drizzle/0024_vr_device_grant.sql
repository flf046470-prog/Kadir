CREATE TABLE "vr_device_grants" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "vr_device_grants_owner_id_unique" UNIQUE("owner_id")
);
--> statement-breakpoint
ALTER TABLE "vr_device_grants" ADD CONSTRAINT "vr_device_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;