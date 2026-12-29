import assert from "node:assert/strict";
import { once } from "node:events";
import { copyFile, mkdtemp, readdir, realpath, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	targetPath,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { chromium, type Page } from "playwright";
import { EXTENSION_ORIGIN } from "../plugin.ts";

const SOURCE = fileURLToPath(new URL("../", import.meta.url));
const EXTENSION = fileURLToPath(new URL("../../extension", import.meta.url));

// Pi forbids nested plugins, and a development install has the built-ins under node_modules.
async function pluginRoot(t: TestContext) {
	const root = await realpath(await mkdtemp(join(tmpdir(), "pi-roam-sidebar-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const name of await readdir(SOURCE)) {
		if (/\.tsx?$/.test(name) || name === "plugin.json" || name === "package.json") {
			await copyFile(join(SOURCE, name), join(root, name));
		}
	}
	await symlink(join(SOURCE, "node_modules"), join(root, "node_modules"));
	return root;
}

/** Logs, in the title, each event with whether it is real. */
const LOG = `<script>const log = (name) => (event) => { document.title += " " + name + ":" + (event.key ?? "") + event.isTrusted; };</script>`;
/** Web components, one closed inside an open one, and a frame of another site. */
const PARTS = `<!doctype html><title>Parts</title>${LOG}<style>iframe { margin: 40px; border: 7px solid; padding: 9px }</style>
<input id="top" aria-label="Top"><div id="cover" style="position:relative"><button id="under">Under</button>
<div style="position:absolute;inset:0;background:red"></div></div><x-open></x-open><div style="height:1500px"></div>
<iframe src="FRAME" width="400" height="200"></iframe><script>
customElements.define("x-closed", class extends HTMLElement { constructor() { super();
	const root = this.attachShadow({ mode: "closed" });
	root.innerHTML = "<p>CLOSED-TEXT</p><style>p{}</style><div><button>Deep</button></div><input type=password id=secret value=HUNTER3>";
	root.querySelector("button").onclick = log("deep"); } });
customElements.define("x-open", class extends HTMLElement { constructor() { super();
	this.attachShadow({ mode: "open" }).innerHTML = "<button>First</button><x-closed></x-closed>";
	this.shadowRoot.querySelector("button").onclick = log("first"); } });
</script>`;
const INNER = `<!doctype html><title>Inner</title><div style="height:600px"></div><button id="in">Inside</button>
<input id="field" aria-label="Field"><input id="next"><input id="pin" type="password"><script>
document.getElementById("in").onclick = (event) => { event.target.textContent = "Inside " + event.isTrusted; };
</script>`;

async function site(t: TestContext) {
	const server = createServer((request, response) => {
		response.setHeader("Content-Type", "text/html");
		if (request.url === "/parts")
			return response.end(PARTS.replace("FRAME", `http://localhost:${request.socket.localPort}/inner`));
		if (request.url === "/inner") return response.end(INNER);
		response.end(
			request.url?.startsWith("/other")
				? "<!doctype html><title>Other</title><p>OTHER-TAB-TEXT</p>"
				: '<!doctype html><title>Fixture</title><h1 id="hero" onclick="x()">VISIBLE-TEXT</h1>' +
						'<input type="password" id="pw" value="HUNTER2"><button id="b" onclick="document.title+=1">Go</button>' +
						'<form action="/other"><input id="name" aria-label="Name"></form><script>var s="SCRIPT-BODY"</script>',
		);
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => server.close());
	const address = server.address();
	assert(address && typeof address !== "string");
	return `http://127.0.0.1:${address.port}`;
}

/** A Pi with the plugin, its agent, and a Chromium with the extension whose panel shows the agent's chat. */
export async function start(t: TestContext) {
	const url = await site(t);
	const root = await pluginRoot(t);
	const profile = await mkdtemp(join(tmpdir(), "pi-roam-sidebar-chrome-"));
	t.after(() => rm(profile, { recursive: true, force: true }));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const executablePath = process.env.CHROMIUM_BIN;
	const browser = await chromium.launchPersistentContext(profile, {
		channel: executablePath === undefined ? "chromium" : undefined,
		executablePath,
		args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
	});
	t.after(() => browser.close());

	/** A session of its own and its agent: `agent(code)` is what the agent receives from a script it runs in code mode. */
	const session = async () => {
		const harness = await testHarness(server, { plugins: [root] }, context);
		t.after(() => harness.close(context));
		return { harness, workspace: harness.workspace, agent: (code: string) => run(harness, code) };
	};
	const run = async (harness: TestHarness, code: string) => {
		harness.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: `return await tools.sidebar__tabs__${/^(interact|navigate)/.test(code) ? "act" : "tools"}__${code}`,
					}),
				],
				{
					stopReason: "toolUse",
				},
			),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		await harness.ask("Look at my browser.", context);
		return harness.results().at(-1)?.text ?? "";
	};

	const user = await owner(server, context);
	const { token, pi } = await server.host.root(async (ctx) => {
		const issued = await (await ctx.get(SignIns, {})).issue(
			{
				person: user.person,
				name: user.name,
				provider: "test",
				subject: user.person,
				label: "test",
				kind: "browser",
			},
			ctx,
		);
		return { token: issued.token, pi: await (await ctx.get(Things, {})).pi({}, ctx) };
	}, context);
	const { harness, workspace, agent } = await session();
	const pathOf = (of: typeof workspace) =>
		targetPath([pi, of], { kind: "workspace", workspace: of }, { kind: "app", app: CodingApp });
	const path = pathOf(workspace);
	const origin = `http://127.0.0.1:${server.port}`;

	/** Opens the panel's page in a tab, on the chat, then two pages of the site, the first page in front. */
	const open = async () => {
		// The panel's document, in a tab of the window whose active tab is read.
		const panel = await browser.newPage();
		panel.on("console", (message) => message.type() === "error" && t.diagnostic(message.text()));
		await panel.goto(`${EXTENSION_ORIGIN}/panel.html`);
		// Signed in in a normal tab: the sidebar shares it.
		const normal = await browser.newPage();
		await normal.goto(origin);
		await normal.evaluate(
			([key, value]) => localStorage.setItem(key as string, value as string),
			[SIGN_IN_STORAGE, token],
		);
		await normal.close();
		// The chat to open at, as the sidebar remembers it.
		await panel.evaluate(`chrome.storage.local.set(${JSON.stringify({ origin, path })})`);
		await panel.reload();
		await panel
			.frameLocator("#pi")
			.getByRole("textbox", { name: "Message", exact: true })
			.waitFor({ timeout: 10_000 });

		const other = await browser.newPage();
		await other.goto(`${url}/other?token=QUERY-SECRET`);
		const page = await browser.newPage();
		await page.goto(url);
		await page.bringToFront();

		return { panel, page };
	};
	/** Shows `to` in the panel's Pi without loading it anew, as a click on a session does. */
	const show = (panel: Page, to: string) =>
		panel
			.frameLocator("#pi")
			.locator("body")
			.evaluate((_body, address) => {
				history.pushState(null, "", address);
				dispatchEvent(new PopStateEvent("popstate"));
			}, to);
	return { url, server, browser, agent, harness, session, pathOf, path, show, open, user, workspace, origin };
}
