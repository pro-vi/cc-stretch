// The 0.6.0 film's score, written for it: in F major, at the beat the cut is laid out on, which it
// reads from window.CUT.beat. A marimba, a bass, a kick, a snap, a shaker and a pad, built here,
// play with the bells, room and Clawd's sounds of instruments.js. No click or key in the film has a
// sound of its own: each lands on a beat and is a marimba note of the score. A click or a typed
// letter that opens a phrase plays its bar's chord upward under a bell, one that closes a phrase
// plays it downward, alt+↓ and alt+↑ are two notes at once, and the eight clicks on the style
// toolbar are the tune of their bars, a note to a click.
// The sound changes with each part of the film's argument. The label-only reply has no chord under
// it that rests: the bass and the marimba tick on the chord that wants the home one, and the
// pointer's stop on each label is a higher note of it, struck hard. The 1967 page is held chords on
// the pad and bass, with a bell for each word Nelson's sentence gains. The labels come back over a
// held chord, and the groove enters as the reply takes their place: at level 1 there, level 2
// through the two clicks, level 3 under the keyboard and level 4, the film's loudest, under the
// style toolbar's tune. The desktop app drops to level 2 on the chord a fourth up, the card that
// says the idea is two held chords with no groove, and the end card holds the home chord under a
// note as the release's number lands, a bell for each word the tagline gains, the boing as Clawd
// is let go, and its chirp. The film's loudness follows the same rise and fall (LEVELS, below).
// window.renderMusic({ total, boings, named }) resolves a 16-bit stereo WAV as base64; named holds the
// cues the cut's scenes carry, in the film's seconds.
window.renderMusic = ({ total, boings = [], named }) => window.playFilm(total, ({ ctx, out, bus, hz, noise, bell, boing, chirp }) => {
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
	const [labels] = named.labels, [paper] = named.paper, [says] = named.says, [points] = named.points, [turned] = named.turned, [reply] = named.reply;
	const [keyboard] = named.keyboard, [styles] = named.styles, [desktop] = named.desktop, [idea] = named.idea, [depth] = named.depth, [end] = named.end;
	// The clicks, keys and arrivals that play a figure of their own: the marimba's riff rests for the
	// beat each takes, for the second beat of the desktop app's slower figure, and from the style
	// toolbar's first click to the end of its bars.
	const figures = [...named.open, ...named.shut, ...named.pressed, ...named.typed, ...named.untyped,
		...named.looks, ...named.linked, ...named.linked.map((t) => t + BEAT), named.looks.at(-1) + BEAT, turned];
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
	/** A chord held from `at` until `until`: the pad, and the bass on the chord's root, or on `low`, let go a tenth of a second early. */
	const held = (at, until, chord, padVel, bassVel, low = chord.root) => { pad(at, until - at, chord.pad, padVel); bass(at, low, until - at - 0.1, bassVel); };
	/** A card's arrival: its chord struck from the bottom up, with a bell at the top. */
	function strum(at, { tones }, vel = 1) {
		tones.forEach((midi, i) => marimba(at + i * 0.035, midi, 0.12 * vel, i === 0));
		bell(at + 0.14, tones[3] + 12, 0.055 * vel);
	}

	// --- the film ------------------------------------------------------------------------------------
	// How loud each part is, in decibels against the style toolbar, the loudest: set after the
	// compressor, so the differences hold, and reached over the third of a second before the part
	// begins. The film starts at START, which the label-only reply keeps.
	const START = -3, LEVELS = [[paper, -2.5], [turned, -2], [reply, -1.5], [keyboard, -1], [styles, 0], [desktop, -1.5], [idea, -3], [end, -1]];
	const full = out.gain.value, gainAt = (decibels) => full * 10 ** (decibels / 20);
	out.gain.setValueAtTime(gainAt(START), 0);
	LEVELS.reduce((from, [at, decibels]) => {
		out.gain.setValueAtTime(from, at - 0.3);
		out.gain.linearRampToValueAtTime(gainAt(decibels), at);
		return gainAt(decibels);
	}, gainAt(START));

	// The label-only reply, two bars that rest nowhere: the bass on the key's fifth on every beat, the
	// marimba ticking two notes of the chord that wants the home one in eighths under the shaker, and
	// for each label the pointer stops on, a higher note of that chord struck hard.
	for (let beat = 0; labels + beat * BEAT < paper - 0.01; beat++) bass(labels + beat * BEAT, C7.root, 0.5 * BEAT, 0.04);
	for (let eighth = 0; labels + (eighth * BEAT) / 2 < paper - 0.01; eighth++) {
		shake(labels + (eighth * BEAT) / 2, eighth % 2 ? 0.03 : 0.016);
		marimba(labels + (eighth * BEAT) / 2, C7.tones[eighth % 2], 0.05);
	}
	named.hovers.forEach((t, i) => marimba(t, [79, 82, 79, 84][i % 4], 0.13, true));

	// The 1967 page, three bars of held chords on the pad and bass (F, Dm, Bb, C): the home chord
	// struck as the page arrives, a bell as its line lands, and a bell up the scale for each word the
	// sentence gains.
	const SCALE = [72, 74, 77, 79, 81, 84, 86, 89];
	held(paper, paper + BAR, F, 0.04, 0.05);
	held(paper + BAR, paper + 2 * BAR, Dm, 0.04, 0.05);
	held(paper + 2 * BAR, paper + 2 * BAR + 2 * BEAT, Bb, 0.04, 0.05);
	held(paper + 2 * BAR + 2 * BEAT, points, C, 0.04, 0.05);
	strum(paper, F, 0.8);
	bell(says, 81, 0.05);
	[...named.grows].sort((a, b) => a - b).forEach((t, i) => bell(t, SCALE[i % SCALE.length], 0.05));

	// The labels again, held for two beats on the chord that wants the home one; then the reply takes
	// their place on the home chord, struck, and the groove enters under it at level 1.
	held(points, turned, Csus, 0.036, 0.05);
	section(turned, [[F, 2], Am], 1);
	strum(turned, F);

	// The reply and its two clicks, three bars at level 2: the click that opens a phrase rises, the
	// click that closes it falls.
	const verse = section(reply, [Bb, C, Dm], 2);
	for (const t of named.open) rise(t, verse(t));
	for (const t of named.shut) fall(t, verse(t));

	// The keyboard, four bars at level 3. alt+↓ and alt+↑ are two notes of the bar's chord at once, a
	// typed letter rises as the click that opens a phrase does, and the one that closes it falls.
	const typing = section(keyboard, [F, Am, Bb, C], 3);
	for (const t of named.pressed) { marimba(t, typing(t).tones[1], 0.14, true); marimba(t, typing(t).tones[3], 0.12); }
	for (const t of named.typed) rise(t, typing(t));
	for (const t of named.untyped) fall(t, typing(t));

	// The style toolbar, three bars at level 4 that lead away from home: the riff plays until the
	// first click, and from there the clicks are the tune, a note each.
	const TUNE = [74, 77, 79, 82, 81, 79, 77, 76];
	section(styles, [Dm, Gm, [Csus, 2], [C, 2]], 4);
	named.looks.forEach((t, i) => marimba(t, TUNE[i], 0.17, true));

	// The desktop app, three bars at level 2 from the chord a fourth up, where the tune did not lead:
	// each click rises at half the pace of a click in the terminal.
	const linking = section(desktop, [Bb, F, [Gm, 2], [Csus, 2]], 2);
	for (const t of named.linked) rise(t, linking(t), 2 * STEP);

	// The card that says the idea, two bars with no groove: two held chords, the first struck, and a
	// note under a bell as its second line lands.
	held(idea, idea + BAR, Bb, 0.04, 0.05);
	held(idea + BAR, end, Csus, 0.04, 0.05);
	strum(idea, Bb, 0.8);
	marimba(depth, 77, 0.1);
	bell(depth, 84, 0.05);

	// The end card: the home chord held under its bass and a kick, the home note under a bell as the
	// release's number lands, the click on the tagline a third above it, a bell up the scale for each
	// word the tagline gains, which the cut has half open on eighth notes, Clawd's boing and chirp, and
	// the home note once more.
	pad(end, total - end, F.pad, 0.036);
	bass(end, F.root, 3 * BEAT, 0.055);
	kick(end, 0.1);
	strum(end, F, 0.9);
	for (const t of named.version) { marimba(t, 77, 0.14, true); bell(t, 84, 0.045); }
	for (const t of named.tagline) marimba(t, 81, 0.15, true);
	[...named.pops].sort((a, b) => a - b).forEach((t, i) => bell(t, SCALE[i % SCALE.length], 0.055));
	for (const t of boings) boing(t);
	for (const t of named.chirp) chirp(t);
	const last = end + 2 * BAR;
	marimba(last, 65, 0.1);
	marimba(last, 77, 0.1);
	bass(last, F.root, 2 * BEAT, 0.05);
});
