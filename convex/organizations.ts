import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { requireAuth, requireRole, assertSameOrg } from "./lib/auth";

// Each user only ever sees their own organization.
export const list = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuth(ctx);
    const org = await ctx.db.get(user.organizationId);
    return org && org.isActive ? [org] : [];
  },
});

export const getById = query({
  args: { id: v.id("organizations") },
  handler: async (ctx, args) => {
    const user = await requireAuth(ctx);
    assertSameOrg(user, args.id);
    const org = await ctx.db.get(args.id);
    if (!org) throw new Error("The requested record was not found");
    return org;
  },
});

// New organizations are created by the operator from the Convex CLI, not from
// the browser, so an Admin of one organization can't spin up others:
//   npx convex run organizations:create '{"name":"...","slug":"..."}' --prod
export const create = internalMutation({
  args: {
    name: v.string(),
    slug: v.string(),
    address: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    website: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("organizations", {
      name: args.name,
      address: args.address ?? "",
      city: "",
      state: "",
      zipCode: "",
      phone: args.phone ?? "",
      email: args.email ?? "",
      website: args.website,
      logoUrl: args.logoUrl,
      timezone: "America/Chicago",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("organizations"),
    name: v.optional(v.string()),
    address: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    website: v.optional(v.string()),
    logoUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin"]);
    assertSameOrg(user, args.id);
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("The requested record was not found");
    const { id, ...fields } = args;
    const updates: Record<string, any> = { updatedAt: Date.now() };
    for (const [key, val] of Object.entries(fields)) {
      if (val !== undefined) updates[key] = val;
    }
    await ctx.db.patch(args.id, updates);
    return args.id;
  },
});

export const remove = mutation({
  args: { id: v.id("organizations") },
  handler: async (ctx, args) => {
    const user = await requireRole(ctx, ["Admin"]);
    assertSameOrg(user, args.id);
    const existing = await ctx.db.get(args.id);
    if (!existing) throw new Error("The requested record was not found");
    await ctx.db.patch(args.id, { isActive: false, updatedAt: Date.now() });
    return args.id;
  },
});
