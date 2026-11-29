import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { requireAuth, requireRole, resolveOrgId, visibleCaseIds, getCaseForUser, canSeeNote } from "./lib/auth";

export const list = query({
  args: { orgId: v.optional(v.id("organizations")) },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    resolveOrgId(user, args.orgId);
    const caseIds = await visibleCaseIds(ctx, user);
    const all = await ctx.db.query("caseNotes").order("desc").take(200);
    return all.filter((n) => caseIds.has(n.caseId) && canSeeNote(user, n));
  },
});

export const getById = query({
  args: { id: v.id("caseNotes") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    const note = await ctx.db.get(args.id);
    if (!note) throw new Error("The requested record was not found");
    await getCaseForUser(ctx, user, note.caseId);
    if (!canSeeNote(user, note)) {
      throw new Error("You do not have permission to view private notes");
    }
    return note;
  },
});

export const listByCase = query({
  args: {
    caseId: v.id("cases"),
    includePrivate: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    await getCaseForUser(ctx, user, args.caseId);
    let notes = await ctx.db
      .query("caseNotes")
      .withIndex("by_case", (q) => q.eq("caseId", args.caseId))
      .order("desc")
      .collect();
    if (!args.includePrivate || (user.role !== "Admin" && user.role !== "CaseManager")) {
      notes = notes.filter((n) => !n.isPrivate || n.authorId === user._id);
    }
    const enriched = await Promise.all(
      notes.map(async (n) => {
        const author = await ctx.db.get(n.authorId);
        return { ...n, authorName: author?.name ?? "Unknown" };
      })
    );
    return enriched;
  },
});

export const create = mutation({
  args: {
    caseId: v.id("cases"),
    content: v.string(),
    noteType: v.optional(v.string()),
    category: v.optional(v.string()),
    isPrivate: v.optional(v.boolean()),
    isPinned: v.optional(v.boolean()),
    contactMethod: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager", "CaseWorker"]);
    await getCaseForUser(ctx, user, args.caseId);
    const now = Date.now();
    const noteId = await ctx.db.insert("caseNotes", {
      caseId: args.caseId,
      authorId: user._id,
      content: args.content,
      category: (args.category ?? args.noteType ?? "General") as any,
      isPrivate: args.isPrivate ?? false,
      isPinned: args.isPinned ?? false,
      contactMethod: args.contactMethod && args.contactMethod !== "None" ? (args.contactMethod as any) : undefined,
      createdAt: now,
    });
    await ctx.db.insert("caseActivities", {
      caseId: args.caseId,
      userId: user._id,
      type: "NoteAdded",
      description: `Note added: ${args.content.substring(0, 100)}`,
      createdAt: now,
    });
    await ctx.db.insert("auditLogs", {
      userId: user._id,
      action: "Create",
      entityType: "caseNotes",
      entityId: noteId,
      organizationId: user.organizationId,
      createdAt: now,
    });
    return noteId;
  },
});

export const update = mutation({
  args: {
    id: v.id("caseNotes"),
    content: v.optional(v.string()),
    noteType: v.optional(v.string()),
    isPrivate: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager", "CaseWorker"]);
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("The requested record was not found");
    await getCaseForUser(ctx, user, existing.caseId);
    if (!canSeeNote(user, existing)) throw new Error("The requested record was not found");
    if (user.role === "CaseWorker" && existing.authorId !== user._id) {
      throw new Error("Your role does not have permission for this action");
    }
    const updates: Record<string, any> = {};
    if (args.content !== undefined) updates.content = args.content;
    if (args.noteType !== undefined) updates.category = args.noteType;
    if (args.isPrivate !== undefined) updates.isPrivate = args.isPrivate;
    await ctx.db.patch(args.id, updates);
    return args.id;
  },
});

export const remove = mutation({
  args: { id: v.id("caseNotes") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager"]);
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("The requested record was not found");
    await getCaseForUser(ctx, user, existing.caseId);
    await ctx.db.delete(args.id);
    await ctx.db.insert("auditLogs", {
      userId: user._id,
      action: "Delete",
      entityType: "caseNotes",
      entityId: args.id,
      organizationId: user.organizationId,
      createdAt: Date.now(),
    });
    return args.id;
  },
});
