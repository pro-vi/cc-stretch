// The 0.6.0 film: one idea, in the order the launch film argued its own. A reply whose phrases
// only name their topics, drawn by the film, with the pointer going from label to label. Ted
// Nelson's 1967 sentence on the launch film's page: at its shortest it already says something. The
// reply Claude wrote to the same question, in the labels' place, every phrase stating its point,
// and nobody clicking. Then that reply in use: a phrase opened with a click and closed again,
// phrases opened and closed from the keyboard, the style toolbar a user contributed, and the
// Claude desktop app, in pictures cut from a recording of its window. A card says the idea once
// more, and the end card gives the install command and the repo's address. What a release fixed is
// in the changelog and not here, and the release's number is shown once, small: it flies in beside
// the name on the end card.
// compose.mjs --release=0.6.0 loads it into release.html with take.mjs's take and the pictures.
(() => {
	const COPY = {
		short: 'Short is easy.',
		shortSmall: 'If a phrase is only a label, you still have to click everything.',
		// What the opening sets in place of each phrase of the take's reply, in reading order: a label of
		// the film's own writing, which names the phrase's topic and says nothing about it.
		labels: ['The schema.', 'The old server.', 'The new server.', 'Catching up.', 'The switch.', 'A requirement.'],
		// Ted Nelson's own example of stretchtext and where it stands, as the launch film gives them.
		year: '1967',
		who: 'Ted Nelson, Hypertext Note 8',
		nelson: ['Stretchtext is a form of writing.', 'Stretchtext, a kind of hypertext, is basically a form of writing closely related to other prose.'],
		nelsonNote: 'Ted Nelson’s own example, printed in 1970',
		says: 'At its shortest it already says something.',
		point: 'Every phrase should say its point before you click.',
		pointSmall: 'A real reply. Nobody has clicked anything.',
		open: 'Open only what you want to check.',
		openSmall: 'A click, and the phrase grows right where it is.',
		fold: 'Click « and it folds back.',
		keys: 'Or stay on the keyboard.',
		keysSmall: 'alt+↓ puts a letter on every phrase. Type one, and it opens.',
		keysShutSmall: 'alt+↑ puts a letter on every «. Type one, and it closes.',
		style: 'One of you built a style toolbar.',
		styleSmall: '/cc-stretch:style marks the phrases your way.',
		desktop: 'And it left the terminal.',
		desktopSmall: 'In the Claude desktop app a phrase now grows open in place, too.',
		answer: 'The answer before you click.',
		depth: 'The depth only where you do.',
		product: 'cc-stretch',
		version: '0.6.0',
		tagline: ['Short replies that stretch.', 'Short replies from Claude that stretch to the full answer.'],
		install: '/plugin install cc-stretch --marketplace pro-vi/cc-stretch',
		repo: 'github.com/pro-vi/cc-stretch',
		fine: 'Clawd belongs to Anthropic. Stretchtext belongs to Ted Nelson. The bugs are ours.',
	};

	// The score's beat, in seconds: a hundred to the minute, four to a bar. Every scene lasts a whole
	// number of beats, and every click lands on a beat, where music.js plays its note.
	const BEAT = 0.6;
	// How long a phrase takes to open or close in the terminal scenes: a beat, the four sixteenths
	// that the four notes of its rising or falling figure take (music.js), so more words arrive on
	// each note.
	const STRETCH = BEAT;
	/** From 0 to 1, fast at first and slowing onto 1: how far an arrival has come in. */
	const runUp = (k) => 1 - (1 - k) ** 3;
	/**
	 * How far in something is `t` seconds into its scene, when it arrives on the note at `at` and is
	 * all there `len` seconds later. It starts a fiftieth of a second before the note, so the note's own
	 * frame already shows it.
	 */
	const landed = (t, at, len = 0.2) => runUp(span(t, at - 0.02, at + len));

	// --- what the take holds ---------------------------------------------------------------------
	const rowText = (runs) => runs.reduce((out, run) => out.padEnd(run.col, ' ') + run.text, '');
	// The line that times a finished turn, such as "✻ Baked for 3s · done 4:12 PM" (see replyOf).
	const DONE = / · done /;
	/** The row of the last such line above row `before`, or -1. */
	const lastDone = (texts, before = texts.length) => texts.findLastIndex((text, i) => i < before && DONE.test(text));
	const textsOf = (frame) => (frame.texts ??= frame.rows.map(rowText));
	/**
	 * Blanks every row above the take's question: Claude Code's header, three rows as of Claude Code
	 * 2.1.333, which name the account's plan and the folder, and the command that opened the style
	 * toolbar, which the film shows in a scene of its own.
	 */
	function hideSetup(take) {
		for (const frame of take.frames) {
			const asked = frame.rows.findIndex((runs) => /^❯\s+[^\s/]/.test(rowText(runs)));
			for (let i = 0; i < asked; i++) frame.rows[i] = [];
		}
	}
	/**
	 * A frame's first question and the reply under it: the rows from the question to the reply's last
	 * filled row so far, and the row where the reply's own text begins. A command the take ran before
	 * it, which starts with a slash, is no question. As of Claude Code 2.1.333, which recorded the
	 * take, a finished turn ends with a line that times it
	 * (DONE), and while a reply is being written a spinner sits in the screen's last eight rows, above
	 * the prompt; the reply ends above whichever is there.
	 */
	function replyOf(frame) {
		if (frame.reply) return frame.reply;
		const texts = textsOf(frame);
		const from = texts.findIndex((text) => /^❯\s+[^\s/]/.test(text));
		const done = texts.findIndex((text, i) => i > from && DONE.test(text));
		let to = (done === -1 ? texts.length - 8 : done) - 1;
		while (to > from && texts[to].trim() === '') to--;
		const first = texts.findIndex((text, i) => i > from && i <= to && text.startsWith('⏺'));
		return (frame.reply = { from, first, rows: frame.rows.slice(from, to + 1) });
	}
	/** The take second at which the film shows the reply as it arrived: 0.3 s after its mark. */
	const arrivedAt = (take) => take.marks.replied.t + 0.3;
	/** The take's reply as it arrived, before any click. */
	const arrived = (take) => replyOf(frameAt(arrivedAt(take), take));
	/**
	 * A reply's closed phrases, each as its runs in reading order. Under the tinted highlight a closed
	 * phrase is the runs on one background colour, across rows; text on no colour ends it, and so does
	 * another colour.
	 */
	function phrasesOf(rows) {
		const phrases = [];
		let open = null;
		for (const runs of rows) {
			for (const run of runs) {
				if (run.bg) {
					if (open?.[0].bg === run.bg) open.push(run);
					else phrases.push((open = [run]));
				} else if (run.text.trim() !== '') open = null;
			}
		}
		return phrases;
	}

	// --- what this film draws beside the terminal ------------------------------------------------
	// A panel is rows cut from a screen, with the terminal's own margins, so a panel at the terminal's
	// scale and place covers the same rows exactly: the reply from the question's row on, or the
	// style toolbar's rows. The film has two, for the scenes that set one over the other. The page is
	// the launch film's 1967 page, which kit.css styles by its ids.
	const CSS = `
		#panels, #pictures { z-index: 2; }
		.picture img { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
		.panel { position: absolute; left: 0; top: 0; transform-origin: 0 0; background: var(--term); border-radius: 18px; overflow: hidden;
			box-shadow: 0 30px 80px rgba(30,20,10,.28), 0 0 0 1px rgba(0,0,0,.4); }
		#paper .says { position: absolute; left: 160px; top: 690px; font: 700 40px/1.3 var(--type); }`;
	let dom = null;
	function buildDom() {
		const style = document.createElement('style');
		style.textContent = CSS;
		document.head.appendChild(style);
		const make = (parent, html, before = null) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return parent.insertBefore(t.content.firstChild, before); };
		// The panels' layer lies over the terminal and under its caption, which has the higher z-index.
		const panels = make($('stage'), '<div id="panels" class="layer"></div>', $('termlayer').nextSibling);
		const paper = make($('stage'), `<div id="paper" class="layer"><div class="year">${COPY.year}</div><div class="who">${COPY.who}</div><div id="nelson" class="stretching"></div>`
			+ `<div id="throttle"><div class="track"></div><div class="knob"></div><div class="label">THROTTLE</div></div><div class="says">${COPY.says}</div><div class="note">${COPY.nelsonNote}</div></div>`, panels.nextSibling);
		dom = {
			panels: [make(panels, '<div class="panel"><div class="rows"></div></div>'), make(panels, '<div class="panel"><div class="rows"></div></div>')],
			// The pictures of the desktop app, one over the other in a panel of their own layer.
			picture: make(make($('stage'), '<div id="pictures" class="layer"></div>', panels.nextSibling), '<div class="panel picture"></div>'),
			nelson: paper.querySelector('#nelson'), knob: paper.querySelector('.knob'), says: paper.querySelector('.says'),
		};
		dom.nelson.style.font = TYPED;
		dom.pictures = DESKTOP_PICTURES.map((name) => { const img = make(dom.picture, '<img>'); setImage(img, window.PICTURES[name]); return img; });
	}
	const panelHeight = (rows) => PAD_TOP + rows * CELL_H + PAD_FOOT;
	/**
	 * Draws `rows` in a panel, `height` cutting the panel off that many of its own pixels down, where it
	 * otherwise holds all its rows.
	 */
	function place(panel, rows, { x, y, s, alpha, height }) {
		rowsInto(panel.firstChild, rows);
		panel.firstChild.style.width = `${COLS * CELL_W}px`;
		panel.firstChild.style.height = `${rows.length * CELL_H}px`;
		panel.style.width = `${TERM_W}px`;
		panel.style.height = height === undefined ? '' : `${height.toFixed(2)}px`;
		panel.style.opacity = alpha;
		panel.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(4)})`;
	}
	/** Shows a layer of this film, the panels' unless named, in place of the terminal, with no panel drawn yet: how a scene made only of panels or pictures starts each frame. */
	function panelsOnly(layer = 'panels') {
		show('termlayer', 1);
		show(layer, 1);
		$('term-wrap').style.opacity = 0;
		for (const panel of dom.panels) panel.style.opacity = 0;
	}

	// --- the reply, and the label-only reply the film sets against it ------------------------------
	// The scale the take's scenes are drawn at, and how far under the caption's foot the question's
	// row stands, in rows: far enough that a panel's top edge clears the caption's fading band.
	const READ = 1.3, AIR = 1;
	/** A take scene's camera, holding the question's row under the caption: `from` is that row. */
	const framing = (from) => ({ zoom: zoomFor(READ), focus: from - AIR + (H - CAPTION_H) / 2 / (CELL_H * READ) });
	/** Where a panel of the reply's rows covers those rows of the terminal as the take's first scene frames it. */
	function over(reply) {
		const { zoom, focus } = framing(reply.from), cam = placeTerm(zoom, focus);
		return { x: cam.x, y: cam.y + (BAR + reply.from * CELL_H) * cam.s, s: cam.s };
	}
	/**
	 * The rows the opening draws: the take's question and reply as they stand on screen, with each
	 * closed phrase's words replaced by its label (COPY.labels), on the phrase's own tint. What
	 * follows a label on its row moves up to it, and a row that held only the rest of a phrase is
	 * left out. It is an illustration, not a recording, and the caption over it says "if".
	 */
	function labelRows(take) {
		const reply = arrived(take), first = reply.first - reply.from;
		const rows = reply.rows.map((runs) => runs.map((run) => ({ ...run })));
		const phrases = phrasesOf(rows.slice(first));
		if (phrases.length !== COPY.labels.length) throw new Error(`COPY.labels holds ${COPY.labels.length} labels and the reply ${phrases.length} phrases (${phrases.map(([run]) => run.text.trim()).join(' / ')}): write one label for each phrase`);
		const label = new Map(phrases.map((runs, i) => [runs[0], COPY.labels[i]])), rest = new Set(phrases.flatMap((runs) => runs.slice(1)));
		return rows.flatMap((runs, i) => {
			let shift = 0;
			const left = runs.flatMap((run) => {
				if (rest.has(run)) { shift -= run.text.length; return []; }
				const text = label.get(run) ?? run.text, moved = { ...run, text, col: run.col + shift };
				shift += text.length - run.text.length;
				return [moved];
			});
			const isEmptied = left.every((run) => run.text.trim() === '') && reply.rows[i].some((run) => run.text.trim() !== '');
			return isEmptied ? [] : [left];
		});
	}

	// --- the opening: a reply whose phrases are only labels ------------------------------------------
	// Two bars. From its third beat the pointer goes from label to label, a beat on each, and presses
	// none: HOVERS names the labels it stops on, counted from the reply's first. Clawd frets beside
	// the reply, its foot CLAWD_FOOT from the frame's right and lower edges.
	const LABELS = 8 * BEAT, HOVERS = [1, 3, 2, 4], HOVER_FROM = 2 * BEAT, CLAWD_PX = 12, CLAWD_FOOT = [230, 92];
	function labels(take) {
		const reply = arrived(take), at = over(reply), rows = labelRows(take);
		// The panel as a camera on its rows: a panel has no title bar.
		const cam = { x: at.x, y: at.y - BAR * at.s, s: at.s };
		// Each label's row and first cell: the tinted runs under the reply's first row.
		const first = reply.first - reply.from;
		const labelled = rows.flatMap((runs, row) => (row < first ? [] : runs.filter((run) => run.bg).map((run) => ({ row, run }))));
		const stops = HOVERS.map((i) => { const { row, run } = labelled[i % labelled.length]; return cellToScreen(cam, row, run.col + Math.min(6, run.text.length / 2)); });
		const draw = (t) => {
			panelsOnly();
			place(dom.panels[0], rows, { ...at, alpha: 1 });
			setCaption(COPY.short, t >= HOVER_FROM - 0.02 ? COPY.shortSmall : '');
			// The pointer is over one label and on its way to the next in the quarter second before that one's beat.
			const next = Math.min(stops.length - 1, Math.max(0, Math.ceil((t - HOVER_FROM) / BEAT))), prev = Math.max(0, next - 1);
			const k = ease(next === 0 ? span(t, HOVER_FROM - 0.9, HOVER_FROM) : span(t, HOVER_FROM + next * BEAT - 0.25, HOVER_FROM + next * BEAT));
			const from = next === 0 ? { x: W * 0.6, y: H - 110 } : stops[prev];
			$('pointer').style.opacity = span(t, HOVER_FROM - 0.9, HOVER_FROM - 0.6);
			$('pointer').style.transform = `translate(${lerp(from.x, stops[next].x, k) - 6}px, ${lerp(from.y, stops[next].y, k) - 4}px)`;
			drawClawd({ pose: Math.floor(t / (BEAT / 2)) % 2 ? 'sweat' : 'idle', px: CLAWD_PX, x: W - CLAWD_FOOT[0] - 14 * CLAWD_PX, y: H - CLAWD_FOOT[1] - 8 * CLAWD_PX + (Math.floor(t / (BEAT / 4)) % 2) * 4 });
			show('fade', 1 - span(t, 0, 0.5) + span(t, LABELS - 0.35, LABELS));
		};
		return { kind: 'custom', len: LABELS, draw, cues: { labels: [0], hovers: stops.map((_, i) => HOVER_FROM + i * BEAT) } };
	}

	// --- 1967: Nelson's own sentence, on the launch film's page -----------------------------------------
	// Three bars. The sentence stands at its shortest, the line under it lands on SAYS, and from
	// STRETCHED[0] to STRETCHED[1] the throttle rises and the sentence stretches to its longest.
	const PAPER = 12 * BEAT, SAYS = 2 * BEAT, STRETCHED = [5 * BEAT, 8 * BEAT];
	function paper() {
		const draw = (t) => {
			show('paper', 1);
			const k = span(t, ...STRETCHED);
			setHtml(dom.nelson, stretched(COPY.nelson, k, TYPED, TYPED_NEW));
			dom.knob.style.top = `${lerp(386, 0, ease(k))}px`;
			dom.says.style.opacity = landed(t, SAYS, 0.3);
			show('fade', 1 - span(t, 0, 0.4) + span(t, PAPER - 0.35, PAPER));
		};
		return { kind: 'custom', len: PAPER, draw, cues: { paper: [0], says: [SAYS], grows: popsOf(COPY.nelson, TYPED, TYPED_NEW, ...STRETCHED) } };
	}

	// --- the reply Claude wrote, in the labels' place ----------------------------------------------
	// Two bars. The labels stand where they stood, and on TURNED the reply as it arrived in the take
	// takes their place, in a panel that grows to its height. The terminal lies under the panel at
	// the frame the next scene starts on, and shows through as this one ends.
	const POINTS = 8 * BEAT, TURNED = 2 * BEAT;
	function points(take) {
		const reply = arrived(take), at = over(reply), view = framing(reply.from), drawn = labelRows(take);
		const low = panelHeight(drawn.length), full = panelHeight(reply.rows.length);
		const draw = (t) => {
			panelsOnly();
			drawRows(frameAt(arrivedAt(take), take));
			placeTerm(view.zoom, view.focus);
			$('term-wrap').style.opacity = span(t, POINTS - 0.45, POINTS - 0.1);
			const turn = landed(t, TURNED, 0.35), height = lerp(low, full, turn);
			place(dom.panels[0], drawn, { ...at, alpha: 1, height });
			place(dom.panels[1], reply.rows, { ...at, alpha: turn, height });
			setCaption(COPY.point, t >= TURNED - 0.02 ? COPY.pointSmall : '');
			show('fade', 1 - span(t, 0, 0.35));
		};
		return { kind: 'custom', len: POINTS, draw, cues: { points: [0], turned: [TURNED] } };
	}

	// --- other marks for the phrases ------------------------------------------------------------------
	// The take's clicks on the style toolbar, in order, a beat apart: the score's tune for these bars,
	// a note to a click. The take is recorded in the tinted highlight with no marks, where these clicks
	// end again.
	const LOOKS = ['colour', 'swatch', 'underline', 'none', 'bold', 'tinted', 'unbold', 'bare'];
	const LEAD = 3 * BEAT, STYLE = 12 * BEAT;
	// The largest scale the scene's two panels take, the band they stand in one over the other, the gap
	// between them, and the toolbar's rows: its marks and its highlights.
	const STYLE_MOST = 1.25, STYLE_TOP = 208, STYLE_FOOT = H - 30, STYLE_GAP = 18, TOOLBAR_ROWS = 2;
	function styles(take) {
		const m = take.marks, last = frameAt(m.end.t, take);
		const texts = textsOf(last), tool = texts.findIndex((text) => text.startsWith('marks '));
		// The reply, from its first row to the row above the line that times it.
		const top = replyOf(last).first;
		let foot = lastDone(texts, tool) - 1;
		while (foot > top && texts[foot].trim() === '') foot--;
		// The two panels at the scale that fits them in the band, or STYLE_MOST if that is smaller, in the band's middle.
		const tall = panelHeight(foot + 1 - top), toolTall = panelHeight(TOOLBAR_ROWS);
		const s = Math.min(STYLE_MOST, (STYLE_FOOT - STYLE_TOP - STYLE_GAP) / (tall + toolTall));
		const x = (W - TERM_W * s) / 2, y = (STYLE_TOP + STYLE_FOOT - (tall + toolTall) * s - STYLE_GAP) / 2, toolY = y + tall * s + STYLE_GAP;
		// The screen keeps its rows through these clicks, so the last frame's places hold for every frame.
		const cutOf = (frame) => (frame.styled ??= { reply: frame.rows.slice(top, foot + 1), toolbar: frame.rows.slice(tool, tool + TOOLBAR_ROWS) });
		// The toolbar's panel as a camera on its rows: a panel has no title bar. The pointer glides to the
		// first click and darts to each one after, in about the fifth of a second the beat leaves it.
		const cam = { x, y: toolY - BAR * s, s };
		const clicks = LOOKS.map((name, i) => ({ at: LEAD + i * BEAT, travel: i === 0 ? 1 : 0.2, ...cellToScreen(cam, m[name].row - tool, m[name].col) }));
		// A look shows from its click as it stood in the take just before the next one, the last as the take ended.
		const shownAt = (t) => { const next = clicks.findIndex((c) => c.at > t); return next === -1 ? m.end.t : m[LOOKS[next]].t - 0.1; };
		const draw = (t) => {
			panelsOnly();
			const cut = cutOf(frameAt(shownAt(t), take)), arrive = ease(span(t, 0.25, 0.7));
			place(dom.panels[0], cut.reply, { x, y, s, alpha: 1 });
			place(dom.panels[1], cut.toolbar, { x, y: toolY + 40 * (1 - arrive), s, alpha: arrive });
			setCaption(COPY.style, COPY.styleSmall);
			pointTo(clicks, t);
			show('fade', 1 - span(t, 0, 0.35) + span(t, STYLE - 0.35, STYLE));
		};
		return { kind: 'custom', len: STYLE, draw, clicks, cues: { styles: [0], looks: clicks.map((c) => c.at) } };
	}

	// --- stretches from the keyboard ------------------------------------------------------------------
	// Five scenes on one panel: for two beats the reply as it stood, which ends as alt+↓ is pressed;
	// then a bar each: the letters over its phrases, which ends as one is typed; that phrase opening,
	// which ends as alt+↑ is pressed; the letter over its «, which ends as it is typed; and the phrase
	// closing. A scene's keys land as it ends (release.html), so each press is on a bar's first
	// beat. The panel stands between the caption and the keycaps: its top, the lowest its foot may
	// reach, and the largest scale it takes.
	const KEYS_TOP = 226, KEYS_FOOT = 836, KEYS_MOST = 1.45;
	function keyboard(take) {
		const m = take.marks;
		const after = (t) => take.frames.find((f) => f.t > t).t;
		// The reply, from its first row to its last: the question over it and the line that times it
		// are left out, so the panel is drawn larger.
		const cropOf = (frame) => {
			if (frame.keyCrop) return frame.keyCrop;
			const texts = textsOf(frame), done = lastDone(texts), from = texts.findLastIndex((text, i) => i < done && text.startsWith('⏺'));
			let to = done - 1;
			while (to > from && texts[to].trim() === '') to--;
			return (frame.keyCrop = frame.rows.slice(from, to + 1));
		};
		// The panel keeps the height the reply has while its phrase is open.
		const tall = cropOf(frameAt(m.letters2.t - 0.2, take)).length;
		const s = Math.min(KEYS_MOST, (KEYS_FOOT - KEYS_TOP) / panelHeight(tall)), x = (W - TERM_W * s) / 2;
		// A frame's rows at that height, kept on the frame, so a panel that shows the same frame again is not drawn again.
		const rowsAt = (takeT) => { const frame = frameAt(takeT, take); return (frame.keyRows ??= [...cropOf(frame), ...Array(tall).fill([])].slice(0, tall)); };
		const lettered = after(m.letters.t), opened = after(m.typed.t), relettered = after(m.letters2.t), shut = after(m.typed2.t);
		// A phrase opening or closing from take second `from`, shown as a take scene shows a growth
		// (evenFrame, kit.js, which reads this take), up to `until`.
		const bar = 4 * BEAT;
		const stretching = (from, until) => {
			const scene = { from, to: from + bar, a: 0, b: bar, growth: STRETCH };
			return (k, t) => Math.min(until, evenFrame(scene, t).t);
		};
		const OPENS = COPY.keysSmall, SHUTS = COPY.keysShutSmall;
		// Each scene: how long it lasts; the take second it shows `k` of the way through, `t` seconds in
		// (a still, the letters from their first frame to the letter typed, or the phrase opening or
		// closing); the keys pressed as it ends; its cues, at its start, which after the first scene is
		// the press that ended the scene before; and the caption's small line.
		const parts = [
			{ len: 2 * BEAT, shows: () => m.letters.t - 0.2, keys: ['⌥', '↓'], cues: {}, says: OPENS },
			{ len: bar, shows: (k) => lerp(lettered, m.typed.t, k), keys: [m.typed.letter.toUpperCase()], cues: { keyboard: [0], pressed: [0] }, says: OPENS },
			{ len: bar, shows: stretching(opened, m.letters2.t - 0.2), keys: ['⌥', '↑'], cues: { typed: [0] }, says: OPENS },
			{ len: bar, shows: (k) => lerp(relettered, m.typed2.t, k), keys: [m.typed2.letter.toUpperCase()], cues: { pressed: [0] }, says: SHUTS },
			{ len: bar, shows: stretching(shut, m.keyed.t - 0.1), cues: { untyped: [0] }, says: SHUTS },
		];
		const total = parts.reduce((sum, part) => sum + part.len, 0);
		let from = 0;
		return parts.map(({ len, shows, keys, cues, says }) => {
			const start = from;
			from += len;
			const draw = (t) => {
				panelsOnly();
				place(dom.panels[0], rowsAt(shows(t / len, t)), { x, y: KEYS_TOP, s, alpha: 1 });
				setCaption(COPY.keys, says);
				// One fade in and one out over the five scenes.
				show('fade', 1 - span(start + t, 0, 0.35) + span(start + t, total - 0.35, total));
			};
			return { kind: 'custom', len, draw, keys, cues };
		});
	}

	// --- the Claude desktop app: pictures of one reply, cut from a recording of its window -----------
	// The reply as it arrived, then each step of its third item growing open, then of its first. In the
	// desktop app a phrase is a link, and a click on it grows the phrase open in steps, about ten a
	// second (Claude desktop 7.37095.0 with Claude Code 2.1.331, and cc-stretch as of commit b9d5ec6).
	// DESK_STEPS holds, for each click, the thirtieths of a second after the reply first changed at
	// which each picture of that growth first shows in the recording, so the scene plays each growth
	// at the pace the app drew it, from its click. Then the pictures by name, their size in pixels
	// (the crop take.mjs gives), where the panel's top stands and how wide it is drawn; and each
	// click: its beat, and its place on the picture.
	const DESK_STEPS = [[0, 2, 8, 15, 18, 20, 24, 27], [0, 2, 5, 12, 14, 18, 21, 24, 27, 30, 33]];
	const DESKTOP_PICTURES = ['desktop-closed', ...DESK_STEPS.flatMap((steps, g) => steps.map((_, i) => `desktop-${'ab'[g]}${i}`))];
	const PICTURE = [1980, 1056], PICTURE_TOP = 214, PICTURE_W = 1500;
	const LINKED = [[4, 520, 296], [8, 540, 162]], DESK = 12 * BEAT;
	function desktop() {
		const s = PICTURE_W / PICTURE[0], x = (W - PICTURE_W) / 2;
		const clicks = LINKED.map(([beat, px, py]) => ({ at: beat * BEAT, x: x + px * s, y: PICTURE_TOP + py * s }));
		const draw = (t) => {
			panelsOnly('pictures');
			const arrive = ease(span(t, 0.25, 0.7));
			// The reply as it arrived, or the latest step of the latest click's growth.
			let shown = 0, first = 1;
			clicks.forEach((click, g) => {
				// A film frame's time is a thirtieth too, less a rounding error: hence the slack.
				const step = DESK_STEPS[g].findLastIndex((at) => t - click.at >= at / 30 - 0.001);
				if (step >= 0) shown = first + step;
				first += DESK_STEPS[g].length;
			});
			Object.assign(dom.picture.style, { width: `${PICTURE_W}px`, height: `${PICTURE[1] * s}px`, opacity: arrive, transform: `translate(${x}px, ${PICTURE_TOP + 40 * (1 - arrive)}px)` });
			dom.pictures.forEach((img, i) => { img.style.opacity = i === shown ? 1 : 0; });
			setCaption(COPY.desktop, COPY.desktopSmall);
			pointTo(clicks, t);
			show('fade', 1 - span(t, 0, 0.35) + span(t, DESK - 0.35, DESK));
		};
		return { kind: 'custom', len: DESK, draw, clicks, cues: { desktop: [0], linked: clicks.map((click) => click.at) } };
	}

	// --- the cards ---------------------------------------------------------------------------------
	const stage = (...parts) => `<div style="position:relative;width:${W}px;height:${H}px">${parts.join('')}</div>`;
	const line = (cls, top, html, style = '') => `<div class="${cls}" style="position:absolute;top:${top}px;left:0;width:100%;${style}">${html}</div>`;
	/** When each new word of a stretch that opens from `t0` to `t1` is half open, for the score. */
	const popsOf = (pair, font, newFont, t0, t1) => planOf(pair, font, newFont).filter((u) => u.kind === 'new').map((u) => lerp(t0, t1, u.start + 0.2));
	// The idea once more, two bars: its first line as the card arrives, its second on DEPTH.
	const IDEA = 8 * BEAT, DEPTH = 3 * BEAT;
	const ideaCard = (t) => stage(
		line('big', 400, COPY.answer, 'max-width:none;font-size:104px'),
		line('big', 540, COPY.depth, `max-width:none;font-size:104px;color:var(--muted);opacity:${landed(t, DEPTH, 0.3).toFixed(3)}`),
	);

	// --- the end: the tagline is itself a stretch, and a click opens it -----------------------------
	const TAG = `500 44px/1.3 Inter, sans-serif`;
	// The click on the tagline, on the card's second bar; Clawd let go three beats later, and its chirp
	// two after that: two notes, CHIRPS seconds in all (instruments.js), through which it blinks. The
	// tagline opens at the pace that puts its new words half open on eighth notes, where music.js rings
	// their bells: this tagline's open in four turns (planOf), a beat after the click and on the three
	// eighths after it, the last one an eighth before Clawd is let go. Another tagline needs its own
	// TAG_OPEN, and scenes() refuses one whose words miss the eighths.
	const PX = 16, GROUND = 300, TAG_Y = 520, CLICK = 4 * BEAT, TAG_OPEN = [CLICK + 0.2, CLICK + 2.2], LET_GO = 7 * BEAT, CHIRP = 9 * BEAT, CHIRPS = 0.24;
	// The release's number flies in from past the frame's right edge and reaches its place beside the
	// name on the card's third beat, where music.js strikes its note: FLIGHT seconds on a spring that
	// first crosses its rest then, runs a few pixels past towards the name and settles. FAR is how far
	// to the right of its place it starts.
	const VERSION = 2 * BEAT, FLIGHT = 0.3, FAR = 760;
	function version(t) {
		const x = spring(t - (VERSION - FLIGHT), FAR, 0, 1 / (4 * FLIGHT), 9), opacity = span(t, VERSION - FLIGHT, VERSION - FLIGHT + 0.08);
		return `<span style="position:absolute;left:100%;top:.2em;margin-left:26px;padding:9px 14px 8px;border:2px solid var(--orange);border-radius:10px;font:500 32px/1 var(--mono);letter-spacing:0;color:var(--orange);opacity:${opacity.toFixed(3)};transform:translateX(${x.toFixed(2)}px)">${COPY.version}</span>`;
	}
	function endCard(t) {
		// Clawd is pulled wide as the tagline opens and rings back as its last word finishes.
		const body = pulled(t, { from: CLICK, full: CLICK + 0.4, go: LET_GO, sx: 1.55, sy: 0.86 });
		const pose = t >= CHIRP && t < CHIRP + CHIRPS ? 'blink' : 'idle';
		const open = span(t, ...TAG_OPEN);
		return stage(
			clawdSvg({ pose, px: PX, x: W / 2 - 7 * PX, y: GROUND - 8 * PX, ...body }),
			line('big', 345, `<span style="position:relative;display:inline-block">${COPY.product}${version(t)}</span>`, 'max-width:none;font-size:112px'),
			line('stretching', TAG_Y, `<span style="text-decoration:${open > 0 ? 'none' : 'underline'};text-decoration-thickness:2px;text-underline-offset:10px">${stretched(COPY.tagline, open, TAG, TAG, 'color:var(--orange)')}</span>`, `text-align:center;font:${TAG};color:var(--ink);opacity:${ease(span(t, 0.5, 0.9))}`),
			line('', 660, `<div class="mono" style="margin:0">${COPY.install}</div>`, `display:flex;justify-content:center;opacity:${ease(span(t, 0.9, 1.3))}`),
			line('small', 770, COPY.repo, `margin:0;font-size:28px;opacity:${ease(span(t, 1.0, 1.4))}`),
			line('fine', 905, COPY.fine, `margin:0;max-width:none;opacity:${ease(span(t, LET_GO + 0.6, LET_GO + 1.0))}`),
		);
	}

	window.CUT = {
		pictures: DESKTOP_PICTURES,
		// music.js lays its bars on this beat.
		beat: BEAT,
		scenes(take) {
			buildDom();
			hideSetup(take);
			const m = take.marks, reply = arrived(take), view = framing(reply.from);
			const shot = (len, from, to, [big, small], rest = {}) => ({ kind: 'take', len, from, to, caption: big, small, ...view, ...rest });
			// Each growth starts at the first frame that changed after its press (changed, in kit.js), and
			// lasts as long as the figure that sounds with it.
			const grown = (mark, len, words, rest = {}) => shot(len, changed(mark.t), changed(mark.t) + len, words, { growth: STRETCH, ...rest });
			const OPEN = [COPY.open, COPY.openSmall], FOLD = [COPY.fold, ''], HELD = 4 * BEAT;
			const pops = popsOf(COPY.tagline, TAG, TAG, ...TAG_OPEN);
			if (pops.some((t) => Math.abs(t / (BEAT / 2) - Math.round(t / (BEAT / 2))) > 0.01)) throw new Error(`the tagline's new words are half open at ${pops.map((t) => t.toFixed(2)).join(', ')} s into the end card, not on eighth notes: change TAG_OPEN`);
			return [
				labels(take),
				paper(),
				points(take),
				// Ten beats on the terminal: the click that opens a phrase lands on the first bar's third
				// beat and the click that closes it on the third bar's first.
				shot(2 * BEAT, arrivedAt(take), m.open1.t, OPEN, { cutIn: true, click: m.open1, cues: { reply: [0] } }),
				grown(m.open1, HELD, OPEN, { cues: { open: [0] } }),
				shot(2 * BEAT, changed(m.open1.t) + HELD, m.close.t, OPEN, { click: m.close }),
				grown(m.close, 2 * BEAT, FOLD, { cues: { shut: [0] } }),
				...keyboard(take),
				styles(take),
				desktop(),
				{ kind: 'card', len: IDEA, html: ideaCard, cues: { idea: [0], depth: [DEPTH] } },
				{ kind: 'card', len: 12 * BEAT, html: endCard, clicks: [{ at: CLICK, x: W / 2, y: TAG_Y + 30 }], boings: [LET_GO],
					cues: { end: [0], version: [VERSION], tagline: [CLICK], pops, chirp: [CHIRP] } },
			];
		},
	};
})();
