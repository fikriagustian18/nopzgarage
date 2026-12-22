"use server";

import { prisma } from "@/lib/prisma";

/**
 * Fetches recent system activity logs.
 * 
 * @param limit - Maximum number of logs to retrieve (default: 20).
 * @returns List of formatted logs.
 */
export async function getRecentLogs(limit = 20) {
  try {
    const logs = await prisma.systemConfig.findMany({
      where: { category: "LOG" },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    
    const serializedLogs = logs.map((log) => ({
      id: log.id,
      action: log.title ? log.title.split(":")[0] : "LOG",
      title: log.title || "",
      details: log.subtitle || "",
      metadata: log.content || {},
      userId: log.userId,
      userName: log.userName,
      createdAt: log.createdAt.toISOString(),
    }));
    
    return { success: true, logs: serializedLogs };
  } catch (error) {
    console.error("Get logs error:", error);
    return { success: false, error: "Failed to fetch logs" };
  }
}

