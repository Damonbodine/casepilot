import { QueryCtx, MutationCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";

/** A user an Admin has activated and placed in an organization. */
export type ActiveUser = Doc<"users"> & { organizationId: Id<"organizations"> };

/**
 * The signed-in person's own user record, whatever its status. Only use this
 * to show someone their own account state; use requireAuth/getActiveUser for
 * anything that reads organization data.
 */
export async function getCurrentUser(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  const user = await ctx.db
    .query("users")
    .withIndex("by_clerkId", (q) => q.eq("clerkId", identity.subject))
    .first();
  return user;
}

/**
 * The signed-in user, only if an Admin has activated them and they belong to
 * an organization. Returns null otherwise.
 */
export async function getActiveUser(ctx: QueryCtx | MutationCtx): Promise<ActiveUser | null> {
  const user = await getCurrentUser(ctx);
  if (!user || !user.isActive || !user.organizationId) return null;
  return user as ActiveUser;
}

export async function requireAuth(ctx: QueryCtx | MutationCtx): Promise<ActiveUser> {
  const user = await getActiveUser(ctx);
  if (!user) throw new Error("Authentication required");
  return user;
}

export async function requireRole(
  ctx: QueryCtx | MutationCtx,
  allowedRoles: string[]
): Promise<ActiveUser> {
  const user = await requireAuth(ctx);
  if (!allowedRoles.includes(user.role)) {
    throw new Error("Your role does not have permission for this action");
  }
  return user;
}

/**
 * The organization a request may touch: always the caller's own. An orgId
 * passed from the browser is only accepted if it matches.
 */
export function resolveOrgId(user: ActiveUser, orgId?: Id<"organizations">) {
  if (orgId !== undefined && orgId !== user.organizationId) {
    throw new Error("You can only access your own organization");
  }
  return user.organizationId;
}

/** Throws "not found" unless the record belongs to the caller's organization. */
export function assertSameOrg(user: ActiveUser, orgId: Id<"organizations"> | undefined) {
  if (orgId !== user.organizationId) {
    throw new Error("The requested record was not found");
  }
}

/** True if this user may see this case: same org, and a CaseWorker only their own. */
export function canSeeCase(user: ActiveUser, caseDoc: Doc<"cases">) {
  if (caseDoc.organizationId !== user.organizationId) return false;
  if (user.role === "CaseWorker" && caseDoc.assignedWorkerId !== user._id) return false;
  return true;
}

/** Loads a case the user may see, or throws. */
export async function getCaseForUser(
  ctx: QueryCtx | MutationCtx,
  user: ActiveUser,
  caseId: Id<"cases">
) {
  const caseDoc = await ctx.db.get(caseId);
  if (!caseDoc || caseDoc.organizationId !== user.organizationId) {
    throw new Error("The requested record was not found");
  }
  if (user.role === "CaseWorker" && caseDoc.assignedWorkerId !== user._id) {
    throw new Error("You can only access your assigned cases");
  }
  return caseDoc;
}

export async function checkCaseAccess(
  ctx: QueryCtx | MutationCtx,
  caseId: Id<"cases">
) {
  const user = await requireAuth(ctx);
  const caseDoc = await getCaseForUser(ctx, user, caseId);
  return { user, caseDoc };
}

/** Loads a client in the user's organization, or throws. */
export async function getClientForUser(
  ctx: QueryCtx | MutationCtx,
  user: ActiveUser,
  clientId: Id<"clients">
) {
  const client = await ctx.db.get(clientId);
  if (!client || client.organizationId !== user.organizationId) {
    throw new Error("The requested record was not found");
  }
  return client;
}

/** Loads a user record in the caller's organization, or throws. */
export async function getOrgUser(
  ctx: QueryCtx | MutationCtx,
  user: ActiveUser,
  userId: Id<"users">
) {
  const other = await ctx.db.get(userId);
  if (!other || other.organizationId !== user.organizationId) {
    throw new Error("The requested record was not found");
  }
  return other;
}

/** IDs of every case in the user's org that they may see. */
export async function visibleCaseIds(ctx: QueryCtx | MutationCtx, user: ActiveUser) {
  const orgCases = await ctx.db
    .query("cases")
    .withIndex("by_organization", (q) => q.eq("organizationId", user.organizationId))
    .collect();
  return new Set(orgCases.filter((c) => canSeeCase(user, c)).map((c) => c._id));
}

/** Private notes are visible only to their author, Admins and Case Managers. */
export function canSeeNote(user: ActiveUser, note: Doc<"caseNotes">) {
  return !note.isPrivate || note.authorId === user._id || user.role === "Admin" || user.role === "CaseManager";
}
