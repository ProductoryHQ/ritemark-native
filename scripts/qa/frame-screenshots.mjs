#!/usr/bin/env node
/**
 * frame-screenshots.mjs - capture Ritemark 2.0's frame in fixed scenes, light and dark (Sprint 132, E3).
 *
 * Usage: node scripts/qa/frame-screenshots.mjs --port <cdp-port> --out <dir> [--size 1440x900] [--compare <baseline-dir>]
 *          [--release <release-images-dir>]
 *
 * Connects over the Chrome DevTools Protocol to a Ritemark dev instance or an installed build (a release candidate)
 * started with --remote-debugging-port (see .claude/skills/ritemark-automation; launch it with `open -n -g`, an
 * isolated --user-data-dir and --shared-data-dir, and for an installed build RITEMARK_BUILD_CHANNEL=test, never on
 * Jarmo's own profile), with the sample project open: a folder of Markdown documents. For the baseline, use a
 * fresh profile and zoom level 0. The page is laid out at --size (1440 x 900 unless given) for the whole run, whatever
 * the window's own size, so captures from different screens compare.
 *
 * It drives the window as a person would (the command palette by its exact row, the strip's toggles, the + and
 * More) and captures each scene in Ritemark Light and Ritemark Dark as <out>/<theme>-<scene>.png, at the page's
 * CSS size. The run leaves the window in Ritemark Light with one desk.
 *
 * With --compare, each capture is compared with the same file in <baseline-dir> inside the running instance (no
 * image library needed): the share of pixels that differ is printed per scene, and <out>/compare.html shows the
 * baseline, the capture and their difference side by side. The exit code is the number of scenes that differ by
 * more than 0.5% or are missing from the baseline, plus the number of scenes whose joins fail (below).
 *
 * The joins pass (2.2's review process, Step 3) runs on every capture, with or without --compare: under each desk's
 * chosen tab the desk's top line must be the tab's own fill, and the ground must show just outside each desk's top
 * corners. It prints a JOINS line per scene and writes joins.html, each join's device-pixel crop at 4×: in <out> with
 * --compare, and in a temporary folder when taking a baseline, so nothing lands in the baseline's folder. A broken join,
 * or a desk that can't be checked, fails the run however small its share of the scene.
 *
 * With --release (Sprint 136, R3), a scene that has an image in <release-images-dir> is compared with that image
 * instead: a production build differs from the dev baseline by design in a few scenes (More has no Copilot Chat).
 * docs/development/frame-baseline/README.md says which images a release uses and who approves them.
 *
 * The set approved at merge 2 is the baseline for the later steps of 2.0 and for update-vscode.sh's checklist.
 *
 * Sprint 134 (E3) adds the project at the centre: Home with the projects list, the head's Switch project flyout, the
 * Tasks, Browser, Transcribe and Agents places with their heads, the foot of Ritemark Settings (from Sprint 147 its Advanced section, More tools at its foot), and the share question
 * on the AI's sheet for a page this script serves itself. What moved needs a Ritemark 1 profile and is not a scene. A
 * project window now opens on Home, so the run first chooses Documents, where the base scene's document is opened.
 */

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { choosePlace, placeName } from './frame-places.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
	const index = args.indexOf(`--${name}`);
	return index === -1 ? fallback : args[index + 1];
};
const port = option('port');
const out = option('out');
const baseline = option('compare');
const releaseImages = option('release');
const [width, height] = option('size', '1440x900').split('x').map(Number);
if (!port || !out) {
	console.error('usage: node scripts/qa/frame-screenshots.mjs --port <cdp-port> --out <dir> [--size 1440x900] [--compare <baseline-dir>] [--release <release-images-dir>]');
	process.exit(2);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// One CDP session on the workbench page
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find(target => target.type === 'page' && target.url.includes('workbench'));
if (!page) {
	console.error(`no workbench page on port ${port}`);
	process.exit(2);
}
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
	socket.addEventListener('open', resolve, { once: true });
	socket.addEventListener('error', reject, { once: true });
});
let nextId = 0;
const pending = new Map();
socket.addEventListener('message', event => {
	const message = JSON.parse(event.data);
	if (message.id && pending.has(message.id)) {
		const { resolve, reject } = pending.get(message.id);
		pending.delete(message.id);
		message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
	}
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
	const id = ++nextId;
	pending.set(id, { resolve, reject });
	socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
	const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
	if (exceptionDetails) {
		throw new Error(JSON.stringify(exceptionDetails));
	}
	return result.value;
};

await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
await sleep(1500);
const isMac = await evaluate(`document.querySelector('.monaco-workbench').classList.contains('mac')`);
const MOD = isMac ? 4 : 2; // CDP modifiers: 2 Ctrl, 4 Meta, 8 Shift

async function key(code, modifiers = 0, keyName = code.replace(/^Key/, '').toLowerCase()) {
	const virtualKey = { Escape: 27, Enter: 13, Backquote: 192, Comma: 188, End: 35 }[code] ?? keyName.toUpperCase().charCodeAt(0);
	await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers, code, key: keyName, windowsVirtualKeyCode: virtualKey });
	await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, code, key: keyName, windowsVirtualKeyCode: virtualKey });
}

