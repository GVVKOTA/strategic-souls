import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

export const phase3ProfileIdentity = sqliteTable(
  "phase3_profile_identity",
  {
    subject: text("subject").primaryKey(),
    avatarMode: text("avatar_mode").notNull().default("PRESET"),
    avatarMonogram: text("avatar_monogram").notNull().default(""),
    accentTint: text("accent_tint").notNull().default("EMERALD"),
    deskStatusText: text("desk_status_text").notNull().default(""),
    deskStatusUpdatedAt: text("desk_status_updated_at"),
    onMyDeskJson: text("on_my_desk_json").notNull().default("[]"),
    onMyDeskUpdatedAt: text("on_my_desk_updated_at"),
    portfolioShowcaseMode: text("portfolio_showcase_mode")
      .notNull()
      .default("PRIVATE"),
    showSoulPrintDna: integer("show_soul_print_dna").notNull().default(1),
    pinnedSoulId: text("pinned_soul_id"),
    handleChangedAt: text("handle_changed_at"),
    foundingSoulNumber: integer("founding_soul_number").unique(),
    holdingNotesJson: text("holding_notes_json").notNull().default("{}"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("idx_phase3_profile_founding").on(t.foundingSoulNumber),
    index("idx_phase3_profile_showcase_mode").on(t.portfolioShowcaseMode),
  ],
);

export const phase3FoundingSouls = sqliteTable("phase3_founding_souls", {
  seq: integer("seq").primaryKey({ autoIncrement: true }),
  subject: text("subject").notNull().unique(),
  assignedAt: text("assigned_at").notNull(),
});
