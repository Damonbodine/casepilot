import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { requireRole, getClientForUser, getCaseForUser, canSeeNote, resolveOrgId } from "./lib/auth";

// These run inside the AI actions with the caller's own auth, so every one
// re-checks that the caller is an active user allowed to see the record.

// Staff roles that may use AI drafting and client analysis.
const AI_ROLES = ["Admin", "CaseManager", "CaseWorker", "IntakeSpecialist"];

export const checkCaller = internalQuery({
  args: { roles: v.array(v.string()) },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, args.roles);
    return { userId: user._id, organizationId: user.organizationId, role: user.role };
  },
});

export const getClient = internalQuery({
  args: { id: v.id("clients") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, AI_ROLES);
    return await getClientForUser(ctx, user, args.id);
  },
});

export const listCaseNotes = internalQuery({
  args: { caseId: v.id("cases") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager", "CaseWorker"]);
    await getCaseForUser(ctx, user, args.caseId);
    const notes = await ctx.db
      .query("caseNotes")
      .withIndex("by_case", (q) => q.eq("caseId", args.caseId))
      .order("desc")
      .collect();
    return notes.filter((n) => canSeeNote(user, n));
  },
});

// Active services in the caller's own organization.
export const listActiveServices = internalQuery({
  args: {},
  handler: async (ctx) => {
    const user = await requireRole(ctx, AI_ROLES);
    return await ctx.db
      .query("services")
      .withIndex("by_organization_isActive", (q) =>
        q.eq("organizationId", user.organizationId).eq("isActive", true)
      )
      .collect();
  },
});

// Active case workers and managers in the caller's organization, with their
// current caseload, for the assignment suggestion.
export const listWorkerProfiles = internalQuery({
  args: { orgId: v.optional(v.id("organizations")) },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, AI_ROLES);
    const orgId = resolveOrgId(user, args.orgId);
    const users = await ctx.db
      .query("users")
      .withIndex("by_organization", (q) => q.eq("organizationId", orgId))
      .collect();
    const workers = users.filter(
      (u) => u.isActive && (u.role === "CaseWorker" || u.role === "CaseManager")
    );
    return await Promise.all(
      workers.map(async (w) => {
        const cases = await ctx.db
          .query("cases")
          .withIndex("by_assignedWorker", (q) => q.eq("assignedWorkerId", w._id))
          .collect();
        const activeCases = cases.filter((c) => c.status !== "Closed");
        return {
          id: w._id,
          name: w.name,
          role: w.role,
          title: w.title,
          activeCaseCount: activeCases.length,
          caseloadLimit: w.caseloadLimit,
          caseTypes: [...new Set(activeCases.map((c) => c.type))],
        };
      })
    );
  },
});