async function clickAt(x, y) {
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
	await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
	await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

/** Clicks the first visible element the expression returns; fails the run if there is none. */
async function click(what, elementExpression) {
	const centre = await evaluate(`(() => { const element = ${elementExpression}; if (!element) { return null; } const r = element.getBoundingClientRect(); return r.width ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`);
	if (!centre) {
		throw new Error(`nothing to click: ${what}`);
	}
	await clickAt(...centre);
}

const byLabel = (selector, label) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(element => element.getBoundingClientRect().width && (element.getAttribute('aria-label') || '').startsWith(${JSON.stringify(label)}))`;

/**
 * Picks a quick pick's row by its exact label (never a near match). The list can take a moment to fill (VS Code 1.142's
 * palette lists more rows than 1.117's), so it waits up to 5 seconds for the row before it fails the run.
 */
async function pickRow(label) {
	const row = `[...document.querySelectorAll('.quick-input-widget .quick-input-list .monaco-list-row')].find(row => { const aria = row.getAttribute('aria-label') || ''; return aria === ${JSON.stringify(label)} || aria.startsWith(${JSON.stringify(label + ',')}); })`;
	for (let waited = 0; waited < 5000 && !(await evaluate(`!!(${row})?.getBoundingClientRect().width`)); waited += 250) {
		await sleep(250);
	}
	await click(`the row "${label}"`, row);
}

async function type(text) {
	await send('Input.insertText', { text });
}

async function command(label) {
	await key('KeyP', MOD | 8, 'p');
	await sleep(600);
	// In a background window, the key can go nowhere right after a new desk's document takes focus (seen on
	// VS Code 1.142): then put focus on the status bar, as a click anywhere would, and press again
	if (!(await evaluate(`document.querySelector('.quick-input-widget')?.style.display !== 'none'`))) {
		const bar = await evaluate(`(() => { const r = document.querySelector('.part.statusbar')?.getBoundingClientRect(); return r ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`);
		if (bar) {
			await clickAt(...bar);
			await sleep(300);
		}
		await key('KeyP', MOD | 8, 'p');
		await sleep(600);
	}
	await type(label);
	await sleep(900);
	await pickRow(label);
	await sleep(1200);
}

async function theme(name) {
	// Once more before failing the run: in a window started moments before, the theme list can miss its row
	// (seen twice on 2.0.1's candidate, 24 October 2026; the same pick a minute later found it)
	for (let attempt = 1; ; attempt++) {
		await command('Preferences: Color Theme');
		await type(name);
		await sleep(900);
		try {
			await pickRow(name);
			await sleep(2000);
			return;
		} catch (error) {
			if (attempt === 2) {
				throw error;
			}
			await key('Escape', 0, 'Escape');
			await sleep(1500);
		}
	}
}

/**
 * What a webview shows (a document, Ritemark Settings, the AI's sheet): each one is a frame of its own, reached
 * through the debugging port's list. Runs `expression` (with `doc`, the frame's document) in the first frame whose
 * text has `text`, and returns its value, or undefined when no frame has the text.
 */
async function inWebview(text, expression = 'true') {
	return inWebviewWhere(`d?.body?.innerText.includes(${JSON.stringify(text)})`, expression);
}

/** As inWebview, in the first frame whose document has an element matching `selector` (a page's own marker, not its words). */
async function inWebviewWith(selector, expression = 'true') {
	return inWebviewWhere(`!!d?.querySelector(${JSON.stringify(selector)})`, expression);
}

async function inWebviewWhere(match, expression) {
	const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter(target => target.type === 'iframe');
	for (const target of targets) {
		const frame = new WebSocket(target.webSocketDebuggerUrl);
		try {
			await new Promise((resolve, reject) => { frame.addEventListener('open', resolve, { once: true }); frame.addEventListener('error', reject, { once: true }); });
			const value = await new Promise(resolve => {
				frame.addEventListener('message', event => { const message = JSON.parse(event.data); if (message.id === 1) { resolve(message.result?.result?.value); } });
				frame.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { returnByValue: true, expression: `(() => { const doc = [document, ...[...document.querySelectorAll('iframe')].map(f => { try { return f.contentDocument; } catch { return null; } })].find(d => ${match}); return doc ? (${expression}) : undefined; })()` } }));
				setTimeout(() => resolve(undefined), 1500);
			});
			if (value !== undefined) {
				return value;
			}
		} catch {
			// a frame that went away
		} finally {
			frame.close();
		}
	}
	return undefined;
}

async function capture(name) {
	// A webview keeps the hover it last saw until the pointer moves inside it again: the document's block handle (+ ⋮⋮)
	// can stay beside a line. The pointer passes over an empty corner of the desk first, then rests off every control.
	const corner = await evaluate(`(() => { const r = document.querySelector('.part.editor').getBoundingClientRect(); return [r.right - 40, r.bottom - 40]; })()`);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: corner[0], y: corner[1] });
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 600 }); // the pointer off every control, on the left column's edge
	// The keyboard out of the AI's sheet: a scene that leaves it there (a webview taking the focus as it closes) would
	// draw the sheet's + with its tooltip and focus ring, which no scene is about
	await evaluate(`(() => { const element = document.activeElement; if (element && element.closest('.part.auxiliarybar')) { element.blur(); } })()`);
	// From VS Code 1.142 a tooltip of the sheet's own (the + "New chat") can stay open with neither focus nor
	// hover, once a synthetic pointer passed it: close a tooltip left open in the AI's sheet, as Escape would
	await inWebview('interacting with AI', `(() => { if (!doc.querySelector('[role=tooltip]')) { return false; } doc.activeElement?.blur?.(); doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); return true; })()`);
	await sleep(1200);
	const { w, h, ratio } = await evaluate(`({ w: innerWidth, h: innerHeight, ratio: devicePixelRatio })`);
	const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 / ratio } });
	writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
	console.log(`captured ${name} (${w}x${h})`);
}

/**
 * The joins pass (2.2's review process, Step 3). 2.1.0's RC1 drew the desk's hairline under the chosen tab; the
 * comparison flagged it as about 2.1% of each scene, and people explained it away (27 October 2026). So a broken join
 * fails the run by itself, whatever share of the scene changed. For each desk with a chosen tab:
 *   - under the tab and its two fillets, within the tab row's box, the desk's top line (the hairline and the device row
 *     it can spill into) is the tab's own fill, within JOIN_TOLERANCE in every channel: tab and desk read as one sheet;
 *   - just outside each top corner, the ground shows, never the desk's colour: nothing lands on the ground.
 * It reads device pixels from small crops of each join and shows them at 4× in joins.html. A point that a menu, the
 * palette or a dialog covers is not a join and is skipped. A desk that can't be checked fails the scene: it never
 * reads as ok.
 */
const JOIN_TOLERANCE = 8;
const FILLET_REACH = 8; // CSS px: the fillet and its hairline (9), less one px, clear of where the desk's cover ends
const JOIN_GEOMETRY = `(() => {
	const scene = { dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, desks: [] };
	if (document.querySelector('.monaco-workbench').classList.contains('ritemark-welcome-alone')) { return scene; }
	const rect = element => { if (!element) { return null; } const r = element.getBoundingClientRect(); return r.width && r.height ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null; };
	// On top at a point: the desk (or a desk webview's layer), or something floating over it
	const open = (x, y) => { const top = document.elementFromPoint(x, y); return !!top && !!(top.closest('.part.editor') || top.closest('.ritemark-desk-webview')); };
	const step = 1 / devicePixelRatio;
	for (const group of document.querySelectorAll('.part.editor .editor-group-container:not(.empty)')) {
		const desk = rect(group.querySelector(':scope > .editor-container'));
		const tab = rect(group.querySelector(':scope > .title .tabs-container > .tab.active'));
		const row = rect(group.querySelector(':scope > .title > .tabs-and-actions-container > .monaco-scrollable-element'));
		if (!group.offsetParent || !desk || !tab || !row) { continue; }
		// Device-pixel centres: the tab's fill on a row 3 px above its foot (below its name), and the desk's top line
		// (1.5 px, as the desk's own cover: the hairline can take part of a second device pixel at 125% or 150%)
		const fill = [], line = [], corners = [];
		for (let x = Math.max(tab.left, row.left) + 4 + step / 2; x < Math.min(tab.right, row.right) - 4; x += step) {
			fill.push([x, desk.top - 3 + step / 2]);
		}
		for (let y = desk.top + step / 2; y < desk.top + 1.5; y += step) {
			for (let x = Math.max(tab.left - ${FILLET_REACH}, row.left) + step / 2; x < Math.min(tab.right + ${FILLET_REACH}, row.right); x += step) {
				if (open(x, y)) { line.push([x, y]); }
			}
		}
		for (const [side, edge, inward] of [['top-left', desk.left, 1], ['top-right', desk.right, -1]]) {
			for (const [dx, dy] of [[0.5, 0.5], [1.5, 0.5], [2.5, 0.5], [0.5, 1.5], [0.5, 2.5]]) {
				const x = edge + inward * dx, y = desk.top + dy;
				if (x >= 0 && x < innerWidth && open(x, y)) { corners.push({ side, x, y }); }
			}
		}
		scene.desks.push({ desk, tab, fill, line, corners });
	}
	return scene;
})()`;
let joinFailures = 0;
const joinRows = [];
// A run that takes a baseline (no --compare) still checks its joins, but keeps the crops out of the baseline's folder
const joinsRoot = baseline ? out : mkdtempSync(join(tmpdir(), 'frame-joins-'));

const median = pixels => [0, 1, 2].map(channel => pixels.map(pixel => pixel[channel]).sort((a, b) => a - b)[Math.floor(pixels.length / 2)]);
const far = (a, b) => Math.max(...[0, 1, 2].map(channel => Math.abs(a[channel] - b[channel])));
const hex = rgb => `#${rgb.map(value => value.toString(16).padStart(2, '0')).join('')}`;

/** Captures a clip (CSS px) at device pixels into the joins folder; returns the PNG as base64. */
async function crop(file, x0, y0, x1, y1) {
	if (x1 - x0 < 1 || y1 - y0 < 1) {
		throw new Error(`the crop for ${file} is outside the window`);
	}
	const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0, scale: 1 } });
	writeFileSync(join(joinsRoot, 'joins', file), Buffer.from(data, 'base64'));
	return data;
}

