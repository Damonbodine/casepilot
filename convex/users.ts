import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import {
  requireAuth,
  requireRole,
  resolveOrgId,
  getOrgUser,
  getCurrentUser as getCurrentUserHelper,
} from "./lib/auth";

const roleValidator = v.union(
  v.literal("Admin"),
  v.literal("CaseManager"),
  v.literal("CaseWorker"),
  v.literal("IntakeSpecialist"),
  v.literal("ReadOnlyViewer")
);

// The signed-in person's own record, active or not, so the app can show a
// "Waiting for access" screen. Returns null before their first sign-in sync.
export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => {
    return await getCurrentUserHelper(ctx);
  },
});

export const list = query({
  args: {
    orgId: v.optional(v.id("organizations")),
    role: v.optional(v.string()),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    const effectiveOrgId = resolveOrgId(user, args.orgId);
    let results = await ctx.db
      .query("users")
      .withIndex("by_organization", (q) => q.eq("organizationId", effectiveOrgId))
      .collect();
    if (args.role) {
      results = results.filter((u) => u.role === args.role);
    }
    if (args.search) {
      const q = args.search.toLowerCase();
      results = results.filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q)
      );
    }
    return results;
  },
});

export const getById = query({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    return await getOrgUser(ctx, user, args.id);
  },
});

// Creates or refreshes the signed-in user's own record. Identity comes from the
// verified Clerk session, never from the browser. New accounts get the lowest
// role, no organization and are inactive until an Admin adds them.
export const upsertCurrentUser = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");
    const name =
      identity.name ?? [identity.givenName, identity.familyName].filter(Boolean).join(" ");
    const email = (identity.email ?? "").toLowerCase();
    const now = Date.now();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        name: name || existing.name,
        email: email || existing.email,
        avatarUrl: identity.pictureUrl ?? existing.avatarUrl,
        lastLoginAt: now,
        updatedAt: now,
      });
      return existing._id;
    }
    return await ctx.db.insert("users", {
      clerkId: identity.subject,
      name: name || email || "New user",
      email,
      role: "ReadOnlyViewer",
      isActive: false,
      avatarUrl: identity.pictureUrl,
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    });
  },
});

// Admin only: bring someone who has signed up (and so has no organization yet)
// into the Admin's own organization, by the email they signed up with.
export const addToMyOrganization = mutation({
  args: {
    email: v.string(),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    const admin = await requireRole(ctx, ["Admin"]);
    const email = args.email.trim().toLowerCase();
    const matches = (
      await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).collect()
    ).filter((u) => u.organizationId === undefined);
    if (matches.length !== 1) {
      throw new Error(
        "No pending sign-up with that email. Ask them to sign in once, then try again."
      );
    }
    await ctx.db.patch(matches[0]._id, {
      organizationId: admin.organizationId,
      role: args.role,
      isActive: true,
      updatedAt: Date.now(),
    });
    return matches[0]._id;
  },
});

// Profile edits: you can edit your own profile; an Admin can edit anyone in
// their organization. Only an Admin can change role, activation or caseload,
// and an Admin can't remove their own admin access. Email always comes from
// the sign-in provider and can't be edited here.
export const update = mutation({
  args: {
    id: v.id("users"),
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    phone: v.optional(v.string()),
    title: v.optional(v.string()),
    role: v.optional(roleValidator),
    isActive: v.optional(v.boolean()),
    caseloadLimit: v.optional(v.number()),
    imageUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireAuth(ctx);
    const isAdmin = currentUser.role === "Admin";
    const isSelf = currentUser._id === args.id;
    if (!isAdmin && !isSelf) {
      throw new Error("Your role does not have permission for this action");
    }
    const existing = await getOrgUser(ctx, currentUser, args.id);
    const adminFieldsChanged =
      args.role !== undefined || args.isActive !== undefined || args.caseloadLimit !== undefined;
    if (adminFieldsChanged && !isAdmin) {
      throw new Error("Your role does not have permission for this action");
    }
    if (isSelf && (args.isActive === false || (args.role !== undefined && args.role !== "Admin"))) {
      throw new Error("You can't remove your own admin access");
    }
    const updates: Record<string, any> = { updatedAt: Date.now() };
    if (args.firstName !== undefined || args.lastName !== undefined) {
      const fn = args.firstName ?? existing.name.split(" ")[0];
      const ln = args.lastName ?? existing.name.split(" ").slice(1).join(" ");
      updates.name = `${fn} ${ln}`.trim();
    }
    if (args.phone !== undefined) updates.phone = args.phone;
    if (args.title !== undefined) updates.title = args.title;
    if (args.role !== undefined) updates.role = args.role;
    if (args.isActive !== undefined) updates.isActive = args.isActive;
    if (args.caseloadLimit !== undefined) updates.caseloadLimit = args.caseloadLimit;
    if (args.imageUrl !== undefined) updates.avatarUrl = args.imageUrl;
    await ctx.db.patch(args.id, updates);
    return args.id;
  },
});

export const remove = mutation({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    const admin = await requireRole(ctx, ["Admin"]);
    if (admin._id === args.id) throw new Error("You can't deactivate yourself");
    await getOrgUser(ctx, admin, args.id);
    await ctx.db.patch(args.id, { isActive: false, updatedAt: Date.now() });
    return args.id;
  },
});

// Bootstrap the first Admin in a fresh deployment. Not callable from the
// browser; run it from the Convex CLI after that person has signed in once:
//   npx convex run users:activateAdmin '{"email":"admin@example.org"}' --prod
// If the person has no organization yet, pass organizationId too (or leave it
// out when the deployment has exactly one organization).
export const activateAdmin = internalMutation({
  args: {
    email: v.string(),
    organizationId: v.optional(v.id("organizations")),
  },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const matches = (await ctx.db.query("users").collect()).filter(
      (u) => u.email.toLowerCase() === email
    );
    if (matches.length !== 1) {
      throw new Error(`Expected one user with that email, found ${matches.length}`);
    }
    const user = matches[0];
    let organizationId: Id<"organizations"> | undefined =
      args.organizationId ?? user.organizationId;
    if (!organizationId) {
      const orgs = await ctx.db.query("organizations").take(2);
      if (orgs.length !== 1) {
        throw new Error("Pass organizationId: this deployment has zero or several organizations");
      }
      organizationId = orgs[0]._id;
    }
    if (!(await ctx.db.get(organizationId))) throw new Error("Organization not found");
    await ctx.db.patch(user._id, {
      role: "Admin",
      isActive: true,
      organizationId,
      updatedAt: Date.now(),
    });
    return user._id;
  },
});
