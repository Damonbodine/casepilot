import { v } from "convex/values";
import { query, mutation, QueryCtx, MutationCtx } from "./_generated/server";
import { Doc } from "./_generated/dataModel";
import {
  requireAuth,
  requireRole,
  resolveOrgId,
  visibleCaseIds,
  getCaseForUser,
  getClientForUser,
  ActiveUser,
} from "./lib/auth";

// A document is visible if its client is in the caller's organization and,
// when it belongs to a case, the caller may see that case.
async function assertCanSeeDocument(
  ctx: QueryCtx | MutationCtx,
  user: ActiveUser,
  doc: Doc<"documents">
) {
  await getClientForUser(ctx, user, doc.clientId);
  if (doc.caseId) await getCaseForUser(ctx, user, doc.caseId);
}

export const list = query({
  args: {
    orgId: v.optional(v.id("organizations")),
    documentType: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    const effectiveOrgId = resolveOrgId(user, args.orgId);
    const orgClients = await ctx.db
      .query("clients")
      .withIndex("by_organization", (q) => q.eq("organizationId", effectiveOrgId))
      .collect();
    const clientIds = new Set(orgClients.map((c) => c._id));
    const caseIds = await visibleCaseIds(ctx, user);
    const all = await ctx.db.query("documents").order("desc").take(200);
    const scoped = all.filter(
      (d) => clientIds.has(d.clientId) && (d.caseId ? caseIds.has(d.caseId) : user.role !== "CaseWorker")
    );
    if (args.documentType) {
      return scoped.filter((d) => d.type === args.documentType);
    }
    return scoped;
  },
});

export const getById = query({
  args: { id: v.id("documents") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    const doc = await ctx.db.get(args.id);
    if (!doc) throw new Error("The requested record was not found");
    await assertCanSeeDocument(ctx, user, doc);
    return doc;
  },
});

export const listByCase = query({
  args: { caseId: v.id("cases") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    await getCaseForUser(ctx, user, args.caseId);
    return await ctx.db
      .query("documents")
      .withIndex("by_case", (q) => q.eq("caseId", args.caseId))
      .order("desc")
      .collect();
  },
});

export const listByClient = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    await getClientForUser(ctx, user, args.clientId);
    const caseIds = await visibleCaseIds(ctx, user);
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_client", (q) => q.eq("clientId", args.clientId))
      .order("desc")
      .collect();
    return docs.filter((d) => (d.caseId ? caseIds.has(d.caseId) : user.role !== "CaseWorker"));
  },
});

export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireRole(ctx, ["Admin", "CaseManager", "CaseWorker"]);
    return await ctx.storage.generateUploadUrl();
  },
});

export const create = mutation({
  args: {
    caseId: v.id("cases"),
    clientId: v.id("clients"),
    name: v.string(),
    storageId: v.string(),
    fileType: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    fileSize: v.optional(v.number()),
    documentType: v.optional(v.string()),
    type: v.optional(v.string()),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager", "CaseWorker"]);
    const caseDoc = await getCaseForUser(ctx, user, args.caseId);
    if (caseDoc.clientId !== args.clientId) throw new Error("Client does not match this case");
    const now = Date.now();
    const docId = await ctx.db.insert("documents", {
      caseId: args.caseId,
      clientId: args.clientId,
      name: args.name,
      type: (args.type ?? args.documentType ?? "Other") as any,
      description: args.description,
      storageId: args.storageId,
      fileUrl: args.storageId,
      fileSize: args.fileSize,
      mimeType: args.mimeType ?? args.fileType,
      uploadedById: user._id,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("caseActivities", {
      caseId: args.caseId,
      userId: user._id,
      type: "DocumentUploaded",
      description: `Document uploaded: ${args.name}`,
      createdAt: now,
    });
    await ctx.db.insert("auditLogs", {
      userId: user._id,
      action: "Create",
      entityType: "documents",
      entityId: docId,
      organizationId: user.organizationId,
      createdAt: now,
    });
    return docId;
  },
});

export const update = mutation({
  args: {
    id: v.id("documents"),
    name: v.optional(v.string()),
    documentType: v.optional(v.string()),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager", "CaseWorker"]);
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("The requested record was not found");
    await assertCanSeeDocument(ctx, user, existing);
    const updates: Record<string, any> = { updatedAt: Date.now() };
    if (args.name !== undefined) updates.name = args.name;
    if (args.documentType !== undefined) updates.type = args.documentType;
    if (args.description !== undefined) updates.description = args.description;
    await ctx.db.patch(args.id, updates);
    return args.id;
  },
});

export const remove = mutation({
  args: { id: v.id("documents") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin", "CaseManager"]);
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("The requested record was not found");
    await assertCanSeeDocument(ctx, user, existing);
    await ctx.db.delete(args.id);
    await ctx.db.insert("auditLogs", {
      userId: user._id,
      action: "Delete",
      entityType: "documents",
      entityId: args.id,
      organizationId: user.organizationId,
      createdAt: Date.now(),
    });
    return args.id;
  },
});
