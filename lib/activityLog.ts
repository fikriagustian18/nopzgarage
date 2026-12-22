import "server-only";

import { prisma } from "@/lib/prisma";

export interface CreateLogInput {
  action: string;
  title: string;
  details: string;
  metadata?: Record<string, unknown>;
  userId?: string;
  userName?: string;
  role?: string;
}

/**
 * Creates a system activity log entry.
 * 
 * @param data - Log entry payload (action, title, details, user context).
 * @returns Status object indicating success or failure.
 */
export async function createLog(data: CreateLogInput) {
  try {
    await prisma.systemConfig.create({
      data: {
        category: "LOG",
        key: undefined,
        title: `${data.action}: ${data.title}`,
        subtitle: data.details,
        content: {
          ...(data.metadata || {}),
          ...(data.userName && { userName: data.userName }),
          ...(data.role && { userRole: data.role }),
        },
        userId: data.userId,
        userName: data.userName,
        platform: data.role,
      },
    });
    return { success: true };
  } catch (error) {
    console.error("Create log error:", error);
    return { success: false, error: "Failed to create log" };
  }
}
