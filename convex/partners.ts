import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { Doc } from "./_generated/dataModel";
import { requireAuth, requireRole, resolveOrgId, ActiveUser } from "./lib/auth";

// Partners belong to an organization. Legacy rows with no organization are a
// shared directory: readable by everyone, editable by no one in the app.
function canSeePartner(user: ActiveUser, partner: Doc<"partners">) {
  return partner.organizationId === undefined || partner.organizationId === user.organizationId;
}

function assertCanEditPartner(user: ActiveUser, partner: Doc<"partners"> | null): asserts partner is Doc<"partners"> {
  if (!partner || !canSeePartner(user, partner)) {
    throw new Error("The requested record was not found");
  }
  if (partner.organizationId !== user.organizationId) {
    throw new Error("Shared partner records can't be edited from here");
  }
}

export const list = query({
  args: {
    orgId: v.optional(v.id("organizations")),
    isActive: v.optional(v.boolean()),
    serviceType: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    resolveOrgId(user, args.orgId);
    let results;
    if (args.isActive !== undefined) {
      results = await ctx.db
        .query("partners")
        .withIndex("by_isActive", (q) => q.eq("isActive", args.isActive!))
        .collect();
    } else {
      results = await ctx.db.query("partners").collect();
    }
    results = results.filter((p) => canSeePartner(user, p));
    if (args.serviceType) {
      results = results.filter((p) => p.category === args.serviceType);
    }
    return results;
  },
});

export const getById = query({
  args: { id: v.id("partners") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    const partner = await ctx.db.get(args.id);
    if (!partner || !canSeePartner(user, partner)) {
      throw new Error("The requested record was not found");
    }
    return partner;
  },
});

export const create = mutation({
  args: {
    orgId: v.optional(v.id("organizations")),
    name: v.string(),
    contactName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    address: v.optional(v.string()),
    serviceTypes: v.optional(v.string()),
    website: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager"]);
    const orgId = resolveOrgId(user, args.orgId);
    const now = Date.now();
    return await ctx.db.insert("partners", {
      name: args.name,
      description: args.notes,
      category: (args.serviceTypes as any) || "Other",
      address: args.address,
      phone: args.contactPhone ?? "",
      email: args.contactEmail ?? "",
      website: args.website,
      primaryContactName: args.contactName ?? "",
      isActive: true,
      organizationId: orgId,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("partners"),
    name: v.optional(v.string()),
    contactName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    address: v.optional(v.string()),
    serviceTypes: v.optional(v.string()),
    website: v.optional(v.string()),
    notes: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager"]);
    const existing = await ctx.db.get(args.id);
    assertCanEditPartner(user, existing);
    const updates: Record<string, any> = { updatedAt: Date.now() };
    if (args.name !== undefined) updates.name = args.name;
    if (args.contactName !== undefined) updates.primaryContactName = args.contactName;
    if (args.contactEmail !== undefined) updates.email = args.contactEmail;
    if (args.contactPhone !== undefined) updates.phone = args.contactPhone;
    if (args.address !== undefined) updates.address = args.address;
    if (args.serviceTypes !== undefined) updates.category = args.serviceTypes;
    if (args.website !== undefined) updates.website = args.website;
    if (args.notes !== undefined) updates.description = args.notes;
    if (args.isActive !== undefined) updates.isActive = args.isActive;
    await ctx.db.patch(args.id, updates);
    return args.id;
  },
});

export const remove = mutation({
  args: { id: v.id("partners") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin"]);
    const existing = await ctx.db.get(args.id);
    assertCanEditPartner(user, existing);
    await ctx.db.patch(args.id, { isActive: false, updatedAt: Date.now() });
    return args.id;
  },
});

// One-off backfill from the Convex CLI: give every partner that has no
// organization to the given organization.
//   npx convex run partners:assignUnscopedToOrganization '{"organizationId":"..."}' --prod
export const assignUnscopedToOrganization = internalMutation({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const unscoped = await ctx.db
      .query("partners")
      .withIndex("by_organization", (q) => q.eq("organizationId", undefined))
      .collect();
    for (const p of unscoped) {
      await ctx.db.patch(p._id, { organizationId: args.organizationId, updatedAt: Date.now() });
    }
    return { updated: unscoped.length };
  },
});
