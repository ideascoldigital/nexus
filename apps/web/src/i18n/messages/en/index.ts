import { common } from "./common";
import { layout } from "./layout";
import { bots } from "./bots";
import { teams } from "./teams";
import { botPanel } from "./botPanel";
import { browser } from "./browser";
import { sandboxes } from "./sandboxes";
import { projects } from "./projects";
import { settings } from "./settings";
import { features } from "./features";
import { integrations } from "./integrations";

export const en = { common, layout, bots, teams, botPanel, browser, sandboxes, projects, settings, features, integrations };

export type Messages = typeof en;
export type Namespace = keyof Messages;
