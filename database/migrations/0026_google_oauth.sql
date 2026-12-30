-- Strictly additive migration for Google OAuth 2.0 + PKCE S256 on auth_users
-- Note: auth_users already has google_sub TEXT + auth_users_google_sub_unique from 0007_standalone_auth.sql.
ALTER TABLE `auth_users` ADD COLUMN `avatar_url` text;
--> statement-breakpoint
ALTER TABLE `auth_users` ADD COLUMN `email_verified` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_users_google_sub` ON `auth_users` (`google_sub`);
