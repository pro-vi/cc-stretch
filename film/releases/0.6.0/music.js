// The 0.6.0 film's score, written for it: in F major, at the beat the cut is laid out on, which it
// reads from window.CUT.beat. A marimba, a bass, a kick, a snap, a shaker and a pad, built here, play
// with the bells, room and Clawd's sounds of instruments.js. No click or key in the film has a sound
// of its own: each lands on a beat and is a marimba note of the score. A click or a typed letter
// that opens a phrase plays its bar's chord upward under a bell, one that closes a phrase plays it
// downward, alt+↓ and alt+↑ are two notes at once, and the eight clicks on the style toolbar are the
// tune of their bars, a note to a click, which leads to the next card's chord. "Before" on that card
// and release 0.5.6's table get one note three times, fading; "Now" and release 0.6.0's table get the
// rising chord, and on the bar after its click each table gets a verdict in the chiptune voice of
// Clawd's chirp, two falling notes or two rising. The opening climbs in sixteenths while the long
// reply is written and stops on a low fifth as the camera pulls back; the short reply unfolds on a
// rising chord and folds on a falling one. Each of the launch post's two counts climbs four
// sixteenths to the note it lands on, each of its comments arrives on a note, and the list's three
// lines get a note each. The end card holds the home chord under a bell for each word the tagline
// gains, the boing as Clawd is let go, and its chirp.
// The groove comes in four levels (groove, below), and the film rises through them twice. The
// refresher starts at level 2 and reaches level 3 at its second click; "You liked it" is the first
// peak, at level 4; "And you asked for more" is a bar's breath at level 1. The keyboard starts again
// at level 2 and reaches level 3 as its phrase opens, the desktop app and the style toolbar keep
// that, the card on this release's change drops to level 1, the tables are the second peak, at level
// 4, and the list winds down at level 1 to the end card's held chord. The film's loudness follows the
// same two rises (LEVELS, below).
// window.renderMusic({ total, boings, named }) resolves a 16-bit stereo WAV as base64; named holds the
// cues the cut's scenes carry, in the film's seconds.
window.renderMusic = ({ total, boings = [], named }) => window.playFilm(total, ({ ctx, out, bus, hz, noise, bell, boing, chirp, square }) => {
	const BEAT = window.CUT.beat, BAR = 4 * BEAT, STEP = BEAT / 4;
	const wood = bus(0.8, 0.3), low = bus(1, 0), kit = bus(0.8, 0.12), air = bus(0.7, 0.6);

	// --- the instruments -----------------------------------------------------------------------------
	/** One oscillator from `at`: up to `vel` in `attack` seconds, then dying away to nothing by `len`. */
	function struck(out, type, freq, at, vel, attack, len) {
		const o = ctx.createOscillator(), g = ctx.createGain();
		o.type = type; o.frequency.value = freq;
		g.gain.setValueAtTime(0, at);
		g.gain.linearRampToValueAtTime(vel, at + attack);
		g.gain.exponentialRampToValueAtTime(0.0001, at + len);
		o.connect(g).connect(out);
		o.start(at); o.stop(at + len + 0.05);
	}
	/** One oscillator sustained for `len` seconds: up to `vel`, down to three fifths of it, and let go at the end. */
	function sustained(out, type, freq, at, vel, len) {
		const o = ctx.createOscillator(), g = ctx.createGain();
		o.type = type; o.frequency.value = freq;
		g.gain.setValueAtTime(0, at);
		g.gain.linearRampToValueAtTime(vel, at + 0.008);
		g.gain.setTargetAtTime(vel * 0.6, at + 0.008, 0.08);
		g.gain.setTargetAtTime(0, at + len, 0.04);
		o.connect(g).connect(out);
		o.start(at); o.stop(at + len + 0.3);
	}
	/** A burst of noise through one filter. */
	function burst(out, at, len, decay, type, freq, vel, q = 1) {
		const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
		s.buffer = noise(len, decay); f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = vel;
		s.connect(f).connect(g).connect(out); s.start(at);
	}
	/** A marimba bar: its note, the octave over it, and for a moment the overtone two octaves up. Struck `hard`, the mallet's knock sounds too. */
	function marimba(at, midi, vel, hard = false) {
		struck(wood, 'sine', hz(midi), at, vel, 0.003, 0.7);
		struck(wood, 'sine', hz(midi) * 2, at, vel * 0.3, 0.003, 0.4);
		struck(wood, 'sine', hz(midi) * 4, at, vel * (hard ? 0.5 : 0.3), 0.002, 0.12);
		if (hard) burst(wood, at, 0.03, 0.005, 'bandpass', 1800, vel * 1.2);
	}
	/** A bass note: a sine, a triangle on it, and a sine an octave up, which small speakers still play. */
	function bass(at, midi, len, vel = 0.05) {
		sustained(low, 'sine', hz(midi), at, vel, len);
		sustained(low, 'triangle', hz(midi), at, vel * 0.5, len);
		sustained(low, 'sine', hz(midi + 12), at, vel * 0.5, len);
	}
	function kick(at, vel = 0.11) {
		const o = ctx.createOscillator(), g = ctx.createGain();
		o.frequency.setValueAtTime(115, at);
		o.frequency.exponentialRampToValueAtTime(46, at + 0.1);
		g.gain.setValueAtTime(0, at);
		g.gain.linearRampToValueAtTime(vel, at + 0.004);
		g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
		o.connect(g).connect(low);
		o.start(at); o.stop(at + 0.32);
	}
	const snap = (at, vel = 0.085) => { burst(kit, at, 0.12, 0.02, 'bandpass', 2100, vel, 1.4); burst(kit, at + 0.011, 0.12, 0.025, 'bandpass', 1700, vel * 0.8, 1.2); };
	const shake = (at, vel) => burst(kit, at, 0.06, 0.012, 'highpass', 6500, vel);
	/** A chord on the pad for `len` seconds, each note two saws a few cents apart; it fades in and out, so one chord runs into the next. */
	function pad(at, len, notes, vel = 0.03) {
		const f = ctx.createBiquadFilter(), g = ctx.createGain();
		f.type = 'lowpass'; f.frequency.value = 1100; f.Q.value = 0.4;
		g.gain.setValueAtTime(0, at);
		g.gain.linearRampToValueAtTime(vel, at + 0.3);
		g.gain.setValueAtTime(vel, at + len);
		g.gain.linearRampToValueAtTime(0, at + len + 0.45);
		g.connect(f).connect(air);
		for (const m of notes) for (const detune of [-6, 6]) {
			const o = ctx.createOscillator(), soft = ctx.createGain();
			o.type = 'sawtooth'; o.frequency.value = hz(m); o.detune.value = detune; soft.gain.value = 0.25;
			o.connect(soft).connect(g); o.start(at); o.stop(at + len + 0.5);
		}
	}

	// --- the chords ----------------------------------------------------------------------------------
	// Each as the pad's notes, the bass's root, and the marimba's four, low to high.
	const F = { pad: [53, 57, 60, 67], root: 41, tones: [65, 69, 72, 77] };
	const Am = { pad: [52, 57, 60, 67], root: 45, tones: [64, 69, 72, 76] };
	const Bb = { pad: [53, 58, 62, 69], root: 46, tones: [65, 70, 74, 77] };
	const C = { pad: [55, 60, 64, 67], root: 48, tones: [67, 72, 76, 79] };
	const Dm = { pad: [53, 57, 60, 65], root: 50, tones: [65, 69, 74, 77] };
	const Gm = { pad: [55, 58, 62, 65], root: 43, tones: [67, 70, 74, 77] };
	const Csus = { pad: [55, 58, 60, 65], root: 48, tones: [67, 70, 72, 77] };
	const C7 = { pad: [55, 58, 60, 64], root: 48, tones: [72, 76, 79, 82] };

	// --- the groove ----------------------------------------------------------------------------------
	const [first] = named.first, [opening] = named.opening, [writes, written] = named.written, [arrives] = named.arrives, [unfold] = named.unfold, [fold] = named.fold, [pickup] = named.pickup, [reply] = named.reply;
	const [liked] = named.liked, [more] = named.more, [keyboard] = named.keyboard, [desktop] = named.desktop, [styles] = named.styles;
	const [card] = named.card, [tables] = named.tables, [also] = named.also, [end] = named.end;
	// The clicks, keys and arrivals that play a figure of their own: the marimba's riff rests for the
	// beat each takes, for the second beat of the desktop app's slower figure, for the beat before
	// each of the post's counts lands, and from the style toolbar's first click to the end of its bars.
	const figures = [...named.open, ...named.shut, ...named.label, ...named.point, ...named.asTyped, ...named.drawn, ...named.wrong, ...named.right, ...named.pressed, ...named.typed, ...named.untyped,
		...named.counted, ...named.counted.map((t) => t - BEAT), ...named.said, ...named.listed, ...named.looks, ...named.linked, ...named.linked.map((t) => t + BEAT),
		named.looks.at(-1) + BEAT, liked, more, card];
	const isTaken = (t) => figures.some((from) => t > from - 0.01 && t < from + BEAT - 0.01);
	// The marimba's riff over a bar: the beat each note falls on, and which of the chord's four it is.
	const RIFF = [[0, 0], [1, 2], [1.5, 1], [2.5, 3], [3, 2]];
	/**
	 * `beats` beats of the groove under a chord, from `at`, as full as `level` says. At 1: the pad; the
	 * bass on the first beat, before the third, and on the fourth the chord's fifth, a fourth below the
	 * root; the shaker's eighths; and the marimba's riff, which rests on the beats in `figures`. 2 adds
	 * a kick on the first beat, 3 a snap on the third and a softer kick after it, and 4 the shaker's
	 * sixteenths between its eighths and the riff again an octave up, softly.
	 */
	function groove(at, chord, { beats, level }) {
		pad(at, beats * BEAT, chord.pad);
		for (const [beat, midi, len] of [[0, chord.root, 1.3], [1.5, chord.root, 0.4], [3, chord.root - 5, 0.8]]) {
			if (beat < beats) bass(at + beat * BEAT, midi, Math.min(len, beats - beat) * BEAT);
		}
		for (let eighth = 0; eighth < beats * 2; eighth++) shake(at + (eighth * BEAT) / 2, eighth % 2 ? 0.034 : 0.018);
		if (level >= 2) kick(at);
		if (level >= 3) {
			if (beats > 2) snap(at + 2 * BEAT);
			if (beats > 2.5) kick(at + 2.5 * BEAT, 0.07);
		}
		if (level >= 4) for (let sixteenth = 1; sixteenth < beats * 4; sixteenth += 2) shake(at + sixteenth * STEP, 0.014);
		RIFF.forEach(([beat, tone], i) => {
			if (beat >= beats || isTaken(at + beat * BEAT)) return;
			marimba(at + beat * BEAT, chord.tones[tone], i === 0 ? 0.1 : 0.082);
			if (level >= 4) marimba(at + beat * BEAT, chord.tones[tone] + 12, 0.03);
		});
	}
	/**
	 * Plays chords one after another from `from`, each for a bar unless it gives its beats, at the
	 * groove's level 3 unless `level` gives another, for them all or as a list for each in turn, and
	 * returns the chord that sounds at a time.
	 */
	function section(from, parts, level = 3) {
		const spans = [];
		let at = from;
		for (const [i, part] of parts.entries()) {
			const [chord, beats = 4] = Array.isArray(part) ? part : [part];
			groove(at, chord, { beats, level: Array.isArray(level) ? level[i] : level });
			spans.push([at, chord]);
			at += beats * BEAT;
		}
		return (t) => spans.findLast(([start]) => start <= t + 0.01)[1];
	}
	/** A click that opens something: the chord's four notes upward, `gap` apart (a sixteenth unless given), and a bell over the last. */
	const rise = (at, { tones }, gap = STEP) => { tones.forEach((midi, i) => marimba(at + i * gap, midi, 0.12 + 0.01 * i, i === 0)); bell(at + 3 * gap, tones[3] + 12, 0.05); };
	/** A click that closes something: the four notes downward. */
	const fall = (at, { tones }) => [...tones].reverse().forEach((midi, i) => marimba(at + i * STEP, midi, 0.15 - 0.01 * i, i === 0));
	/** What falls short: one note three times, fading. */
	const flat = (at, { tones }) => [0.14, 0.09, 0.055].forEach((vel, i) => marimba(at + i * STEP, tones[1], vel, i === 0));
	/** A chord held from `at` until `until`: the pad, and the bass on the chord's root, or on `low`, let go a tenth of a second early. */
	const held = (at, until, chord, padVel, bassVel, low = chord.root) => { pad(at, until - at, chord.pad, padVel); bass(at, low, until - at - 0.1, bassVel); };
	/** A card's arrival: its chord struck from the bottom up, with a bell at the top. */
	function strum(at, { tones }, vel = 1) {
		tones.forEach((midi, i) => marimba(at + i * 0.035, midi, 0.12 * vel, i === 0));
		bell(at + 0.14, tones[3] + 12, 0.055 * vel);
	}

	// --- the film ------------------------------------------------------------------------------------
	// How loud each part is, in decibels against "You liked it", the first peak: set after the
	// compressor, so the differences hold, and reached over the third of a second before the part
	// begins. The film starts at START, which the first card, the opening and the refresher's first
	// three bars keep; the opening swells by its own notes.
	const START = -2.5, LEVELS = [[reply + 3 * BAR, -1.5], [liked, 0], [more, -3], [keyboard, -2.5], [keyboard + 2 * BAR, -1.5], [desktop, -1], [styles, -0.5],
		[card, -3], [tables, 0.5], [also, -2], [end, -1]];
	const full = out.gain.value, gainAt = (decibels) => full * 10 ** (decibels / 20);
	out.gain.setValueAtTime(gainAt(START), 0);
	LEVELS.reduce((from, [at, decibels]) => {
		out.gain.setValueAtTime(from, at - 0.3);
		out.gain.linearRampToValueAtTime(gainAt(decibels), at);
		return gainAt(decibels);
	}, gainAt(START));

	// "First, a refresher": the home chord, struck once.
	pad(first, opening - first, F.pad, 0.03);
	strum(first + BEAT, F, 0.8);

	// The opening: sixteenths that climb and swell while the long reply is written, an octave higher for
	// the last eight, and stop on a low fifth as the camera pulls back to all of it.
	pad(opening, written - opening, Dm.pad, 0.028);
	const RUN = [62, 65, 69, 72, 74, 72, 69, 65], run = Math.round((written - writes) / STEP);
	for (let i = 0; i < run; i++) {
		marimba(writes + i * STEP, RUN[i % 8] + (i >= run - 8 ? 12 : 0), 0.05 + 0.0045 * i);
		if (i % 2 === 0) shake(writes + i * STEP, 0.012 + 0.001 * i);
	}
	held(written, arrives, Csus, 0.042, 0.07, 36);
	marimba(written, 48, 0.15, true);
	marimba(written, 55, 0.12);
	marimba(written + 2 * BEAT, 60, 0.07);
	// The short reply beside it: two bells and a note. It unfolds on a rising chord, which two notes
	// carry on up, and folds on a falling one. Then four up a chord that wants the home one, into the
	// groove.
	held(arrives, unfold, Bb, 0.038, 0.05);
	bell(arrives, 81, 0.055);
	bell(arrives + BEAT / 2, 86, 0.05);
	marimba(arrives + BEAT, 70, 0.075);
	held(unfold, fold, Gm, 0.038, 0.05);
	rise(unfold, Gm);
	[79, 82].forEach((midi, i) => marimba(unfold + (2 + i) * BEAT, midi, 0.07));
	held(fold, pickup, Csus, 0.036, 0.05);
	fall(fold, Csus);
	held(pickup, reply, C7, 0.036, 0.05);
	C7.tones.forEach((midi, i) => { marimba(pickup + (i * BEAT) / 2, midi, 0.09 + 0.02 * i); shake(pickup + (i * BEAT) / 2, 0.03); });
	snap(pickup + BEAT);

	// The reply and its three clicks, eight bars: level 2 until the second click, at the fourth bar,
	// brings level 3.
	const verse = section(reply, [F, Am, Bb, C, Dm, Am, Bb, Csus], [2, 2, 2, 3, 3, 3, 3, 3]);
	for (const t of named.open) rise(t, verse(t));
	for (const t of named.shut) fall(t, verse(t));

	// "You liked it", five bars from the home chord at level 4. Each of the post's
	// counts runs up through the beat before it lands (the cut's count does the same): four sixteenths
	// that climb to its note. Each comment arrives on a note of its bar's chord, the second from the
	// bottom on a beat and the top one on a half beat, as an answer to the note before; a bell rings
	// over the first. Then "And you asked for more", a bar's breath at level 1 on the chord that turns
	// away from home.
	const crowd = section(liked, [F, C, Dm, Bb, [Csus, 2], [C, 2]], 4);
	strum(liked, F);
	const CLIMBS = [[60, 62, 65, 67, 72], [65, 67, 69, 72, 77]];
	named.counted.forEach((t, i) => CLIMBS[i].forEach((midi, step) => marimba(t - BEAT + step * STEP, midi, step < 4 ? 0.05 + 0.014 * step : 0.15, step === 4)));
	const onBeat = (t) => Math.abs((t - liked) / BEAT - Math.round((t - liked) / BEAT)) < 0.01;
	for (const t of named.said) marimba(t, crowd(t).tones[onBeat(t) ? 1 : 3], 0.14, true);
	bell(named.said[0], crowd(named.said[0]).tones[3] + 12, 0.05);
	section(more, [Dm], 1);
	strum(more, Dm);

	// The keyboard, five bars, and the desktop app, three, on the refresher's eight chords: level 2
	// again until the phrase opens, at the third bar. alt+↓ and alt+↑ are two notes at once, the
	// letter typed after the first opens its phrase as a click does, and the one after the second
	// closes it.
	const typing = section(keyboard, [F, Am, Bb, C, Dm], [2, 2, 3, 3, 3]);
	for (const t of named.pressed) { marimba(t, typing(t).tones[1], 0.14, true); marimba(t, typing(t).tones[3], 0.12); }
	for (const t of named.typed) rise(t, typing(t));
	for (const t of named.untyped) fall(t, typing(t));

	// In the desktop app a click on a link opens its phrase as a click in the terminal does, in steps
	// over about a second: the figure rises in eighths there, so its last note comes about as the
	// last words do.
	const linking = section(desktop, [Am, Bb, Csus]);
	for (const t of named.linked) rise(t, linking(t), 2 * STEP);

	// The style toolbar, three bars that lead home: the riff plays until the first click, and from
	// there the clicks are the tune, a note each.
	const TUNE = [74, 77, 79, 82, 81, 79, 77, 76];
	section(styles, [Dm, Gm, [Csus, 2], [C, 2]]);
	named.looks.forEach((t, i) => marimba(t, TUNE[i], 0.17, true));

	// The card on this release's first change, on the home chord the tune led to, at level 1; "Before"
	// is flat and "Now" rising.
	const bridge = section(card, [F, Dm, [Gm, 2], [Csus, 2]], 1);
	strum(card, F);
	for (const t of named.label) flat(t, bridge(t));
	for (const t of named.point) rise(t, bridge(t));

	// The tables, three bars at level 4: release 0.5.6's click flat, release 0.6.0's rising. On the
	// bar after each, its verdict in the chiptune voice of Clawd's chirp: for the cross two notes, low
	// for that voice, that fall a tritone onto the chord's root; for the tick the chirp's interval, a
	// rising fifth, from the root.
	const chorus = section(tables, [F, Am, [Bb, 2], [C, 2]], 4);
	for (const t of named.asTyped) flat(t, chorus(t));
	for (const t of named.drawn) rise(t, chorus(t));
	for (const t of named.wrong) { const { root } = chorus(t); square(t, root + 18, 0.09, 0.045); square(t + 0.11, root + 12, 0.24, 0.045); }
	for (const t of named.right) { const { root } = chorus(t); square(t, root + 24, 0.08, 0.04); square(t + 0.12, root + 31, 0.14, 0.04); }

	// More of what changed, two bars at level 1: a note up the chord for each line, for up to five.
	section(also, [Dm, [Csus, 2], [C, 2]], 1);
	named.listed.forEach((t, i) => marimba(t, [69, 74, 77, 81, 86][i], 0.13, true));

	// The end card: the home chord held under its bass and a kick, the click on the tagline, a bell up
	// the scale for each word the tagline gains, which the cut has half open on eighth notes, Clawd's
	// boing and chirp, and the home note once more.
	pad(end, total - end, F.pad, 0.036);
	bass(end, F.root, 3 * BEAT, 0.055);
	kick(end, 0.1);
	strum(end, F, 0.9);
	for (const t of named.tagline) marimba(t, 81, 0.15, true);
	const SCALE = [72, 74, 77, 79, 81, 84, 86, 89];
	[...named.pops].sort((a, b) => a - b).forEach((t, i) => bell(t, SCALE[i % SCALE.length], 0.055));
	for (const t of boings) boing(t);
	for (const t of named.chirp) chirp(t);
	const last = end + 2 * BAR;
	marimba(last, 65, 0.1);
	marimba(last, 77, 0.1);
	bass(last, F.root, 2 * BEAT, 0.05);
});