/** Decodes a crop taken at x0, y0 and cssWidth wide once, and returns the RGB of each point (CSS px) in each set; null off the crop. */
async function pixelsAt(png, x0, y0, cssWidth, ...pointSets) {
	return evaluate(`(async () => {
		const binary = atob(${JSON.stringify(png)}); const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i++) { bytes[i] = binary.charCodeAt(i); }
		const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
		const canvas = new OffscreenCanvas(image.width, image.height); const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
		const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
		const scale = width / ${cssWidth};
		return ${JSON.stringify(pointSets)}.map(points => points.map(([x, y]) => { const i = Math.floor((x - ${x0}) * scale), j = Math.floor((y - ${y0}) * scale); if (i < 0 || j < 0 || i >= width || j >= height) { return null; } const k = (j * width + i) * 4; return [data[k], data[k + 1], data[k + 2]]; }));
	})()`);
}

/** One desk's notes (empty when its joins hold); throws when it can't be checked. */
async function checkDesk(prefix, label, { desk, tab, fill: fillPoints, line, corners }, { vw, vh }, images, margins) {
	const notes = [];
	const [x0, x1] = [Math.max(0, Math.floor(tab.left) - 24), Math.min(vw, Math.ceil(tab.right) + 24)];
	const [y0, y1] = [Math.max(0, Math.floor(desk.top) - 12), Math.min(vh, Math.ceil(desk.top) + 8)];
	const png = await crop(`${prefix}-tab.png`, x0, y0, x1, y1);
	images.push(`${prefix}-tab.png`);
	const [fillPixels, linePixels] = await pixelsAt(png, x0, y0, x1 - x0, fillPoints, line);
	const known = fillPixels.filter(Boolean);
	if (!known.length || !line.length) {
		throw new Error('no part of the chosen tab or of the desk\'s top line under it is in view');
	}
	const fill = median(known);
	let bad = 0, worst = 0, first = Infinity, last = -Infinity;
	linePixels.forEach((pixel, k) => {
		const difference = pixel ? far(pixel, fill) : 0;
		if (difference > JOIN_TOLERANCE) {
			bad++;
			worst = Math.max(worst, difference);
			first = Math.min(first, line[k][0]);
			last = Math.max(last, line[k][0]);
		}
	});
	if (bad) {
		notes.push(`${label}${bad} device pixels of the desk's top line under the chosen tab differ from the tab's fill (${hex(fill)}) by up to ${worst} levels, from x ${Math.floor(first)} to ${Math.ceil(last)}`);
	}
	for (const side of ['top-left', 'top-right']) {
		const points = corners.filter(corner => corner.side === side).map(corner => [corner.x, corner.y]);
		if (!points.length) {
			continue; // something floats over this corner
		}
		const edge = side === 'top-left' ? desk.left : desk.right;
		const [cx0, cx1] = [Math.max(0, Math.floor(edge) - 12), Math.min(vw, Math.ceil(edge) + 12)];
		const [cy0, cy1] = [Math.max(0, Math.floor(desk.top) - 12), Math.min(vh, Math.ceil(desk.top) + 12)];
		const cornerPng = await crop(`${prefix}-${side}.png`, cx0, cy0, cx1, cy1);
		images.push(`${prefix}-${side}.png`);
		const [pixels] = await pixelsAt(cornerPng, cx0, cy0, cx1 - cx0, points);
		const distances = pixels.filter(Boolean).map(pixel => far(pixel, fill));
		margins.push(...distances);
		const deskColoured = distances.filter(distance => distance <= JOIN_TOLERANCE).length;
		if (deskColoured) {
			notes.push(`${label}${deskColoured} of ${points.length} ground pixels just outside the ${side} corner are the desk's colour (${hex(fill)})`);
		}
	}
	return notes;
}

