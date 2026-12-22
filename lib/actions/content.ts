"use server";

import { canWrite } from "@/lib/roles";

import { revalidatePath } from "next/cache";
import { readServices } from '@/lib/catalog';
import { createLog } from '@/lib/activityLog';
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/*
  Content Structure Example:
  sectionKey: "hero"
  content: {
    title: "Reliable Motorcycle Service",
    subtitle: "Easy and fast service booking",
    ctaText: "Book Now",
    ctaLink: "/login"
  }
*/

export interface ContentSectionData {
  id: string;
  sectionKey: string | null;
  title: string | null;
  subtitle: string | null;
  content: unknown;
  isVisible: boolean;
  updatedAt: string;
}

/**
 * Fetches website content by 'sectionKey'.
 * Example keys: 'hero', 'about', 'services'.
 * 
 * @param sectionKey - Unique section key.
 * @returns Content section data if found.
 */
export async function getContent(sectionKey: string) {
  try {
    const config = await prisma.systemConfig.findUnique({
      where: { key: sectionKey },
    });
    if (!config) {
      return { success: true, data: null };
    }

    const serialized: ContentSectionData = {
      id: config.id,
      sectionKey: config.key,
      title: config.title,
      subtitle: config.subtitle,
      content: config.content,
      isVisible: config.isVisible,
      updatedAt: config.updatedAt.toISOString(),
    };
    return { success: true, data: serialized };
  } catch (error) {
    console.error("Error getting content:", error);
    return { success: false, error: "Failed to get content" };
  }
}

/**
 * Updates or creates new content (Upsert).
 * 
 * @param sectionKey - Unique section key.
 * @param data - New content payload (title, subtitle, content object).
 * @returns Success message or error.
 */
export async function updateContent(sectionKey: string, data: any) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ["OWNER"])) {
      return {
        success: false,
        error: "Access denied: Only Owner can update website content.",
      };
    }
    if (sectionKey === 'services') {
      const items: unknown = data.content?.items;
      if (!Array.isArray(items) || readServices(data.content).length !== items.length) {
        return { success: false, error: 'Isi nama dan tarif positif untuk setiap jasa.' };
      }
    }
    await prisma.systemConfig.upsert({
      where: { key: sectionKey },
      update: {
        content: data.content,
        title: data.title,
        subtitle: data.subtitle,
        isVisible: data.isVisible ?? true,
      },
      create: {
        category: "CONTENT",
        key: sectionKey,
        content: data.content,
        title: data.title,
        subtitle: data.subtitle,
        isVisible: data.isVisible ?? true,
      },
    });

    if (sectionKey === 'services') {
      await createLog({
        action: 'UPDATE_SERVICES',
        title: 'Tarif jasa diperbarui',
        details: 'Katalog jasa disimpan oleh Owner',
        metadata: { services: readServices(data.content) },
        userId: session.user.id,
        role: session.user.role,
      });
    }
    revalidatePath("/"); // Revalidate landing page
    revalidatePath("/admin/settings");

    return { success: true, message: "Content updated successfully" };
  } catch (error) {
    console.error("Content update error:", error);
    return { success: false, error: "Failed to update content" };
  }
}

/**
 * Fetches ALL content sections from database.
 * 
 * @returns List of all content items.
 */
export async function getAllContent() {
  try {
    const contents = await prisma.systemConfig.findMany({
      where: { category: "CONTENT" },
    });
    const serialized = contents.map((c) => ({
      id: c.id,
      sectionKey: c.key,
      title: c.title,
      subtitle: c.subtitle,
      content: c.content,
      isVisible: c.isVisible,
      updatedAt: c.updatedAt.toISOString(),
    }));
    return { success: true, data: serialized };
  } catch (err) {
    console.error("Failed to load content:", err);
    return { success: false, error: "Failed to load content" };
  }
}

