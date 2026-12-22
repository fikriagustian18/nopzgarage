"use server";

const CONSOLE_DISABLED = "Unauthorized: Akses ditolak. Konsol database tidak tersedia.";

/** Legacy query actions always deny access; no database console operator is authorized. */
export async function executePrismaQuery(_modelName: string, _operation: string, _argsString: string) {
  return { success: false, error: CONSOLE_DISABLED };
}

export async function executeRawSql(_sql: string) {
  return { success: false, error: CONSOLE_DISABLED };
}

export async function executePrismaCode(_code: string) {
  return { success: false, error: CONSOLE_DISABLED };
}
