import { prisma } from "@nexux/db";

import { parseTrayPrefs, TRAY_PREFS_KEY, type TrayPrefs } from "@/lib/tray-prefs";

export async function loadTrayPrefs(): Promise<TrayPrefs> {
  const row = await prisma.settings.findFirst({ where: { key: TRAY_PREFS_KEY, isActive: true } });
  return parseTrayPrefs(row?.value);
}

export async function saveTrayPrefs(patch: Partial<TrayPrefs>): Promise<TrayPrefs> {
  const next = parseTrayPrefs(JSON.stringify({ ...(await loadTrayPrefs()), ...patch }));
  const value = JSON.stringify(next);
  await prisma.settings.upsert({
    where: { key: TRAY_PREFS_KEY },
    update: { value, isActive: true },
    create: { key: TRAY_PREFS_KEY, value },
  });
  return next;
}
