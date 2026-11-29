// Game controller test: fakes a Bluetooth gamepad on the TV page and plays with it.
// Run: PW=/path/to/playwright-core SHOTS=/tmp/shots node test/gamepad.js
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require(process.env.PW || 'playwright-core');
const SHOTS = process.env.SHOTS || path.join(__dirname, 'shots');
require('fs').mkdirSync(SHOTS, { recursive: true });
const PORT = 8198;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
function check(ok, msg) {
	console.log((ok ? 'PASS ' : 'FAIL ') + msg);
	if (!ok) failed++;
}

(async () => {
	const srv = spawn('node', [path.join(__dirname, '..', 'Server', 'server.js')], { env: Object.assign({}, process.env, { PORT: String(PORT) }) });
	await sleep(600);
	const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
	const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	const errors = [];
	tv.on('pageerror', e => errors.push(e.message));

	// a fake standard-mapping controller the test can press buttons on
	await tv.addInitScript(() => {
		const buttons = [];
		for (let i = 0; i < 17; i++) buttons.push({ pressed: false, value: 0 });
		window.fakePad = {
			index: 0, id: 'Fake Xbox Controller', connected: true, mapping: 'standard',
			axes: [0, 0, 0, 0], buttons: buttons, rumbles: 0,
			vibrationActuator: { playEffect: function () { window.fakePad.rumbles++; return Promise.resolve('complete'); } }
		};
		window.fakePadPlugged = false;
		navigator.getGamepads = function () { return [window.fakePadPlugged ? window.fakePad : null, null, null, null]; };
		window.press = function (i, down) { buttons[i].pressed = down; buttons[i].value = down ? 1 : 0; };
	});
	await tv.goto('http://localhost:' + PORT + '/');
	await sleep(1200);

	const noPad = await tv.evaluate(() => SU.G.players.filter(p => p).length);
	check(noPad === 0, 'no players before a controller is used');

	await tv.evaluate(() => { window.fakePadPlugged = true; });
	await sleep(200);
	const idle = await tv.evaluate(() => SU.G.players.filter(p => p).length);
	check(idle === 0, 'a connected controller does not join until a button is pressed');

	// press A: joins, but doesn't start the game on the same press
	await tv.evaluate(() => press(0, true));
	await sleep(200);
	let s = await tv.evaluate(() => { const p = SU.G.players[0]; return { mode: SU.G.mode, id: p && p.id, name: p && p.name }; });
	check(s.id === 'gp0' && s.mode === 'lobby', 'pressing A joins as player 1 and stays in the lobby (' + JSON.stringify(s) + ')');
	await tv.evaluate(() => press(0, false));
	await sleep(150);
	await tv.screenshot({ path: SHOTS + '/gp_lobby.png' });

	// START starts the game
	await tv.evaluate(() => press(9, true));
	await sleep(150);
	await tv.evaluate(() => press(9, false));
	await sleep(1800);
	s = await tv.evaluate(() => SU.G.mode + ' ' + SU.G.players[0].state);
	check(s === 'play alive', 'START begins the game (' + s + ')');

	// stick right moves
	const x0 = await tv.evaluate(() => SU.G.players[0].x);
	await tv.evaluate(() => { fakePad.axes[0] = 1; });
	await sleep(500);
	await tv.evaluate(() => { fakePad.axes[0] = 0; });
	const x1 = await tv.evaluate(() => SU.G.players[0].x);
	check(x1 > x0 + 40, 'stick right moves the player (' + Math.round(x0) + ' -> ' + Math.round(x1) + ')');

	// D-pad left moves back
	await tv.evaluate(() => press(14, true));
	await sleep(400);
	await tv.evaluate(() => press(14, false));
	const x2 = await tv.evaluate(() => SU.G.players[0].x);
	check(x2 < x1 - 30, 'D-pad left moves the player (' + Math.round(x1) + ' -> ' + Math.round(x2) + ')');

	// B blows a bubble
	const b0 = await tv.evaluate(() => SU.G.bubbles.length);
	await tv.evaluate(() => press(1, true));
	await sleep(100);
	await tv.evaluate(() => press(1, false));
	await sleep(50);
	const b1 = await tv.evaluate(() => SU.G.bubbles.length);
	check(b1 > b0, 'B blows a bubble (' + b0 + ' -> ' + b1 + ')');

	// A jumps
	await sleep(600);
	const y0 = await tv.evaluate(() => SU.G.players[0].y);
	await tv.evaluate(() => press(0, true));
	await sleep(200);
	const y1 = await tv.evaluate(() => SU.G.players[0].y);
	await tv.evaluate(() => press(0, false));
	check(y1 < y0 - 30, 'A jumps (' + Math.round(y0) + ' -> ' + Math.round(y1) + ')');

	// getting hit rumbles the controller
	await sleep(1500);
	await tv.evaluate(() => { const p = SU.G.players[0]; p.inv = 0; const e = SU.G.enemies[0]; e.spawnT = 0; e.state = 'walk'; e.x = p.x; e.y = p.y + p.h - e.h; });
	await sleep(300);
	const rumbles = await tv.evaluate(() => fakePad.rumbles);
	check(rumbles > 0, 'getting hit rumbles the controller (' + rumbles + ')');

	// switching the controller off marks the player away; back on reclaims the slot
	await tv.evaluate(() => { window.fakePadPlugged = false; });
	await sleep(200);
	const away = await tv.evaluate(() => SU.G.players[0].connected);
	check(away === false, 'turning the controller off marks the player as away');
	await tv.evaluate(() => { window.fakePadPlugged = true; press(1, true); });
	await sleep(200);
	await tv.evaluate(() => press(1, false));
	s = await tv.evaluate(() => SU.G.players.filter(p => p).length + ' ' + SU.G.players[0].connected);
	check(s === '1 true', 'turning it back on returns to the same player (' + s + ')');

	await tv.screenshot({ path: SHOTS + '/gp_play.png' });

	// the stick turned into arrow keys (some TVs do this): moves the controller's player
	await sleep(1500);
	await tv.evaluate(() => { SU.G.players[0].inv = 99; });
	const k0 = await tv.evaluate(() => SU.G.players[0].x);
	await tv.keyboard.down('ArrowRight');
	await sleep(400);
	await tv.keyboard.up('ArrowRight');
	const k1 = await tv.evaluate(() => SU.G.players[0].x);
	check(k1 > k0 + 30, 'arrow keys move the controller\'s player (' + Math.round(k0) + ' -> ' + Math.round(k1) + ')');
	await sleep(300);
	const k2 = await tv.evaluate(() => SU.G.players[0].x);
	await sleep(300);
	const k3 = await tv.evaluate(() => SU.G.players[0].x);
	check(Math.abs(k3 - k2) < 2, 'letting go of the arrow key stops the player');

	// a controller with no standard layout and its D-pad on a hat switch axis
	const tv2 = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	tv2.on('pageerror', e => errors.push(e.message));
	await tv2.addInitScript(() => {
		const buttons = [];
		for (let i = 0; i < 12; i++) buttons.push({ pressed: false, value: 0 });
		// axes 0-3 sticks, axis 4 a trigger resting at -1, axis 9 a hat switch (3.29 = untouched)
		window.fakePad = { index: 0, id: 'Generic USB Joystick', connected: true, mapping: '', axes: [0, 0, 0, 0, -1, 0, 0, 0, 0, 3.2857], buttons: buttons };
		navigator.getGamepads = function () { return [window.fakePad, null, null, null]; };
		window.press = function (i, down) { buttons[i].pressed = down; buttons[i].value = down ? 1 : 0; };
	});
	await tv2.goto('http://localhost:' + PORT + '/');
	await sleep(1000);
	await tv2.evaluate(() => press(0, true));
	await sleep(150);
	await tv2.evaluate(() => press(0, false));
	await sleep(150);
	await tv2.keyboard.press('Enter');
	await sleep(1800);
	check(await tv2.evaluate(() => SU.G.mode + ' ' + SU.G.players[0].state) === 'play alive', 'a non-standard controller joins and plays');
	await tv2.evaluate(() => { SU.G.players[0].inv = 99; });
	const h0 = await tv2.evaluate(() => SU.G.players[0].x);
	await tv2.evaluate(() => { fakePad.axes[9] = 0.7143; });
	await sleep(400);
	await tv2.evaluate(() => { fakePad.axes[9] = 3.2857; });
	const h1 = await tv2.evaluate(() => SU.G.players[0].x);
	check(h1 < h0 - 30, 'a hat switch D-pad moves left (' + Math.round(h0) + ' -> ' + Math.round(h1) + ')');
	await sleep(200);
	const h2 = await tv2.evaluate(() => SU.G.players[0].x);
	await sleep(300);
	const h3 = await tv2.evaluate(() => SU.G.players[0].x);
	check(Math.abs(h3 - h2) < 2, 'an untouched hat switch and a resting trigger do not move the player');
	await tv2.close();

	// Fire TV style: A arrives as Enter, the stick as arrow keys, the controller itself reports nothing for them
	const tv3 = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	tv3.on('pageerror', e => errors.push(e.message));
	await tv3.addInitScript(() => {
		const buttons = [];
		for (let i = 0; i < 17; i++) buttons.push({ pressed: false, value: 0 });
		window.fakePad = { index: 0, id: 'Xbox Wireless Controller', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: buttons };
		navigator.getGamepads = function () { return [window.fakePad, null, null, null]; };
	});
	await tv3.goto('http://localhost:' + PORT + '/');
	await sleep(1000);
	await tv3.keyboard.press('Enter');
	await sleep(300);
	const j3 = await tv3.evaluate(() => SU.G.mode + ' ' + SU.G.players.filter(p => p).length);
	check(j3 === 'lobby 1', 'A arriving as an Enter key joins the controller (' + j3 + ')');
	await tv3.keyboard.press('Enter');
	await sleep(1800);
	check(await tv3.evaluate(() => SU.G.mode) === 'play', 'pressing A (Enter) again starts the game');
	await tv3.evaluate(() => { SU.G.players[0].inv = 99; });
	const f0 = await tv3.evaluate(() => SU.G.players[0].x);
	await tv3.keyboard.down('ArrowRight');
	await sleep(400);
	await tv3.keyboard.up('ArrowRight');
	const f1 = await tv3.evaluate(() => SU.G.players[0].x);
	check(f1 > f0 + 30, 'the stick as arrow keys moves the player (' + Math.round(f0) + ' -> ' + Math.round(f1) + ')');
	await sleep(1200);
	const ey0 = await tv3.evaluate(() => SU.G.players[0].y);
	await tv3.keyboard.down('Enter');
	await sleep(250);
	const ey1 = await tv3.evaluate(() => SU.G.players[0].y);
	await tv3.keyboard.up('Enter');
	check(ey1 < ey0 - 20, "A as Enter jumps in the game (" + Math.round(ey0) + " -> " + Math.round(ey1) + ")");
	await tv3.close();

	// Silk style: the stick moves the browser's pointer and A clicks; the game reads those instead
	const tv5 = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	tv5.on('pageerror', e => errors.push(e.message));
	await tv5.addInitScript(() => {
		const buttons = [];
		for (let i = 0; i < 17; i++) buttons.push({ pressed: false, value: 0 });
		window.fakePad = { index: 0, id: 'Xbox Wireless Controller', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: buttons };
		navigator.getGamepads = function () { return [window.fakePad, null, null, null]; };
	});
	await tv5.goto('http://localhost:' + PORT + '/?firetv=1');
	await sleep(1000);
	await tv5.evaluate(() => { fakePad.buttons[1].pressed = true; });
	await sleep(150);
	await tv5.evaluate(() => { fakePad.buttons[1].pressed = false; });
	await sleep(200);
	await tv5.keyboard.press('Enter');
	await sleep(1800);
	check(await tv5.evaluate(() => SU.G.mode + ' ' + SU.FIRE_TV) === 'play true', 'Fire TV mode: B joins, A (Enter) starts');
	await tv5.evaluate(() => { SU.G.players[0].inv = 99; });
	await tv5.mouse.move(640, 300);
	await sleep(1200);
	const m0 = await tv5.evaluate(() => SU.G.players[0].x);
	for (let i = 0; i < 12; i++) {
		await tv5.mouse.move(640 + (i + 1) * 15, 300);
		await sleep(35);
	}
	const m1 = await tv5.evaluate(() => SU.G.players[0].x);
	check(m1 > m0 + 30, 'the pointer moving right moves the player right (' + Math.round(m0) + ' -> ' + Math.round(m1) + ')');
	await sleep(400);
	const m2 = await tv5.evaluate(() => SU.G.players[0].x);
	await sleep(300);
	const m3 = await tv5.evaluate(() => SU.G.players[0].x);
	check(Math.abs(m3 - m2) < 2, 'when the pointer stops, the player stops');
	for (let i = 0; i < 12; i++) {
		await tv5.mouse.move(820 - (i + 1) * 15, 300);
		await sleep(35);
	}
	const m4 = await tv5.evaluate(() => SU.G.players[0].x);
	check(m4 < m3 - 30, 'the pointer moving left moves the player left (' + Math.round(m3) + ' -> ' + Math.round(m4) + ')');
	await sleep(1000);
	const c0 = await tv5.evaluate(() => SU.G.players[0].y);
	await tv5.mouse.down();
	await sleep(250);
	const c1 = await tv5.evaluate(() => SU.G.players[0].y);
	await tv5.mouse.up();
	check(c1 < c0 - 20, 'a click (A in Silk) jumps (' + Math.round(c0) + ' -> ' + Math.round(c1) + ')');
	await tv5.close();

	// a button the game doesn't use (LB) still joins
	const tv4 = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	tv4.on('pageerror', e => errors.push(e.message));
	await tv4.addInitScript(() => {
		const buttons = [];
		for (let i = 0; i < 17; i++) buttons.push({ pressed: false, value: 0 });
		window.fakePad = { index: 0, id: 'Odd Pad', connected: true, mapping: '', axes: [0, 0], buttons: buttons };
		navigator.getGamepads = function () { return [window.fakePad, null, null, null]; };
	});
	await tv4.goto('http://localhost:' + PORT + '/');
	await sleep(1000);
	await tv4.evaluate(() => { fakePad.buttons[4].pressed = true; });
	await sleep(200);
	await tv4.evaluate(() => { fakePad.buttons[4].pressed = false; });
	await sleep(200);
	check(await tv4.evaluate(() => SU.G.players.filter(p => p).length) === 1, 'any button joins, even one the game does not use');
	await tv4.close();

	// the controller test page
	const ct = await browser.newPage({ viewport: { width: 1280, height: 720 } });
	ct.on('pageerror', e => errors.push('controllers.html: ' + e.message));
	await ct.addInitScript(() => {
		const buttons = [];
		for (let i = 0; i < 17; i++) buttons.push({ pressed: i === 0, value: i === 0 ? 1 : 0 });
		const pad = { index: 0, id: 'Xbox Wireless Controller', connected: true, mapping: 'standard', axes: [-0.9, 0.1, 0, 0], buttons: buttons };
		navigator.getGamepads = function () { return [pad, null, null, null]; };
	});
	await ct.goto('http://localhost:' + PORT + '/controllers.html');
	await sleep(500);
	await ct.keyboard.press('ArrowLeft');
	await sleep(200);
	const txt = await ct.evaluate(() => document.body.innerText);
	check(/Xbox Wireless Controller/.test(txt) && /Axis 0: -0\.90/.test(txt) && /down ArrowLeft/.test(txt), 'the controller test page shows the controller, its axes and keys');
	await ct.screenshot({ path: SHOTS + '/gp_testpage.png' });
	await ct.close();
	check(errors.length === 0, 'no page errors' + (errors.length ? ' (' + errors[0] + ')' : ''));

	await browser.close();
	srv.kill();
	console.log(failed ? failed + ' FAILED' : 'ALL PASS');
	process.exit(failed ? 1 : 0);
})();