async function checkJoins(name) {
	const notes = [];
	const images = [];
	const margins = []; // how far the ground at the corners is from the desk's colour: the corner check's margin
	let dpr = 1;
	let desks = [];
	try {
		const scene = await evaluate(JOIN_GEOMETRY);
		({ dpr, desks } = scene);
		for (const [index, desk] of desks.entries()) {
			const label = desks.length > 1 ? `desk ${index + 1}: ` : '';
			try {
				notes.push(...await checkDesk(`${name}-desk${index + 1}`, label, desk, scene, images, margins));
			} catch (error) {
				notes.push(`${label}not checked: ${error.message}`);
			}
		}
	} catch (error) {
		notes.push(`not checked: ${error.message}`);
	}
	if (!desks.length && !notes.length) {
		console.log(`JOINS    ${name}: no desk with a chosen tab, nothing to check`);
	} else if (notes.length) {
		joinFailures++;
		console.log(`JOINS    ${name}: FAIL\n${notes.map(note => `           ${note}`).join('\n')}`);
	} else {
		const margin = margins.length ? `; the ground at the corners is ${Math.min(...margins)} levels from the desk's colour` : '';
		console.log(`JOINS    ${name}: ok (${desks.length} desk${desks.length === 1 ? '' : 's'}${margin})`);
	}
	joinRows.push({ name, notes, images, dpr, checked: desks.length > 0 || notes.length > 0 });
}

