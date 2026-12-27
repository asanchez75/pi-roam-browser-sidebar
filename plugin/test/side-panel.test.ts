import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { EXTENSION_ORIGIN } from "../plugin.ts";
import { start } from "./setup.ts";

/** `ask`'s answer once it matches `wanted`, or the last of a few tries. */
async function until(ask: () => Promise<string>, wanted: RegExp): Promise<string> {
	let answer = "";
	for (let tries = 0; tries < 3 && !wanted.test(answer); tries++) answer = await ask();
	return answer;
}

it("works from Chrome's real side panel, for a session only its owner can open", async (t) => {
	const { agent, open, server, browser, user, workspace, origin } = await start(t);
	// Without the sidebar the agent is told so.
	assert.match(await agent("read({})"), /sidebar isn't open/);
	const { panel, page } = await open();
	// The real side panel, on its own: it opens at the last chat.
	await panel.bringToFront();
	const opener = await browser.newPage();
	await opener.goto(`${EXTENSION_ORIGIN}/panel.css`);
	await opener.goto(`${EXTENSION_ORIGIN}/panel.html`);
	await opener.evaluate("chrome.windows.getCurrent().then(({ id }) => chrome.sidePanel.open({ windowId: id }))");
	await opener.close();
	await panel.close();
	await page.bringToFront();
	const contexts = await browser
		.serviceWorkers()[0]
		?.evaluate("chrome.runtime.getContexts({}).then((all) => all.map((one) => one.contextType))");
	assert.deepEqual((contexts as string[]).includes("SIDE_PANEL"), true);
	assert.equal((contexts as string[]).includes("TAB"), false);
	assert.match(await until(() => agent("read({})"), /VISIBLE-TEXT/), /VISIBLE-TEXT/);

	// Once somebody else can open the session, its agent reads nothing.
	const ann = await person(server, { name: "Ann" }, context);
	await server.host.root(
		async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share");
			assert(share);
			await share.setRole({ party: { kind: "person", person: ann.person }, role: "viewer" }, ctx);
		},
		context,
		{ principal: user },
	);
	assert.match(await agent("read({})"), /only the owner can open/);

	// Any other site still can't frame Pi.
	const headers = (await fetch(origin)).headers.get("content-security-policy") ?? "";
	assert.match(headers, new RegExp(`frame-ancestors ${EXTENSION_ORIGIN}(;|$)`));
	assert.deepEqual(server.errors, []);
});
