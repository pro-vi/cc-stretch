// The 0.6.0 film, in three parts. "First, a refresher": two takes ask what cc-stretch is and where the
// idea comes from, so the replies on screen explain it. The reply written without the plugin is shown
// whole, the reply written with it is set beside it at the same scale, unfolds to its every phrase
// open and folds again, and the film moves in on it: two phrases opened, one closed, and a follow-up
// asked, how to install it. "You liked it": the launch post's upvotes and comments, and seven of those
// comments with their own upvotes. Then what changed since that post, each change beside what a
// reader asked for or sent: stretches from the keyboard, opened and closed (0.4.0, in the second
// reply of the same take), the Claude desktop app (0.2.0, in pictures cut from a recording of its
// window), the style toolbar (0.5.0), phrases that say their point (0.6.0, on a card), a table in a
// stretch under release 0.5.6 and under this one (0.6.0), each judged with a pixel cross or tick, and
// three more of the rest. The end card gives the install and update commands. The film's own
// lettering names a release only in the first card's kicker and in "New in 0.6.0".
// compose.mjs --release=0.6.0 loads it into release.html with take.mjs's four takes and the
// pictures.
(() => {
	const COPY = {
		firstKicker: 'cc-stretch 0.6.0',
		first: 'First, a refresher.',
		asked: 'You asked one question.',
		writing: (n) => `Claude has written <b>${n}</b> words…`,
		answered: (n) => `Claude answered in ${n} words.`,
		answeredSmall: 'This is all of it, top to bottom.',
		same: 'Same question, with cc-stretch.',
		sameSmall: (n) => `${n} words. Each highlighted phrase holds more.`,
		without: 'without the plugin',
		with: 'with cc-stretch',
		inside: 'The rest is inside the phrases.',
		words: 'words',
		click: 'Click a phrase. It grows right where it is.',
		clickSmall: 'The new words arrive in colour.',
		between: 'The detail grows between the words you read.',
		betweenSmall: 'Open only what you need.',
		fold: 'Click « and it folds back.',
		next: 'Ask a follow-up.',
		nextSmall: 'The next reply arrives short, too.',
		// The launch post, r/ClaudeCode, posted 2026-10-14: its counts, and seven of its comments with
		// their upvotes, as they stood on 2026-11-26; the third is the middle sentence of its comment.
		// The releases since are 0.2.0 to 0.6.0, by the tags and this one.
		liked: 'You liked it.',
		likedWhere: 'r/ClaudeCode · 14 October 2026',
		upvotes: [1528, 'upvotes'],
		comments: [130, 'comments'],
		// A comment given as lines stretches after it arrives: each line is [short, long], a short form
		// made of the comment's own words, in order, and the line as written; a line with no short
		// form opens from nothing.
		said: [['It’s like if TLDR and ELI5 had a baby.', 266], ['and Tim Berners Lee', 20],
			[[['', 'I’ve tried so many different attempts at reducing'], ['this just immediately works', 'cognitive load and this just immediately works -'], ['', 'absolutely stunning product design/execution.']], 12],
			[[['', 'It’s wild how we live in a world where one shot'], ['', 'video games evoke eye-rolling, but then something'], ['this strikes me as very cool.', 'like this strikes me as very cool. Props, OP.']], 39],
			[[['', 'I don’t know anything,'], ['a great idea.', 'but that seems like a great idea.']], 54], [[['oh.', 'ooooh.']], 8], [[['ah.', 'aaaaah.']], 5]],
		more: 'And you asked for more.',
		moreSmall: '18 releases since.',
		keys: 'You asked for the keyboard.',
		keysSmall: 'alt+↓ puts a letter on every phrase. Type one, and it opens.',
		keysShutSmall: 'alt+↑ puts a letter on every «. Type one, and it closes.',
		desktop: 'You asked for desktop support, too.',
		desktopSmall: 'In the Claude desktop app each phrase is a link. Now it grows open in place.',
		style: 'One of you built a style toolbar.',
		styleSmall: '/cc-stretch:style marks the phrases your way.',
		newKicker: 'New in 0.6.0',
		named: 'Phrases now say something before you click.',
		beforeBadge: 'Before',
		afterBadge: 'Now',
		// An illustration, not footage: a short form that only announces what the take's own one states.
		beforeLabel: ['Where the idea comes from.'],
		before: 'Sometimes only a label',
		after: 'The point itself, in a few words',
		trial: 'Over two weeks of real sessions, half on each guide, with a model judging every phrase in view:<br>phrases that were only a label fell from 11% to 3% with Opus 5.5, and from 11% to 1% with Fable 5.2.',
		table: 'You reported tables written as raw pipes.',
		tableSmall: 'Now a table in a stretch is drawn as a table.',
		// Three of the rest, in the order they were released; the changelog has the others.
		alsoKicker: 'And more',
		also: ['Chinese, Japanese and Thai grow in place', 'Select and copy inside a reply', 'Light themes'],
		// What each table's tag says of it, after its cross or tick.
		judged: ['written as typed', 'drawn as a table'],
		product: 'cc-stretch',
		tagline: ['Short replies that stretch.', 'Short replies from Claude that stretch to the full answer.'],
		install: '/plugin install cc-stretch --marketplace pro-vi/cc-stretch',
		update: 'Have it already? claude plugin update cc-stretch@cc-stretch',
		where: 'Works in the terminal and in the Claude desktop app.',
		repo: 'github.com/pro-vi/cc-stretch',
		fine: 'Clawd belongs to Anthropic. Stretchtext belongs to Ted Nelson. The bugs are ours.',
	};

	// The score's beat, in seconds: a hundred to the minute, four to a bar. Every scene lasts a whole
	// number of beats, or of half beats, and every click lands on a beat, where music.js plays its note.
	const BEAT = 0.6;
	// How long a phrase takes to open or close in the terminal scenes: a beat, the four sixteenths
	// that the four notes of its rising or falling figure take (music.js), so more words arrive on
	// each note. The opening's panel turns in three (TURN): it eases, so it is all but still when
	// the last note starts.
	const STRETCH = BEAT;
	/** From 0 to 1, fast at first and slowing onto 1: how far a count has run up, or an arrival has come in. */
	const runUp = (k) => 1 - (1 - k) ** 3;
	/**
	 * How far in something is `t` seconds into its scene, when it arrives on the note at `at` and is
	 * all there `len` seconds later. It starts a fiftieth of a second before the note, so the note's own
	 * frame already shows it.
	 */
	const landed = (t, at, len = 0.2) => runUp(span(t, at - 0.02, at + len));

	// --- what the takes hold ---------------------------------------------------------------------
	const rowText = (runs) => runs.reduce((out, run) => out.padEnd(run.col, ' ') + run.text, '');
	// The line that times a finished turn, such as "✻ Baked for 3s · done 4:12 PM" (see replyOf).
	const DONE = / · done /;
	/** The row of the last such line above row `before`, or -1. */
	const lastDone = (texts, before = texts.length) => texts.findLastIndex((text, i) => i < before && DONE.test(text));
	const textsOf = (frame) => (frame.texts ??= frame.rows.map(rowText));
	/**
	 * Blanks Claude Code's header, three rows as of Claude Code 2.1.332, which name the account's plan
	 * and the folder. The launch film shows the header as part of its picture, so each cut decides.
	 */
	function hideHeader(take) {
		for (const frame of take.frames) {
			const at = frame.rows.findIndex((runs) => /Claude Code v[\d.]+/.test(rowText(runs)));
			if (at !== -1) for (let i = at; i < at + 3; i++) frame.rows[i] = [];
		}
	}
	/**
	 * A frame's first question and the reply under it: the rows from the question to the reply's last
	 * filled row so far, the row where the reply's own text begins, and how many words the reply holds.
	 * A command the take ran before it, which starts with a slash, is no question. As of Claude Code
	 * 2.1.332 and 2.1.333, which recorded the takes, a finished turn ends with a line that times it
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
		const said = first === -1 ? '' : texts.slice(first, to + 1).join(' ').replace(/⏺/g, ' ');
		// A word holds a letter or a digit; a list's own numbering is not counted.
		const words = said.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w) && !/^\d+[.)]$/.test(w)).length;
		return (frame.reply = { from, to, first, rows: frame.rows.slice(from, to + 1), words });
	}
	/** The reply the plugin's session gave, as it stood before any click. */
	const shortReply = (main) => replyOf(frameAt(main.marks.replied.t + 0.3, main));

	// --- what this film draws beside the terminal ------------------------------------------------
	// A panel is rows cut from a screen, with the terminal's own margins, so a panel at the terminal's
	// scale and place covers the same rows exactly: a reply from the question's row on, its last
	// paragraphs, the style toolbar's rows, or a reply from a take of another width. The film has two,
	// for the scenes that set two things side by side or one above the other, and a tag for each: a
	// large number or a mark, and a few small words after it.
	const CSS = `
		#panels, #pictures { z-index: 2; }
		.picture img { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
		.panel { position: absolute; left: 0; top: 0; transform-origin: 0 0; background: var(--term); border-radius: 18px; overflow: hidden;
			box-shadow: 0 30px 80px rgba(30,20,10,.28), 0 0 0 1px rgba(0,0,0,.4); }
		.tag { position: absolute; left: 0; top: 0; font: 400 30px/1 var(--sans); color: var(--muted); white-space: nowrap; }
		.tag b, .tag svg { margin-right: 20px; }
		.tag b { font: 400 68px/1 var(--serif); letter-spacing: -.015em; color: var(--ink); }
		.tag svg { vertical-align: middle; overflow: visible; transform-origin: 50% 50%; }
		#caption small b { font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; }`;
	let dom = null;
	function buildDom() {
		const style = document.createElement('style');
		style.textContent = CSS;
		document.head.appendChild(style);
		const make = (parent, html, before = null) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return parent.insertBefore(t.content.firstChild, before); };
		// The panels' layer lies over the terminal and under its caption, which has the higher z-index.
		const panels = make($('stage'), '<div id="panels" class="layer"></div>', $('termlayer').nextSibling);
		dom = {
			panels: [make(panels, '<div class="panel"><div class="rows"></div></div>'), make(panels, '<div class="panel"><div class="rows"></div></div>')],
			tags: [make(panels, '<div class="tag"></div>'), make(panels, '<div class="tag"></div>')],
			// The pictures of the desktop app, one over the other in a panel of their own layer.
			picture: make(make($('stage'), '<div id="pictures" class="layer"></div>', panels.nextSibling), '<div class="panel picture"></div>'),
		};
		dom.pictures = DESKTOP_PICTURES.map((name) => { const img = make(dom.picture, '<img>'); setImage(img, window.PICTURES[name]); return img; });
	}
	const panelHeight = (rows) => PAD_TOP + rows * CELL_H + PAD_FOOT;
	const panelWidth = (cols) => cols * CELL_W + 2 * PAD_SIDE;
	/**
	 * Draws `rows` in a panel, a table's border as lines that meet; `cols` is the width in cells of the
	 * take they come from, the main take's unless given, and `height` cuts the panel off that many of
	 * its own pixels down, where it otherwise holds all its rows.
	 */
	function place(panel, rows, { x, y, s, alpha, cols = COLS, height }) {
		rowsInto(panel.firstChild, rows, true);
		panel.firstChild.style.width = `${cols * CELL_W}px`;
		panel.firstChild.style.height = `${rows.length * CELL_H}px`;
		panel.style.width = `${panelWidth(cols)}px`;
		panel.style.height = height === undefined ? '' : `${height.toFixed(2)}px`;
		panel.style.opacity = alpha;
		panel.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(4)})`;
	}
	/** A panel's tag: `lead`, a number in a <b> or a mark's <svg>, then the words `small`. */
	function tag(el, x, y, lead, small, alpha) {
		setHtml(el, `${lead}${small}`);
		el.style.opacity = alpha;
		el.style.transform = `translate(${x}px, ${y}px)`;
	}
	/** Shows a layer of this film, the panels' unless named, in place of the terminal, with no tag: how a scene made only of panels or pictures starts each frame. */
	function panelsOnly(layer = 'panels') {
		show('termlayer', 1);
		show(layer, 1);
		$('term-wrap').style.opacity = 0;
		for (const el of dom.tags) el.style.opacity = 0;
	}

	// --- the opening: one reply without the plugin, then the same question with it ------------------
	// The opening's times, each on a beat. Until ALONE the question stands alone; until WRITTEN the
	// reply is written, and from there the camera pulls back to the whole of it, over PULL seconds. On
	// WHOLE the long reply moves aside, and on ARRIVES the short one arrives beside it. On UNFOLD the
	// short one opens to the reply as the take left it, every phrase open, and on FOLD it closes again,
	// each over TURN seconds, the three sixteenths to the last note of the score's figure for it. On BESIDE the long
	// reply leaves and the film moves in on the short one, until INTRO, where the opening ends.
	const ALONE = BEAT, WRITTEN = 6 * BEAT, WHOLE = 9 * BEAT, ARRIVES = 10 * BEAT, UNFOLD = 12 * BEAT, FOLD = 16 * BEAT, BESIDE = 18 * BEAT, INTRO = 20 * BEAT, PULL = 1.3, TURN = 0.75 * BEAT;
	// The scale the reply is read at as it is written, and where its newest row and its top are held.
	const READ = 1.5, EDGE = 905, TOP = 232;
	// The two whole replies side by side at one scale, their tops level, each under its count, which
	// stands COUNT_RISE above it: the scale that fits the long one between WHOLE_TOP and WHOLE_FOOT, or
	// MOST if that is smaller, which fits the two across the frame; the long one stands in the middle
	// of that band.
	const WHOLE_TOP = 318, WHOLE_FOOT = 1042, MOST = 0.7, GAP = 60, COUNT_RISE = 92;
	// The first take scene's framing, which the opening ends on: the question's row under the caption
	// and the whole reply in view. The command that opened the style toolbar stands above the question.
	const FIRST = { s: 1.3, focus: 19 };
	/** A take scene's camera at scale `s`, focused so that it holds the same row under the caption as FIRST does. */
	const framing = (s) => ({ zoom: zoomFor(s), focus: FIRST.focus + ((H - CAPTION_H) / 2 / CELL_H) * (1 / s - 1 / FIRST.s) });

	function intro({ main, plain }) {
		const long = replyOf(frameAt(plain.marks.end.t, plain)), short = shortReply(main);
		// The same reply as the take ended, every phrase of it open.
		const open = replyOf(frameAt(main.marks.unfolded.t, main));
		if (open.from !== short.from) throw new Error('the take ends with its first question on another row than it was asked on: the screen scrolled, and the reply with every phrase open is not the first one');
		// The take seconds the writing spans: from just before the reply's first row to its last.
		const begun = plain.frames.find((f) => f.t > plain.marks.asked.t && replyOf(f).words > 0).t - 0.15;
		const ended = plain.frames.find((f) => replyOf(f).words === long.words).t + 0.1;
		const takeAt = (t) => lerp(begun, ended, span(t, ALONE, WRITTEN) ** 1.15);
		const lastRow = (t) => replyOf(frameAt(takeAt(t), plain)).rows.length - 1;
		// The newest row's place eased over the last 0.3 s, so the reply glides up as rows arrive.
		const smoothRow = (t) => { let sum = 0; for (let k = 0; k < 8; k++) sum += lastRow(t - (k * 0.3) / 8); return sum / 8; };
		const fullH = panelHeight(long.rows.length), fitS = Math.min(MOST, (WHOLE_FOOT - WHOLE_TOP) / fullH);
		const top = (WHOLE_TOP + WHOLE_FOOT - fullH * fitS) / 2, wide = TERM_W * fitS;
		const longX = (W - 2 * wide - GAP) / 2, shortX = longX + wide + GAP;
		const [longPanel, shortPanel] = dom.panels;
		const shortH = panelHeight(short.rows.length), openH = panelHeight(open.rows.length);

		const draw = (t) => {
			show('termlayer', 1);
			show('panels', 1);
			// The reply as far as it is written, and where it is read, which hold until the pull back is over.
			const moving = t < WRITTEN + PULL, reply = moving ? replyOf(frameAt(takeAt(t), plain)) : long;
			// While it is written, the panel hangs from the frame's top until its newest row reaches the
			// edge, then rises to keep that row there. The pull back turns about the reply's foot.
			const readY = moving ? Math.min(TOP, EDGE - (PAD_TOP + (smoothRow(t) + 1) * CELL_H) * READ) : 0;
			const back = ease(span(t, WRITTEN, WRITTEN + PULL));
			const s = READ * (fitS / READ) ** back;
			const footY = lerp(readY + fullH * READ, top + fullH * fitS, back);
			const aside = ease(span(t, WHOLE, WHOLE + 0.8)), leave = ease(span(t, BESIDE, BESIDE + 0.7));
			const centreX = lerp(lerp(W / 2, longX + wide / 2, aside), -wide, leave);
			place(longPanel, t < WRITTEN ? reply.rows : long.rows, { x: centreX - (TERM_W * s) / 2, y: t < WRITTEN ? readY : footY - fullH * s, s, alpha: 1 - leave });
			// The short reply arrives beside it at the same scale. It unfolds to its every phrase open, in a
			// panel that grows to that reply's height, and folds again. Then it grows to the place the
			// terminal takes in the next scene, where the terminal itself fades in under it.
			drawRows(frameAt(main.marks.replied.t + 0.3, main));
			const cam = placeTerm(zoomFor(FIRST.s), FIRST.focus);
			const grow = ease(span(t, BESIDE, INTRO - 0.15));
			const at = { x: lerp(shortX, cam.x, grow), y: lerp(top, cam.y + (BAR + short.from * CELL_H) * cam.s, grow), s: fitS * (cam.s / fitS) ** grow };
			const unfolded = ease(span(t, UNFOLD, UNFOLD + TURN)) - ease(span(t, FOLD, FOLD + TURN));
			place(shortPanel, (unfolded > 0 ? open : short).rows, { ...at, alpha: landed(t, ARRIVES, 0.3), height: lerp(shortH, openH, unfolded) });
			$('term-wrap').style.opacity = span(t, INTRO - 0.45, INTRO - 0.1);

			// The counts show on the short reply's second bell. The short reply's count stays at its own words while it unfolds and folds.
			const counts = landed(t, ARRIVES + BEAT / 2, 0.3) * (1 - span(t, BESIDE - 0.1, BESIDE + 0.25));
			tag(dom.tags[0], longX + 8, top - COUNT_RISE, `<b>${long.words}</b>`, `${COPY.words} ${COPY.without}`, counts);
			tag(dom.tags[1], shortX + 8, top - COUNT_RISE, `<b>${short.words}</b>`, `${COPY.words} ${COPY.with}`, counts);

			if (t < WRITTEN) setCaption(COPY.asked, reply.words > 0 ? COPY.writing(reply.words) : '');
			else if (t < ARRIVES) setCaption(COPY.answered(long.words), COPY.answeredSmall);
			else if (t >= UNFOLD && t < FOLD) setCaption(COPY.inside, '');
			else setCaption(COPY.same, COPY.sameSmall(short.words));
		};
		return { kind: 'custom', len: INTRO, draw, cues: { opening: [0], written: [ALONE, WRITTEN], arrives: [ARRIVES], unfold: [UNFOLD], fold: [FOLD], pickup: [BESIDE] } };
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
	function styles(main) {
		const m = main.marks, last = frameAt(m.end.t, main);
		const texts = textsOf(last), tool = texts.findIndex((text) => text.startsWith('marks '));
		// Both replies, from the first one's first row to the row above the line that times the last.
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
			const cut = cutOf(frameAt(shownAt(t), main)), arrive = ease(span(t, 0.25, 0.7));
			place(dom.panels[0], cut.reply, { x, y, s, alpha: 1 });
			place(dom.panels[1], cut.toolbar, { x, y: toolY + 40 * (1 - arrive), s, alpha: arrive });
			setCaption(COPY.style, COPY.styleSmall);
			pointTo(clicks, t);
			show('fade', 1 - span(t, 0, 0.35) + span(t, STYLE - 0.35, STYLE));
		};
		return { kind: 'custom', len: STYLE, draw, clicks, cues: { styles: [0], looks: clicks.map((c) => c.at) } };
	}

	// --- a table in a stretch, as release 0.5.6 drew it and as it is drawn now -------------------------
	// When each take's stretch is clicked, the third beat of the scene's first two bars, and the scene's
	// length, three bars.
	const PRESSED = [2 * BEAT, 6 * BEAT], TABLES = 12 * BEAT;
	// The scale of the two panels, where their tops stand, the gap between them, and how far a tag
	// stands above its panel: less than the opening's COUNT_RISE, as a mark's line is lower than a number's.
	const TABLE_S = 0.98, TABLE_TOP = 430, TABLE_GAP = 56, TAG_RISE = 78;
	// Each table's verdict, in pixels as Clawd is drawn: a cross for the one written as typed, a tick
	// for the one drawn. It is the table's tag: the mark, then the words. It lands two beats after
	// its click, on the next bar's first beat, on the score's two chiptune notes for it (music.js).
	// In these takes the table's last cell is written
	// within those 1.2 seconds and its « comes after; a take whose table opens slower (the plugin
	// takes up to 1.4 seconds, durationOf in hooks/grow.ts) needs a later beat.
	const VERDICTS = [
		{ colour: '#c4533a', rows: ['XX...XX', 'XXX.XXX', '.XXXXX.', '..XXX..', '.XXXXX.', 'XXX.XXX', 'XX...XX'] },
		{ colour: '#4f9a64', rows: ['......XX', '.....XXX', '....XXX.', 'XX.XXX..', 'XXXXX...', '.XXX....', '..X.....'] },
	].map(({ colour, rows }) => ({ wide: rows[0].length, high: rows.length, cells: pixelRects(rows, colour) }));
	const JUDGED = PRESSED.map((at) => at + 2 * BEAT), VERDICT_PX = 7;
	/** Table `i`'s mark `since` seconds after its verdict landed: it springs in from a small scale. */
	function verdict(i, since) {
		const { wide, high, cells } = VERDICTS[i];
		return `<svg viewBox="0 0 ${wide} ${high}" width="${wide * VERDICT_PX}" height="${high * VERDICT_PX}" shape-rendering="crispEdges" style="transform:scale(${spring(since, 0.4, 1, 2.6, 7).toFixed(3)})">${cells}</svg>`;
	}
	function tables({ 'table-before': before, table: now }) {
		const sides = [before, now].map((take, i) => {
			const m = take.marks, last = replyOf(frameAt(m.end.t, take));
			const x = W / 2 + (i === 0 ? -TABLE_GAP / 2 - panelWidth(m.size.cols) * TABLE_S : TABLE_GAP / 2);
			return {
				take, x, cols: m.size.cols,
				// The rows the reply fills once open, in every frame, so a panel keeps its size while its stretch opens.
				rowsAt: (takeT) => { const frame = frameAt(takeT, take); return (frame.tabled ??= frame.rows.slice(last.first, last.to + 1)); },
				// The first screen the click changed.
				opened: take.frames.find((f) => f.t > m.open.t).t,
				// A panel as a camera on its rows: it has no title bar.
				click: { at: PRESSED[i], ...cellToScreen({ x, y: TABLE_TOP - BAR * TABLE_S, s: TABLE_S }, m.open.row - last.first, m.open.col) },
			};
		});
		const clicks = sides.map((side) => side.click);
		const draw = (t) => {
			panelsOnly();
			sides.forEach(({ take, x, cols, rowsAt, opened, click }, i) => {
				// Closed until its click lands, then the take's own seconds from the screen the click changed.
				const takeT = t < click.at ? take.marks.open.t : Math.min(take.marks.end.t, opened + t - click.at);
				const arrive = ease(span(t, 0.2 + 0.3 * i, 0.6 + 0.3 * i));
				place(dom.panels[i], rowsAt(takeT), { x, y: TABLE_TOP, s: TABLE_S, alpha: arrive, cols });
				const since = t - JUDGED[i];
				tag(dom.tags[i], x + 8, TABLE_TOP - TAG_RISE, verdict(i, since), COPY.judged[i], landed(since, 0, 0.08));
			});
			setCaption(COPY.table, COPY.tableSmall);
			pointTo(clicks, t);
			show('fade', 1 - span(t, 0, 0.35) + span(t, TABLES - 0.35, TABLES));
		};
		return { kind: 'custom', len: TABLES, draw, clicks, cues: { tables: [0], asTyped: [PRESSED[0]], drawn: [PRESSED[1]], wrong: [JUDGED[0]], right: [JUDGED[1]] } };
	}

	// --- stretches from the keyboard, in the take's second reply -----------------------------------------
	// Five scenes on one panel, a bar each: the reply as it stood, which ends as alt+↓ is pressed; the
	// letters over its phrases, which ends as one is typed; that phrase opening, which ends as alt+↑ is
	// pressed; the letters over each «, which ends as one is typed; and the phrase closing. A scene's
	// keys land as it ends (release.html), so each press is on a bar's first beat. The panel stands
	// between the caption and the keycaps: its top, the lowest its foot may reach, and the largest
	// scale it takes.
	const KEYS_TOP = 226, KEYS_FOOT = 836, KEYS_MOST = 1.45;
	function keyboard(take) {
		const m = take.marks, cols = m.size.cols;
		const after = (t) => take.frames.find((f) => f.t > t).t;
		// The take's last answered question and the reply under it, to the line that times it. The prompt
		// box under them starts with a ❯ too, and as of Claude Code 2.1.333 can hold a question the session
		// suggests.
		const cropOf = (frame) => {
			if (frame.keyCrop) return frame.keyCrop;
			const texts = textsOf(frame), done = lastDone(texts);
			const from = texts.findLastIndex((text, i) => i < done && /^❯\s+\S/.test(text));
			return (frame.keyCrop = frame.rows.slice(from, done + 1));
		};
		// The panel keeps the height the reply has while its phrase is open.
		const tall = cropOf(frameAt(m.letters2.t - 0.2, take)).length;
		const s = Math.min(KEYS_MOST, (KEYS_FOOT - KEYS_TOP) / panelHeight(tall)), x = (W - panelWidth(cols) * s) / 2;
		// A frame's rows at that height, kept on the frame, so a panel that shows the same frame again is not drawn again.
		const rowsAt = (takeT) => { const frame = frameAt(takeT, take); return (frame.keyRows ??= [...cropOf(frame), ...Array(tall).fill([])].slice(0, tall)); };
		const lettered = after(m.letters.t), opened = after(m.typed.t), relettered = after(m.letters2.t), shut = after(m.typed2.t);
		// A phrase opening or closing from take second `from`, shown as a take scene shows a growth
		// (evenFrame, kit.js, which reads this take), up to `until`.
		const len = 4 * BEAT;
		const stretching = (from, until) => {
			const scene = { from, to: from + len, a: 0, b: len, growth: STRETCH };
			return (k, t) => Math.min(until, evenFrame(scene, t).t);
		};
		const OPENS = COPY.keysSmall, SHUTS = COPY.keysShutSmall;
		// Each scene: the take second it shows `k` of the way through, `t` seconds in (a still, the
		// letters from their first frame to the letter typed, the phrase opening or closing); the keys pressed as it ends; the cue at its start, which after the first is the
		// press that ended the scene before; and the caption's small line.
		const parts = [
			{ shows: () => m.letters.t - 0.2, keys: ['⌥', '↓'], cue: 'keyboard', says: OPENS },
			{ shows: (k) => lerp(lettered, m.typed.t, k), keys: [m.typed.letter.toUpperCase()], cue: 'pressed', says: OPENS },
			{ shows: stretching(opened, m.letters2.t - 0.2), keys: ['⌥', '↑'], cue: 'typed', says: OPENS },
			{ shows: (k) => lerp(relettered, m.typed2.t, k), keys: [m.typed2.letter.toUpperCase()], cue: 'pressed', says: SHUTS },
			{ shows: stretching(shut, m.keyed.t - 0.1), cue: 'untyped', says: SHUTS },
		];
		const total = parts.length * len;
		return parts.map(({ shows, keys, cue, says }, i) => {
			const start = i * len;
			const draw = (t) => {
				panelsOnly();
				dom.panels[1].style.opacity = 0;
				place(dom.panels[0], rowsAt(shows(t / len, t)), { x, y: KEYS_TOP, s, alpha: 1, cols });
				setCaption(COPY.keys, says);
				// One fade in and one out over the five scenes.
				show('fade', 1 - span(start + t, 0, 0.35) + span(start + t, total - 0.35, total));
			};
			return { kind: 'custom', len, draw, keys, cues: { [cue]: [0] } };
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

	// --- the first change of this release, on a card: phrases that say their point -------------------
	// Two small panels, each one item of a reply's list as a closed stretch on its highlight: on the
	// left a short form that only announces its point, on the right the take's own, which states it.
	// The left one arrives on the card's second beat, the right one on its second bar.
	const CARD = 12 * BEAT, BEFORE = BEAT, NOW = 4 * BEAT;
	const PW = 800, PH = 230, LEFT = { x: 130, y: 470 }, RIGHT = { x: 990, y: 470 };
	// The closed stretch of the first reply that the card shows: the one on where the idea comes from,
	// whose words come from the facts in take.mjs's added instructions. It must sit in one run, on one row.
	const POINT = /Ted Nelson described in 1967/;
	const mini = (at, lines, highlight, opacity) => `<div style="position:absolute;left:${at.x}px;top:${at.y}px;width:${PW}px;height:${PH}px;box-sizing:border-box;padding:58px 44px 0;opacity:${opacity};`
		+ `background:var(--term);border-radius:22px;box-shadow:0 30px 80px rgba(30,20,10,.22);text-align:left;font:400 28px/1.75 var(--mono);color:var(--term-fg);white-space:pre">`
		+ lines.map((text, i) => `${i === 0 ? '<span style="color:#8d877d">- </span>' : '  '}<span style="background:${highlight};padding:5px 0">${text}</span>`).join('\n') + `</div>`;
	const badge = (at, text, style, opacity) => `<div style="position:absolute;left:${at.x}px;top:${at.y - 74}px;width:${PW}px;text-align:center;opacity:${opacity}">`
		+ `<span style="display:inline-block;padding:12px 26px;border-radius:999px;font:600 24px/1 var(--sans);letter-spacing:.04em;${style}">${text}</span></div>`;
	const label = (at, text, colour, opacity) => `<div style="position:absolute;left:${at.x}px;top:${at.y + PH + 34}px;width:${PW}px;text-align:center;opacity:${opacity};font:500 32px/1.3 var(--sans);color:${colour}">${text}</div>`;
	/** `text` in lines of at most `width` characters, broken at spaces. */
	const wrapped = (text, width) => text.split(' ').reduce((lines, word) => {
		if (lines.length > 0 && `${lines.at(-1)} ${word}`.length <= width) lines[lines.length - 1] += ` ${word}`;
		else lines.push(word);
		return lines;
	}, []);
	const stage = (...parts) => `<div style="position:relative;width:${W}px;height:${H}px">${parts.join('')}</div>`;
	const line = (cls, top, html, style = '') => `<div class="${cls}" style="position:absolute;top:${top}px;left:0;width:100%;${style}">${html}</div>`;
	/** The card for a closed stretch of the take, a run of its screen: its text, on its highlight. */
	const newCard = (stretch) => {
		const lines = wrapped(stretch.text.trim(), 38);
		return (t) => {
			// The left side shows first and dims as the right one arrives, each on its note; both are lit at the end.
			const right = landed(t, NOW, 0.3), left = landed(t, BEFORE, 0.3) * (1 - 0.55 * (right - ease(span(t, CARD - 1.6, CARD - 1.2))));
			return stage(
				line('kicker', 150, COPY.newKicker, 'margin:0'),
				line('big', 204, COPY.named, 'max-width:none;font-size:84px'),
				badge(LEFT, COPY.beforeBadge, 'background:#e4dfd4;color:#6f6a61', left), badge(RIGHT, COPY.afterBadge, 'background:var(--orange);color:#fff', right),
				mini(LEFT, COPY.beforeLabel, stretch.bg, left), mini(RIGHT, lines, stretch.bg, right),
				label(LEFT, COPY.before, 'var(--muted)', left), label(RIGHT, COPY.after, 'var(--ink)', right),
				line('fine', 860, COPY.trial, `margin:0;max-width:none;font-size:28px;opacity:${ease(span(t, NOW + 0.9, NOW + 1.4))}`),
			);
		};
	};

	/** When each new word of a stretch that opens from `t0` to `t1` is half open, for the score. */
	const popsOf = (pair, font, newFont, t0, t1) => planOf(pair, font, newFont).filter((u) => u.kind === 'new').map((u) => lerp(t0, t1, u.start + 0.2));

	// --- the cards: the refresher's title, the launch post, the turn to what changed, and the rest -----
	const firstCard = () => stage(
		line('kicker', 428, COPY.firstKicker, 'margin:0'),
		line('big', 476, COPY.first, 'max-width:none;font-size:128px'),
	);
	// The launch post, five bars. Each of its two counts runs up through a beat and lands on the next,
	// the card's third and fourth. From the second bar its comments pop in, each with its upvotes on a
	// badge that counts up, and the card's last six beats are left to read them.
	const LIKED = 20 * BEAT, COUNTED = [2 * BEAT, 3 * BEAT];
	// For each comment of COPY.said: where its centre is, its tilt in degrees, the size of its text,
	// and the beat it arrives on. Two arrive on a half beat, each right after the comment above it in
	// the thread, and the score gives a half beat its higher note. The two long ones arrive early, to
	// be read.
	const SAID = [[700, 492, -1.5, 58, 4], [450, 668, 2, 40, 4.5], [480, 884, -1.5, 34, 6], [1400, 890, 1.5, 36, 8], [1180, 690, -3, 40, 11], [1490, 452, 4, 44, 13], [1690, 566, -3, 44, 13.5]];
	const SAID_AT = SAID.map((placed) => placed[4] * BEAT);
	const arrow = (size, fill) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" style="display:block"><path d="M12 2 22 13h-6v9H8v-9H2z" fill="${fill}"/></svg>`;
	/** One of the post's counts, centred on `x`: it runs up to `number` through the beat before `at`, and rings as it lands. */
	function count(t, x, [number, word], at, mark = '') {
		const shown = Math.round(number * runUp(span(t, at - BEAT, at))).toLocaleString('en-US');
		return `<div style="position:absolute;left:${x}px;top:206px;transform:translate(-50%,0) scale(${t < at ? 1 : spring(t - at, 1.12, 1, 2.4, 8).toFixed(3)});display:flex;align-items:baseline;gap:18px;white-space:nowrap;opacity:${landed(t, at - BEAT, 0.12).toFixed(3)}">`
			+ `${mark}<span style="font:400 104px/1 var(--serif);letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--ink)">${shown}</span><span style="font:400 34px/1 var(--sans);color:var(--muted)">${word}</span></div>`;
	}
	// A comment's line height, and the seconds after it arrives between which it stretches open.
	const SAID_LEADING = 1.22, SAID_OPENS = [BEAT / 2, BEAT / 2 + STRETCH];
	/** How much of its room a line with no short form has, `p` of the way through its comment's stretch: such lines open first. */
	const roomAt = (p) => ease(clamp(p / 0.4));
	/** A word `p` of the way from `short` to `long`, which holds one run of letters more: they arrive one after another. */
	function drawnOut(short, long, p) {
		let kept = 0;
		while (kept < short.length && short[kept] === long[kept]) kept++;
		const end = long.length - (short.length - kept), more = [...long.slice(kept, end)];
		return long.slice(0, kept) + more.map((letter, i) => `<span style="display:inline-block;overflow:hidden;vertical-align:bottom;max-width:${clamp(p * more.length - i).toFixed(3)}em">${letter}</span>`).join('') + long.slice(end);
	}
	/**
	 * One line of a comment `p` of the way open, set in `font`: a [short, long] pair stretches as a
	 * phrase does (stretched, kit.js), a word that only gains letters draws them out, and a line with
	 * no short form opens from its middle, in height and in width.
	 */
	function saidLine([short, long], p, font) {
		if (short === '') {
			const room = roomAt(p), width = planOf(['', long], font, font).reduce((sum, word) => sum + word.width, 0);
			return `<div style="display:flex;justify-content:center;height:${(SAID_LEADING * room).toFixed(3)}em;opacity:${room.toFixed(3)};overflow:hidden">`
				+ `<span style="display:flex;justify-content:center;width:${(width * room).toFixed(2)}px;overflow:hidden;white-space:pre">${long}</span></div>`;
		}
		return /\s/.test(long) ? `<div class="stretching">${stretched([short, long], p, font, font)}</div>` : `<div>${drawnOut(short, long, p)}</div>`;
	}
	/**
	 * How far a comment's slip stands from its place, in pixels across and down, `p` of the way through
	 * its stretch, so that the words its short form showed stay where they are while the slip grows
	 * around them. A slip is centred on its place and each of its lines on the slip, so without this
	 * those words would slide as words open beside them and lines open above them.
	 */
	function heldBy(lines, p, font, size) {
		const at = lines.findIndex(([short, long]) => short !== '' && /\s/.test(long));
		if (at < 0) return [0, 0];
		const plan = planOf(lines[at], font, font), first = plan.findIndex((word) => word.kind === 'kept');
		const wide = (word, q) => word.width * (word.kind === 'kept' ? 1 : openAt(word, q));
		// The kept words' left edge from the middle of their line, and that line's middle from the slip's, in lines.
		const edge = (q) => plan.slice(0, first).reduce((sum, word) => sum + wide(word, q), 0) - plan.reduce((sum, word) => sum + wide(word, q), 0) / 2;
		const middle = (q) => {
			const rooms = lines.map(([short]) => (short === '' ? roomAt(q) : 1));
			return rooms.slice(0, at).reduce((sum, room) => sum + room, 0) + 0.5 - rooms.reduce((sum, room) => sum + room, 0) / 2;
		};
		return [edge(1) - edge(p), (middle(1) - middle(p)) * SAID_LEADING * size];
	}
	/**
	 * A comment as a paper slip that springs in at its beat, and on its corner its upvotes, which count
	 * up; the more it has, the longer they run. One given as lines arrives as its short forms, where
	 * those words will stay, and stretches open around them.
	 */
	function slip(t, [said, votes], [x, y, tilt, size, beat]) {
		const since = t - beat * BEAT, badged = since - 0.12;
		if (since < 0) return '';
		const font = `400 ${size}px/${SAID_LEADING} 'Newsreader', Georgia, serif`;
		// Stretching words are set at their measured widths, so such a slip keeps the font's own letter spacing.
		const stretches = Array.isArray(said), p = span(since, ...SAID_OPENS);
		const text = stretches ? said.map((line) => saidLine(line, p, font)).join('') : said;
		const [dx, dy] = stretches ? heldBy(said, p, font, size) : [0, 0];
		const shown = Math.round(votes * runUp(span(badged, 0, 0.25 + 0.25 * Math.log10(votes + 1))));
		return `<div style="position:absolute;left:${x}px;top:${y}px;transform:translate(-50%,-50%) rotate(${tilt}deg) scale(${spring(since, 0.6, 1, 2.2, 7).toFixed(3)}) translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px);opacity:${landed(since, 0, 0.08).toFixed(3)}">`
			+ `<div style="padding:.48em .8em .52em;border-radius:.55em;background:#fffdf8;box-shadow:0 18px 44px rgba(30,20,10,.13), 0 0 0 1px rgba(30,20,10,.07);font:${font};letter-spacing:${stretches ? 0 : '-.01em'};color:var(--ink);text-align:center;white-space:nowrap">${text}</div>`
			+ `<div style="position:absolute;right:-30px;top:-24px;display:flex;align-items:center;gap:7px;padding:9px 17px 9px 12px;border-radius:999px;background:var(--orange);color:#fff;font:600 ${Math.round(size * 0.3 + 16)}px/1 var(--sans);font-variant-numeric:tabular-nums;`
			+ `transform:rotate(${4 - tilt}deg) scale(${badged < 0 ? 0 : spring(badged, 0.4, 1, 2.6, 7).toFixed(3)})">${arrow(Math.round(size * 0.25 + 12), '#fff')}${shown}</div></div>`;
	}
	const likedCard = (t) => stage(
		line('big', 52, COPY.liked, 'max-width:none;font-size:112px'),
		count(t, 690, COPY.upvotes, COUNTED[0], `<span style="align-self:center;margin-right:-4px">${arrow(64, 'var(--orange)')}</span>`),
		count(t, 1290, COPY.comments, COUNTED[1]),
		line('small', 330, COPY.likedWhere, `margin:0;font-size:26px;opacity:${ease(span(t, 0.5, 0.9))}`),
		...COPY.said.map((comment, i) => slip(t, comment, SAID[i])),
	);
	const moreCard = (t) => stage(
		line('big', 420, COPY.more, 'max-width:none;font-size:118px'),
		line('small', 590, COPY.moreSmall, `margin:0;opacity:${ease(span(t, 0.5, 0.9))}`),
	);
	// More of what changed, two bars: a line on each beat from the card's second, and the rest of the
	// card to read them.
	const ALSO = 8 * BEAT, LISTED = COPY.also.map((_, i) => (1 + i) * BEAT);
	const alsoCard = (t) => stage(
		line('kicker', 310, COPY.alsoKicker, 'margin:0'),
		...COPY.also.map((what, i) => line('', 414 + i * 132, what,
			`text-align:center;font:400 76px/1.2 var(--serif);letter-spacing:-.01em;color:var(--ink);opacity:${landed(t, LISTED[i]).toFixed(3)}`)),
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
	function endCard(t) {
		// Clawd is pulled wide as the tagline opens and rings back as its last word finishes.
		const body = pulled(t, { from: CLICK, full: CLICK + 0.4, go: LET_GO, sx: 1.55, sy: 0.86 });
		const pose = t >= CHIRP && t < CHIRP + CHIRPS ? 'blink' : 'idle';
		const open = span(t, ...TAG_OPEN);
		return stage(
			clawdSvg({ pose, px: PX, x: W / 2 - 7 * PX, y: GROUND - 8 * PX, ...body }),
			line('big', 345, COPY.product, 'max-width:none;font-size:112px'),
			line('stretching', TAG_Y, `<span style="text-decoration:${open > 0 ? 'none' : 'underline'};text-decoration-thickness:2px;text-underline-offset:10px">${stretched(COPY.tagline, open, TAG, TAG, 'color:var(--orange)')}</span>`, `text-align:center;font:${TAG};color:var(--ink);opacity:${ease(span(t, 0.5, 0.9))}`),
			line('', 660, `<div class="mono" style="margin:0">${COPY.install}</div>`, `display:flex;justify-content:center;opacity:${ease(span(t, 0.9, 1.3))}`),
			line('small', 742, COPY.update, `margin:0;font:400 24px/1 var(--mono);opacity:${ease(span(t, 1.0, 1.4))}`),
			line('small', 796, COPY.where, `margin:0;font-size:28px;opacity:${ease(span(t, 1.1, 1.5))}`),
			line('small', 846, COPY.repo, `margin:0;font-size:28px;opacity:${ease(span(t, 1.2, 1.6))}`),
			line('fine', 905, COPY.fine, `margin:0;max-width:none;opacity:${ease(span(t, LET_GO + 0.6, LET_GO + 1.0))}`),
		);
	}

	window.CUT = {
		takes: ['plain', 'table', 'table-before'],
		pictures: DESKTOP_PICTURES,
		// music.js lays its bars on this beat.
		beat: BEAT,
		scenes(take, takes) {
			buildDom();
			for (const each of Object.values(takes)) hideHeader(each);
			const m = take.marks;
			const shot = (len, from, to, [big, small], rest = {}) => ({ kind: 'take', len, from, to, caption: big, small, ...framing(FIRST.s), ...rest });
			// Each growth starts at the first frame that changed after its press (changed, in kit.js), and
			// lasts as long as the figure that sounds with it.
			const grown = (mark, len, words, rest = {}) => shot(len, changed(mark.t), changed(mark.t) + len, words, { growth: STRETCH, ...rest });
			const SAME = [COPY.same, COPY.sameSmall(shortReply(take).words)], CLICKED = [COPY.click, COPY.clickSmall], BETWEEN = [COPY.between, COPY.betweenSmall];
			const CLOSING = [COPY.fold, ''], NEXT = [COPY.next, COPY.nextSmall];
			// The camera moves in while a phrase opens, and holds the question's row under the caption at
			// every scale. How long each opening and the closing are held. The take scenes together last
			// eight bars, with the three clicks on phrases at the start of the second, the fourth and the sixth.
			const NEAR = framing(1.6), CLOSER = framing(1.45), GROW = 6 * BEAT, SHUT = 4 * BEAT;
			// The second reply: when its first row shows, and when the line that times it does.
			const second = take.frames.find((f) => f.t > m.asked2.t && textsOf(f).filter((text) => text.startsWith('⏺')).length > 1).t;
			const timed = take.frames.find((f) => textsOf(f).filter((text) => DONE.test(text)).length > 1).t;
			const pops = popsOf(COPY.tagline, TAG, TAG, ...TAG_OPEN);
			if (pops.some((t) => Math.abs(t / (BEAT / 2) - Math.round(t / (BEAT / 2))) > 0.01)) throw new Error(`the tagline's new words are half open at ${pops.map((t) => t.toFixed(2)).join(', ')} s into the end card, not on eighth notes: change TAG_OPEN`);
			const stretch = frameAt(m.replied.t + 0.3).rows.flat().find((run) => run.bg && POINT.test(run.text));
			if (stretch === undefined) throw new Error(`the first reply shows no highlighted phrase that matches ${POINT}`);
			return [
				{ kind: 'card', len: 4 * BEAT, html: firstCard, cues: { first: [0] } },
				intro(takes),
				shot(4 * BEAT, m.replied.t + 0.3, m.open1.t, SAME, { cutIn: true, click: m.open1, cues: { reply: [0] } }),
				grown(m.open1, GROW, CLICKED, { ...NEAR, cues: { open: [0] } }),
				shot(2 * BEAT, changed(m.open1.t) + GROW, m.open2.t, CLICKED, { ...NEAR, click: m.open2 }),
				grown(m.open2, GROW, BETWEEN, { ...NEAR, cues: { open: [0] } }),
				shot(2 * BEAT, changed(m.open2.t) + GROW, m.close.t, BETWEEN, { ...CLOSER, click: m.close }),
				grown(m.close, SHUT, CLOSING, { ...CLOSER, cues: { shut: [0] } }),
				shot(1.5 * BEAT, m.asked2.t + 0.3, second - 0.1, NEXT, CLOSER),
				shot(2.5 * BEAT, second - 0.1, timed - 0.05, NEXT, CLOSER),
				shot(4 * BEAT, m.replied2.t - 0.2, m.replied2.t, NEXT, CLOSER),
				{ kind: 'card', len: LIKED, html: likedCard, cues: { liked: [0], counted: COUNTED, said: SAID_AT } },
				{ kind: 'card', len: 4 * BEAT, html: moreCard, cues: { more: [0] } },
				...keyboard(take),
				desktop(),
				styles(take),
				{ kind: 'card', len: CARD, html: newCard(stretch), cues: { card: [0], label: [BEFORE], point: [NOW] } },
				tables(takes),
				{ kind: 'card', len: ALSO, html: alsoCard, cues: { also: [0], listed: LISTED } },
				{ kind: 'card', len: 12 * BEAT, html: endCard, clicks: [{ at: CLICK, x: W / 2, y: TAG_Y + 30 }], boings: [LET_GO],
					cues: { end: [0], tagline: [CLICK], pops, chirp: [CHIRP] } },
			];
		},
	};
})();
