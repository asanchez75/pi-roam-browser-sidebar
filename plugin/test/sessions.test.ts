import assert from "node:assert/strict";
import { it } from "node:test";
import { start } from "./setup.ts";

it("lets every session go on in its own tab while another chat shows", async (t) => {
	const { agent, open, session, pathOf, path, show, server, browser, url } = await start(t);
	const second = await session();
	const { panel, page } = await open();
	const press = (id: string) => panel.evaluate((to) => document.getElementById(to)?.click(), id);
	const asked = () => panel.locator("#approval").waitFor({ state: "visible", timeout: 10_000 });
	const composer = panel.frameLocator("#pi").getByRole("textbox", { name: "Message", exact: true });
	const showing = async (address: string) => {
		const wanted = address.split("?")[0];
		const at = () => panel.evaluate<string>("chrome.storage.local.get('path').then(({ path }) => path)");
		for (let tries = 0; tries < 100 && (await at()) !== wanted; tries++) await panel.waitForTimeout(100);
		assert.equal(await at(), wanted);
	};
	const front = () =>
		panel.evaluate("chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab.title)");
	const click = 'interact({ op: "click", selector: "#b" })';

	// The first chat works in Fixture; the person shows the second chat and turns to another tab.
	assert.match(await agent("read({})"), /VISIBLE-TEXT/);
	await show(panel, pathOf(second.workspace));
	await showing(pathOf(second.workspace));
	await composer.waitFor({ timeout: 10_000 });
	const other = await browser.newPage();
	await other.goto(`${url}/other`);
	await other.bringToFront();
	const [mine, theirs] = await Promise.all([agent("read({})"), second.agent("read({})")]);
	assert.match(mine, /VISIBLE-TEXT/);
	assert.match(theirs, /OTHER-TAB-TEXT/);
	const list = await agent("tabs({})");
	assert.match(list, /Fixture/);
	assert.doesNotMatch(list, /Other/);

	// The question says which chat asks, and a yes to everything on the site is that chat's alone.
	const acting = agent(click);
	await asked();
	assert.match((await panel.locator("#approval-chat").textContent()) ?? "", /The chat “.+” asks/);
	await press("allow-site");
	assert.match(await acting, /Fixture1/);
	assert.match(await agent(click), /Fixture11/);
	const refused = second.agent('interact({ op: "remove", selector: "p" })');
	await asked();
	await press("deny");
	assert.match(await refused, /said no/);

	// Two at once: one question after the other, both answered.
	const first = second.agent('interact({ op: "set_text", selector: "p", value: "ONE" })');
	await asked();
	const both = agent("read({})");
	assert.match(await both, /VISIBLE-TEXT/);
	await press("allow");
	assert.match(await first, /Other/);
	assert.equal(await other.textContent("p"), "ONE");

	// No chat shows at all: they go on. A tab a background chat opens stays behind, and is its own from then on.
	await show(panel, "/");
	await composer.waitFor({ state: "hidden", timeout: 10_000 });
	assert.match(await agent(`navigate({ op: "open", url: "${url}/other?mine" })`), /Other/);
	assert.equal(await front(), "Other");
	assert.equal(await other.evaluate(() => document.visibilityState), "visible");
	assert.match(await agent("read({})"), /OTHER-TAB-TEXT/);
	assert.match(await second.agent("read({})"), /ONE/);
	assert.match(await agent('navigate({ op: "close" })'), /"closed":\s*true/);
	assert.match(await agent("read({})"), /is closed/);

	// Shown again, the first chat means the tab in front, as before.
	await show(panel, path);
	await composer.waitFor({ timeout: 10_000 });
	await page.bringToFront();
	assert.match(await agent("read({})"), /VISIBLE-TEXT/);

	// Disconnect stops them all.
	await press("connect-open");
	await panel.locator("#link").waitFor({ state: "visible", timeout: 10_000 });
	const after = await Promise.all([agent("read({})"), second.agent("read({})")]);
	for (const answer of after) assert.match(answer, /sidebar isn't open/);
	assert.deepEqual(server.errors, []);
});