/**
 * Closes the tab in front, by ⌘W (Ctrl+W) and, when the key did not reach the window (a webview in front can keep it
 * in a background window), by View: Close Editor. A tab left open would show in every scene after it.
 */
async function closeFrontTab() {
	const front = `document.querySelector('.part.editor .editor-group-container.active .tabs-container > .tab.active')?.getAttribute('aria-label') ?? ''`;
	const before = await evaluate(front);
	await key('KeyW', MOD, 'w');
	await sleep(800);
	if (before && (await evaluate(front)) === before) {
		await command('View: Close Editor');
	}
	if (before && (await evaluate(front)) === before) {
		throw new Error(`could not close the tab "${before}"`);
	}
}

const PLACES_ROW = '.part.sidebar .composite-bar .action-item .action-label';
const MORE_MENU = '.ritemark-more-menu[role="menu"][aria-label="More places"]';
const MORE_ROWS = `${MORE_MENU} [role="menuitem"]`;
const visiblePlaces = selector => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter(element => element.getBoundingClientRect().width)`;
const readPlaceName = `element => (${placeName})(element.getAttribute('aria-label') || '')`;
const placeNames = selector => evaluate(`${visiblePlaces(selector)}.map(${readPlaceName})`);
const placeLabel = (selector, name) => `${visiblePlaces(selector)}.find(element => (${readPlaceName})(element) === ${JSON.stringify(name)})`;

async function place(name) {
	const rowNames = await placeNames(PLACES_ROW);
	let moreNames = [];
	if (!rowNames.includes(name) && rowNames.includes('More')) {
		await click('More', placeLabel(PLACES_ROW, 'More'));
		moreNames = await placeNames(MORE_ROWS);
	}
	const location = choosePlace(rowNames, moreNames, name);
	await click(`the ${name} place`, placeLabel(location === 'row' ? PLACES_ROW : MORE_ROWS, name));
	await sleep(1800);
	// Selecting a More row closes the menu before running its action.
	if (location === 'more' && await evaluate(`!!document.querySelector(${JSON.stringify(MORE_MENU)})?.getBoundingClientRect().width`)) {
		throw new Error(`More places stayed open after choosing ${name}`);
	}
}

// Sprint 134: a project window opens on Home; the base scene is Documents with a document in front
await place('Documents');

const DOCUMENTS = `[...document.querySelectorAll('.part.sidebar .explorer-folders-view .monaco-list-row')].map(row => row.getAttribute('aria-label') || '').filter(label => /\\.md\\b/.test(label)).map(label => label.split(',')[0])`;
const documents = await evaluate(DOCUMENTS);
if (!documents.length) {
	console.error('no Markdown documents at the top of the tree: open the sample project first');
	process.exit(2);
}

async function openDocument(label) {
	await click(`the document ${label}`, byLabel('.part.sidebar .explorer-folders-view .monaco-list-row', label));
	await sleep(1500);
}

/** Back to the base: Documents chosen, the first document in front. */
async function backToBase() {
	await place('Documents');
	await openDocument(documents[0]);
}

/** A page for the share question, served by this run on this computer (no network, the same every time). */
const pageServer = createServer((request, response) => {
	response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
	response.end('<!doctype html><title>Harbour Logistics</title><body style="font:16px/1.5 -apple-system,sans-serif;margin:48px"><h1>Harbour Logistics</h1><p>Six one-day modules for twelve new shift leaders.</p></body>');
});
// A fixed port, so the address bar reads the same in every run (any free one if it is taken)
await new Promise(resolve => {
	pageServer.once('error', () => pageServer.listen(0, '127.0.0.1', resolve));
	pageServer.listen(47134, '127.0.0.1', resolve);
});
const pageUrl = `http://127.0.0.1:${pageServer.address().port}/`;

const LEFT_TOGGLE = byLabel('a.ritemark-frame-button', 'Show or Hide the Left Column');
const AI_TOGGLE = byLabel('a.ritemark-frame-button', 'Show or Hide the AI');

