// lib/authCheck.ts - Lightweight auth helpers for route protection
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

import { isRoleAllowed, normalizeRole } from "@/lib/roles";

export { isRoleAllowed, normalizeRole } from "@/lib/roles";
export type { AppRole } from "@/lib/roles";

export async function requireAuth() {
  const session = await auth();
  if (!session) {
    redirect("/login");
  }
  return session;
}

export async function requireRole(allowedRoles: string[]) {
  const session = await requireAuth();
  const rawRole = session.user?.role as string;
  
  if (!isRoleAllowed(rawRole, allowedRoles)) {
    const normalized = normalizeRole(rawRole);
    if (normalized === "EMPLOYEE") {
      redirect("/employee");
    }
    if (normalized === "OWNER" || normalized === "ADMIN") {
      redirect("/admin");
    }
    redirect("/login");
  }
  
  return session;
}

export async function getAuthSession() {
  return await auth();
}


