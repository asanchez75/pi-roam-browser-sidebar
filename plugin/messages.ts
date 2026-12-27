import { sidebarPlugin } from "./plugin.ts";

export const messages = sidebarPlugin.messages({
	en: {
		denied: "Using the browser needs a session that only the owner can open.",
		error: (reason: string) => reason,
		tools: "Chrome sidebar tools",
		note: "Read the browser tabs shared in the Chrome sidebar.",
		actions: "Chrome sidebar actions",
		actionsNote:
			"Act in the browser tabs shared in the Chrome sidebar. The sidebar's own switch decides whether each action needs your yes.",
		actionsHidden: "Agents cannot act in the browser.",
		hidden: "Agents cannot read browser tabs.",
		tool: (label: string) => label,
	},
});
