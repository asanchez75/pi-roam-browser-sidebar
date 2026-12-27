import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { ServerCommands } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { start } from "./setup.ts";

it("connects and disconnects with one button that follows the real connection", async (t) => {
	const { agent, open, server, user, origin, browser } = await start(t);
	const { panel, page } = await open();
	const button = panel.locator("#connect-open");
	const press = (id: string) => panel.evaluate((to) => document.getElementById(to)?.click(), id);
	const says = (label: string) =>
		panel.waitForFunction(
			(wanted) => document.getElementById("connect-open")?.textContent === wanted,
			label,
			// The panel is a background tab here: animation frames don't run in it.
			{ timeout: 15_000, polling: 100 },
		);
	const signedIn = (token: string) =>
		fetch(`${origin}/_pi-roam/signed-in`, { headers: { Authorization: `Bearer ${token}` } }).then(
			({ status }) => status !== 401,
		);
	/** The token Pi keeps in this browser, read in a normal tab. */
	const kept = async () => {
		const tab = await browser.newPage();
		await tab.goto(origin);
		const token = await tab.evaluate((key) => localStorage.getItem(key), SIGN_IN_STORAGE);
		await tab.close();
		await page.bringToFront();
		return token;
	};
	await says("Disconnect");
	const token = await kept();
	assert(token !== null && (await signedIn(token)));

	// A sign-out that fails: nothing is shared any more, and the button still tells the truth.
	await browser.route("**/_pi-roam/sign-out", (route) => route.abort());
	await press("connect-open");
	await panel.locator("#error", { hasText: "still signed in" }).waitFor({ timeout: 15_000 });
	assert.equal(await button.textContent(), "Disconnect");
	assert.match(await agent("read({})"), /disconnected the sidebar/);
	await browser.unroute("**/_pi-roam/sign-out");
	await panel.reload();
	await says("Disconnect");

	assert.match(await agent("read({})"), /VISIBLE-TEXT/);
	assert.match((await panel.locator("#activity").textContent()) ?? "", /Pi read/);

	// Disconnect while a question waits: it is dropped, and the sign-in ends on the server too.
	const click = agent('interact({ op: "click", selector: "#b" })');
	await panel.locator("#approval").waitFor({ state: "visible", timeout: 10_000 });
	await press("connect-open");
	assert.match(await click, /disconnected the sidebar/);
	await says("Connect");
	await panel.locator("#link").waitFor({ state: "visible", timeout: 10_000 });
	assert.equal(await panel.locator("#approval").isVisible(), false);
	assert.equal(await panel.locator("#activity").textContent(), "");
	assert.equal(await page.title(), "Fixture");
	assert.equal(await signedIn(token), false);
	assert.equal(await kept(), null);
	assert.match(await agent("read({})"), /sidebar isn't open/);
	// Opened again, it is still disconnected.
	await panel.reload();
	await panel.frameLocator("#pi").getByRole("heading", { level: 1 }).waitFor({ timeout: 10_000 });
	assert.equal(await button.textContent(), "Connect");

	// A fresh owner link, as `pi-roam login --link` prints it, connects again.
	const command = server.host.usableRegistry(ServerCommands)?.value.get("owner-link");
	assert(command);
	const link = String(await command.run(context, []));
	await press("connect-open");
	await panel.evaluate((to) => {
		(document.getElementById("link") as HTMLInputElement).value = to;
		(document.getElementById("connect") as HTMLFormElement).requestSubmit();
	}, link);
	await says("Disconnect");
	assert.equal(await panel.locator("#connect").isVisible(), false);

	// A sign-in ended elsewhere shows by itself.
	await server.host.root(
		async (ctx) => (await ctx.get(SignIns, {})).revokeOf({ persons: [user.person] }, ctx),
		context,
	);
	await says("Connect");
	assert.deepEqual(server.errors, []);
});