/** Each scene sets itself up from the base window and leaves it as it found it. */
const SCENES = [
	['base', async () => { }],
	['two-desks', async () => {
		await command('View: Split Editor Right');
		await sleep(2500);
		// Close the new desk (a pinned Task board cannot be joined into it, R9)
		return async () => command('View: Close Editor Group');
	}],
	['left-hidden', async () => {
		await click('the left column\'s toggle', LEFT_TOGGLE);
		return async () => click('the left column\'s toggle', LEFT_TOGGLE);
	}],
	['ai-hidden', async () => {
		await click('the AI\'s toggle', AI_TOGGLE);
		return async () => click('the AI\'s toggle', AI_TOGGLE);
	}],
	['both-hidden', async () => {
		await click('the left column\'s toggle', LEFT_TOGGLE);
		await sleep(500);
		await click('the AI\'s toggle', AI_TOGGLE);
		return async () => {
			await click('the left column\'s toggle', LEFT_TOGGLE);
			await sleep(500);
			await click('the AI\'s toggle', AI_TOGGLE);
		};
	}],
	['new-tab-menu', async () => {
		await click('the +', `document.querySelector('.part.editor .ritemark-new-tab')`);
		return async () => key('Escape', 0, 'Escape');
	}],
	['more-menu', async () => {
		await click('More', placeLabel(PLACES_ROW, 'More'));
		return async () => key('Escape', 0, 'Escape');
	}],
	['terminal', async () => {
		await key('Backquote', 2, '`'); // Ctrl+` on every platform (⌃` on the Mac)
		await sleep(2500);
		// The new terminal's tab is in front. Once (Sprint 134's second baseline run) the Task board was in front
		// instead, and could not be reproduced: say so loudly, and bring the terminal forward so the scene stays true.
		const TERMINAL_TAB = `[...document.querySelectorAll('.part.editor .tabs-container > .tab')].find(tab => /^(Terminal|zsh|bash|fish|pwsh|powershell)\\b/i.test(tab.getAttribute('aria-label') || ''))`;
		if (!await evaluate(`${TERMINAL_TAB}?.classList.contains('active') ?? false`)) {
			console.log(`NOTE     the terminal's tab was not in front after Ctrl+\` (in front: ${await evaluate(`document.querySelector('.part.editor .tabs-container > .tab.active')?.getAttribute('aria-label') ?? 'none'`)}); bringing it forward`);
			await click('the terminal\'s tab', TERMINAL_TAB);
			await sleep(1000);
		}
		// The scene is the terminal's tab and bar. Its text (the shell's prompt, with the computer's and the account's
		// names, and the first-run hint) differs from machine to machine, so it is blanked while the scene is taken.
		await evaluate(`(() => { const style = document.createElement('style'); style.id = 'frame-screenshots-terminal'; style.textContent = '.part.editor .xterm-screen { visibility: hidden !important; }'; document.head.append(style); })()`);
		return async () => {
			await evaluate(`document.getElementById('frame-screenshots-terminal')?.remove()`);
			// Close the terminal by its own tab: ⌘W would close whatever is in front
			await click('the terminal tab\'s close button', `${TERMINAL_TAB}?.querySelector('.tab-actions .action-label')`);
		};
	}],
	// Sprint 134: the project at the centre
	['home', async () => {
		await place('Home');
		return backToBase;
	}],
	['switcher', async () => {
		await click('the project\'s head', `document.querySelector('.part.sidebar .ritemark-project-head')`);
		await sleep(800);
		await click('Switch project', `[...document.querySelectorAll('.ritemark-menu-item')].find(row => row.getAttribute('aria-label') === 'Switch project')`);
		await sleep(1200);
		return async () => {
			await key('Escape', 0, 'Escape');
			await sleep(300);
			await key('Escape', 0, 'Escape');
		};
	}],
	// [scene, the place's name]: the Agents place is called Toolbox from Sprint 186 (PR 6); its scene keeps its file name
	...[['tasks', 'Tasks'], ['browser', 'Browser'], ['transcribe', 'Transcribe'], ['agents', 'Toolbox']].map(([scene, name]) => [scene, async () => {
		await place(name);
		return backToBase;
	}]),
	['settings-foot', async () => {
		await key('Comma', MOD, ',');
		// Ritemark Settings since Sprint 147 is one page of sections (settingsSections.ts): Advanced holds what the old
		// page's foot held, More tools with All settings (I60). The page is found by its own marker, not by its words:
		// its root's data-editor-type, the sections' data-settings-section, the rows' data-settings-row
		const settings = '#root[data-editor-type="settings"] [data-settings-section="advanced"]';
		let opened = false;
		for (let wait = 0; wait < 30 && !opened; wait++) {
			await sleep(500);
			// Radix Tabs chooses a section on the trigger's mouse down
			opened = await inWebviewWith(settings, `(() => { const tab = doc.querySelector('[data-settings-section="advanced"]'); if (tab.getAttribute('data-state') !== 'active') { tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); } return tab.getAttribute('data-state') === 'active'; })()`) === true;
		}
		if (!opened) {
			throw new Error('Ritemark Settings did not open on Advanced (no [data-settings-section="advanced"] became active)');
		}
		// Wait for the section to be drawn whole, its parts' answers in (no waiting mark, nothing "Checking"), so its height
		// is the same in every run
		let settled = false;
		for (let wait = 0; wait < 30 && !settled; wait++) {
			await sleep(500);
			settled = await inWebviewWith(settings, `!!doc.querySelector('[data-settings-row="I60"]') && !doc.querySelector('[data-waiting]') && !doc.body.innerText.includes('Checking')`) === true;
		}
		if (!settled) {
			throw new Error('Ritemark Settings did not settle (Advanced drawn with More tools, nothing waiting or "Checking")');
		}
		const centre = await evaluate(`(() => { const r = document.querySelector('.part.editor .editor-container').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
		for (let i = 0; i < 12; i++) {
			await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: centre[0], y: centre[1], deltaX: 0, deltaY: 2000 });
			await sleep(100);
		}
		await sleep(800);
		const inView = await inWebviewWith(settings, `(() => { const r = doc.querySelector('[data-settings-row="I60"]')?.getBoundingClientRect(); return !!r && r.bottom <= doc.defaultView.innerHeight && r.top >= 0; })()`);
		if (!inView) {
			throw new Error('More tools (All settings) is not in view after scrolling Ritemark Settings ▸ Advanced to its foot');
		}
		return closeFrontTab;
	}],
	['share-question', async () => {
		await command('Ritemark Browser: New Browser Tab');
		await sleep(1500);
		await click('the address', `[...document.querySelectorAll('.part.editor .editor-group-container.active .browser-url-display, .part.editor .editor-group-container.active .browser-url-input')].find(element => element.getBoundingClientRect().width)`);
		await sleep(500);
		// VS Code 1.117 focused an input; from 1.142 a click on the address opens a picker (a quick input) with the
		// address selected, and typing replaces it
		const focused = await evaluate(`(() => { const active = document.activeElement; return !!active && (active.classList.contains('browser-url-input') || active.classList.contains('browser-url-display') || !!active.closest('.quick-input-widget')); })()`);
		if (!focused) {
			throw new Error('the browser\'s address did not take the keyboard');
		}
		await type(pageUrl);
		await key('Enter', 0, 'Enter');
		await sleep(4000);
		return closeFrontTab;
	}],
	['many-tabs', async () => {
		// Open the folders, so there are enough documents to fold the row
		for (let folder; (folder = await evaluate(`[...document.querySelectorAll('.part.sidebar .explorer-folders-view .monaco-list-row[aria-expanded="false"]')].map(row => (row.getAttribute('aria-label') || '').split(',')[0])[0] || null`));) {
			await click(`the folder ${folder}`, byLabel('.part.sidebar .explorer-folders-view .monaco-list-row', folder));
			await sleep(600);
		}
		const all = await evaluate(DOCUMENTS);
		for (const label of all.slice(0, 12)) {
			await openDocument(label);
		}
		await openDocument(documents[0]);
		return async () => {
			await command('View: Close Other Editors in Group');
			await command('Collapse Folders in Explorer');
		};
	}],
];

mkdirSync(out, { recursive: true });
mkdirSync(join(joinsRoot, 'joins'), { recursive: true });
await command('Notifications: Clear All Notifications'); // a fresh profile's notices would cover the corner
await openDocument(documents[0]);
for (const themeName of ['Ritemark Light', 'Ritemark Dark']) {
	await theme(themeName);
	const prefix = themeName === 'Ritemark Light' ? 'light' : 'dark';
	for (const [scene, setUp] of SCENES) {
		const restore = await setUp();
		await sleep(1500);
		await capture(`${prefix}-${scene}`);
		await checkJoins(`${prefix}-${scene}`);
		if (restore) {
			await restore();
			await sleep(1200);
		}
	}
}
// Leaving the window in Light is a courtesy; a failure here must not cost the comparison of what was captured
try {
	await theme('Ritemark Light');
} catch (error) {
	console.warn(`could not switch back to Ritemark Light: ${error.message}`);
}
await send('Emulation.clearDeviceMetricsOverride');
pageServer.close();

let differing = 0;
if (baseline) {
	const rows = [];
	for (const themeName of ['light', 'dark']) {
		for (const [scene] of SCENES) {
			const name = `${themeName}-${scene}`;
			const releaseImage = releaseImages ? join(releaseImages, `${name}.png`) : null;
			const before = releaseImage && existsSync(releaseImage) ? releaseImage : join(baseline, `${name}.png`);
			const now = readFileSync(join(out, `${name}.png`)).toString('base64');
			if (!existsSync(before)) {
				console.log(`MISSING  ${name}: not in the baseline`);
				differing++;
				rows.push({ name, missing: true, now });
				continue;
			}
			const then = readFileSync(before).toString('base64');
			// Compare in the page: decode both, count the pixels that differ, draw them in red over a faint copy
			const result = await evaluate(`(async () => {
				const load = data => { const binary = atob(data); const bytes = new Uint8Array(binary.length); for (let i = 0; i < binary.length; i++) { bytes[i] = binary.charCodeAt(i); } return createImageBitmap(new Blob([bytes], { type: 'image/png' })); };
				const [a, b] = await Promise.all([load(${JSON.stringify(then)}), load(${JSON.stringify(now)})]);
				if (a.width !== b.width || a.height !== b.height) { return { size: [a.width, a.height, b.width, b.height] }; }
				const pixels = image => { const canvas = new OffscreenCanvas(image.width, image.height); const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); return context.getImageData(0, 0, image.width, image.height); };
				const pa = pixels(a), pb = pixels(b);
				const diff = new OffscreenCanvas(a.width, a.height); const context = diff.getContext('2d'); const image = context.createImageData(a.width, a.height);
				let changed = 0;
				for (let i = 0; i < pa.data.length; i += 4) {
					const delta = Math.abs(pa.data[i] - pb.data[i]) + Math.abs(pa.data[i + 1] - pb.data[i + 1]) + Math.abs(pa.data[i + 2] - pb.data[i + 2]);
					if (delta > 24) { changed++; image.data.set([220, 38, 38, 255], i); } else { const grey = (pb.data[i] + pb.data[i + 1] + pb.data[i + 2]) / 3; image.data.set([grey, grey, grey, 40], i); }
				}
				context.putImageData(image, 0, 0);
				const blob = await diff.convertToBlob({ type: 'image/png' });
				const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = ''; for (let i = 0; i < bytes.length; i += 32768) { binary += String.fromCharCode(...bytes.subarray(i, i + 32768)); }
				return { share: changed / (pa.data.length / 4), diff: btoa(binary) };
			})()`);
			if (result.size) {
				console.log(`SIZE     ${name}: baseline ${result.size[0]}x${result.size[1]}, now ${result.size[2]}x${result.size[3]}`);
				differing++;
				rows.push({ name, missing: true, now });
				continue;
			}
			const percent = Math.round(result.share * 10000) / 100;
			const differs = percent > 0.5;
			differing += differs ? 1 : 0;
			console.log(`${differs ? 'DIFFERS' : 'SAME   '}  ${name}: ${percent}% of pixels changed${before === releaseImage ? ' (release image)' : ''}`);
			rows.push({ name, percent, then, now, diff: result.diff });
		}
	}
	const image = data => `<img src="data:image/png;base64,${data}">`;
	writeFileSync(join(out, 'compare.html'), `<!doctype html><meta charset="utf-8"><title>Frame screenshots compared</title>
<style>body{font:14px/1.4 -apple-system,'Segoe UI',sans-serif;margin:24px;background:#F1F5F9;color:#1E1B4B}h2{font-size:15px;margin:24px 0 8px}div{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}img{width:100%;border:1px solid #E2E8F0;background:#fff}span{color:#617187}</style>
<h1>Frame screenshots: baseline, now, difference</h1>
${rows.map(row => `<h2>${row.name} <span>${row.missing ? 'not in the baseline' : `${row.percent}% changed`}</span></h2><div>${row.missing ? `<p></p>${image(row.now)}<p></p>` : image(row.then) + image(row.now) + image(row.diff)}</div>`).join('\n')}`);
	console.log(`\n${differing} of ${rows.length} scenes differ; written ${join(out, 'compare.html')}`);
}

const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
writeFileSync(join(joinsRoot, 'joins.html'), `<!doctype html><meta charset="utf-8"><title>Frame joins at 4×</title>
<style>body{font:14px/1.4 -apple-system,'Segoe UI',sans-serif;margin:24px;background:#F1F5F9;color:#1E1B4B}h2{font-size:15px;margin:24px 0 8px}.fail{color:#B91C1C}.ok{color:#617187}div{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}figure{margin:0}img{image-rendering:pixelated;border:1px solid #E2E8F0}figcaption{color:#617187;font-size:12px}</style>
<h1>Frame joins at 4×</h1>
${joinRows.map(row => `<h2>${row.name} <span class="${row.notes.length ? 'fail' : 'ok'}">${row.notes.length ? 'FAIL' : row.checked ? 'ok' : 'nothing to check'}</span></h2>${row.notes.map(note => `<p class="fail">${escapeHtml(note)}</p>`).join('')}<div>${row.images.map(file => `<figure><img src="joins/${file}" onload="this.style.width = this.naturalWidth * 4 / ${row.dpr} + 'px'"><figcaption>${file}</figcaption></figure>`).join('')}</div>`).join('\n')}`);
console.log(`${joinFailures} of ${joinRows.length} scenes have a broken join or could not be checked; written ${join(joinsRoot, 'joins.html')}`);

socket.close();
process.exit(differing + joinFailures);
