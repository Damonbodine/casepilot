import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireAuth, requireRole, resolveOrgId, assertSameOrg } from "./lib/auth";

// Audit logs are for Admins, and only for their own organization.
export const list = query({
  args: {
    orgId: v.optional(v.id("organizations")),
    entityType: v.optional(v.string()),
    action: v.optional(v.string()),
    userId: v.optional(v.id("users")),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin"]);
    const orgId = resolveOrgId(user, args.orgId);
    const lim = Math.min(args.limit ?? 50, 200);
    let results;
    if (args.entityType) {
      results = await ctx.db
        .query("auditLogs")
        .withIndex("by_organization_entityType", (q) =>
          q.eq("organizationId", orgId).eq("entityType", args.entityType!)
        )
        .order("desc")
        .take(lim);
    } else if (args.action) {
      results = await ctx.db
        .query("auditLogs")
        .withIndex("by_organization_action", (q) =>
          q.eq("organizationId", orgId).eq("action", args.action as any)
        )
        .order("desc")
        .take(lim);
    } else {
      results = await ctx.db
        .query("auditLogs")
        .withIndex("by_organization", (q) => q.eq("organizationId", orgId))
        .order("desc")
        .take(lim);
    }
    if (args.userId) {
      results = results.filter((l) => l.userId === args.userId);
    }
    return results;
  },
});

export const getById = query({
  args: { id: v.id("auditLogs") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin"]);
    const log = await ctx.db.get(args.id);
    if (!log) throw new Error("The requested record was not found");
    assertSameOrg(user, log.organizationId);
    return log;
  },
});

// Records an entry as the signed-in user in their own organization. The
// browser can't choose whose name or which organization the entry is under.
export const create = mutation({
  args: {
    orgId: v.optional(v.id("organizations")),
    userId: v.optional(v.id("users")),
    entityType: v.string(),
    entityId: v.string(),
    action: v.string(),
    changes: v.optional(v.string()),
    ipAddress: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    const orgId = resolveOrgId(user, args.orgId);
    if (args.userId !== undefined && args.userId !== user._id) {
      throw new Error("Audit entries are always recorded as yourself");
    }
    return await ctx.db.insert("auditLogs", {
      userId: user._id,
      action: args.action as any,
      entityType: args.entityType,
      entityId: args.entityId,
      details: args.changes,
      ipAddress: args.ipAddress,
      organizationId: orgId,
      createdAt: Date.now(),
    });
  },
});
