import type { Metadata } from "next";
import { BotsView } from "@/components/bots/bots-view";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT("layout");
  return { title: t("navBots") };
}

export default function BotsPage() {
  return <BotsView />;
}
