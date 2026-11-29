import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireAuth, requireRole, resolveOrgId, visibleCaseIds, getCaseForUser } from "./lib/auth";

export const list = query({
  args: {
    orgId: v.optional(v.id("organizations")),
    activityType: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    resolveOrgId(user, args.orgId);
    const caseIds = await visibleCaseIds(ctx, user);
    const all = await ctx.db.query("caseActivities").order("desc").take(200);
    const filtered = all.filter((a) => caseIds.has(a.caseId));
    if (args.activityType) {
      return filtered.filter((a) => a.type === args.activityType);
    }
    return filtered;
  },
});

export const getById = query({
  args: { id: v.id("caseActivities") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    const activity = await ctx.db.get(args.id);
    if (!activity) throw new Error("The requested record was not found");
    await getCaseForUser(ctx, user, activity.caseId);
    return activity;
  },
});

export const listByCase = query({
  args: {
    caseId: v.id("cases"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    await getCaseForUser(ctx, user, args.caseId);
    const lim = Math.min(args.limit ?? 50, 200);
    const activities = await ctx.db
      .query("caseActivities")
      .withIndex("by_case", (q) => q.eq("caseId", args.caseId))
      .order("desc")
      .take(lim);
    const enriched = await Promise.all(
      activities.map(async (a) => {
        const activityUser = await ctx.db.get(a.userId);
        return { ...a, userName: activityUser?.name ?? "System" };
      })
    );
    return enriched;
  },
});

export const create = mutation({
  args: {
    caseId: v.id("cases"),
    activityType: v.string(),
    description: v.string(),
    metadata: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager", "CaseWorker"]);
    await getCaseForUser(ctx, user, args.caseId);
    return await ctx.db.insert("caseActivities", {
      caseId: args.caseId,
      userId: user._id,
      type: args.activityType as any,
      description: args.description,
      createdAt: Date.now(),
    });
  },
});

export const remove = mutation({
  args: { id: v.id("caseActivities") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin"]);
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("The requested record was not found");
    await getCaseForUser(ctx, user, existing.caseId);
    await ctx.db.delete(args.id);
    return args.id;
  },
});
