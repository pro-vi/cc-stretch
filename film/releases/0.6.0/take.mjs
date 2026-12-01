// Records the takes of the 0.6.0 film, each a real session. `plain` and `main` ask what cc-stretch
// is and where the idea comes from, under the same added instructions, which tell them what the
// README and the LICENSE say. `plain` runs without the plugin, in a pane tall enough to hold the whole
// reply, so the film can show all of it at once. `main` runs with the plugin: it opens the style
// toolbar and picks the tinted highlight with no marks, asks, opens two stretches of the reply, closes
// the first, asks how to install it, puts a letter over each phrase with alt+↓ and types the letter of
// one in the second reply, closes that one with alt+↑ and its letter, tries other styles on the
// toolbar, back to the one it began with, and last opens every phrase of the first reply, so the film
// can count the words that reply holds in all. Nothing is saved, so no setting changes. `table` and `table-before` ask for one stretch whose long
// form holds a table and open it: the first with this repo's plugin, the second with release 0.5.6,
// which wrote a table as typed. For that one, put the release's plugin where BEFORE names:
//   mkdir -p film/out/releases/0.6.0/plugin-0.5.6
//   git archive v0.5.6 .claude-plugin commands hooks types | tar -x -C film/out/releases/0.6.0/plugin-0.5.6
// Writes out/releases/0.6.0/take-plain, take, take-table and take-table-before.
//   node film/releases/0.6.0/take.mjs          all four, one after the other
//   node film/releases/0.6.0/take.mjs table    one of them
// The film opens on the two replies side by side, and on the one with the plugin with every phrase
// open, and a reply differs from one session to the next: record `plain` and `main` a few times,
// moving each recording's folder aside before the next, and keep the pair where the reply with the
// plugin, every phrase open, says what the plain one says. Among such pairs, keep the one whose plain
// reply is longest.
// The film also shows pictures of one reply in the Claude desktop app, which no script here makes:
// out/releases/0.6.0/pictures/desktop-closed.png, then desktop-a0.png and on for the steps of its
// third item growing open, and desktop-b0.png and on for its first. As done with Claude desktop
// 7.37095.0, whose sessions ran Claude Code 2.1.331: in a session of the desktop app, with its
// sidebar and side panel hidden, ask "Which four core pieces of Effect should I learn first?";
// record the window while clicking the reply's third item and then its first. Cut desktop-closed
// from a frame before the first click. For each click, sample the recording thirty times a second
// from the first frame in which the reply changed, and keep each picture that differs from the one
// before it: DESK_STEPS in cut.js holds, in thirtieths of a second, when each first shows. A
// picture caught while the app was mid-paint (letters of two states at once) is left out. Each
// picture runs from under the question to the foot of the prompt box. The crop below fits that
// reply in a window of 1244 by 844 points, recorded at twice that size with a margin of 68 pixels
// on each side; another reply or window needs its own, and PICTURE in cut.js is the crop's size,
// as LINKED there is each click's place on it.
//   ffmpeg -ss <seconds> -i <recording> -frames:v 1 -vf crop=1980:1056:320:540 desktop-closed.png
//   ffmpeg -ss <first change> -t 1.4 -i <recording> -vf fps=30,crop=1980:1056:320:540 step-%02d.png
import { ALT_DOWN, ALT_UP, REPO, sleep, startTake } from '../../recorder.mjs';

const OUT = `${REPO}/film/out/releases/0.6.0`;
// The demo session reads the person's own instructions too; the first sentences keep the take to the
// feature. The rest is what the README and the LICENSE say of the plugin, which Claude would
// otherwise have to guess.
const APPEND = 'This session is a recorded product demo for a general audience. Write in English only, answer from the question alone without using any tools, and do not end replies with a status block or any closing summary. Answer the question asked, and leave setup and settings for when they are asked about. '
	+ 'Facts about cc-stretch, for a question about it from someone who has never used it: it is a plugin for Claude Code. With it, Claude\'s replies arrive short, and each marked phrase grows in place when clicked: new words open up around the words already read, which never move. A click on the « after an opened phrase shrinks it back. Claude is told which phrases the reader opened, so it does not assume the rest was read. '
	+ 'The idea is stretchtext, which Ted Nelson described in 1967; it never caught on, because someone had to write every level of a text by hand, which a language model now does. '
	+ 'To install it, run /plugin install cc-stretch --marketplace pro-vi/cc-stretch in a Claude Code session, then /tui fullscreen, because clicks in the terminal need the fullscreen layout. '
	+ '/cc-stretch:style opens a toolbar that changes how the phrases are marked: underlined, bold, italic, one highlight colour, or a tint of its own for each phrase. alt+↓ puts a letter over each phrase, to open it from the keyboard. '
	+ 'Claude writes every level up front, so a reply costs about as many tokens as before: the reader reads less, and does not pay less. It is open source under the MIT licence, at github.com/pro-vi/cc-stretch.';
const QUESTION = 'What is cc-stretch, and where does the idea come from?';
const FOLLOW_UP = 'So how do I install it?';
// The order the plugin hands out letters in: the newest reply's stretches first, in reading order.
const LETTERS = 'asdfghjklqwertyuiopzxcvbnm';
// The fourth swatch, a deep purple, as the screen reports its background.
const PURPLE = 'rgb(75,59,107)';

// What the two table takes are asked to write: the same words, so the two screens differ only in how
// the plugin draws them.
const TABLE = 'For a rendering check, reply with exactly one stretch and nothing else. Its short form: "0.6.0 fixes labels, tables and jumpy openings." Its long form, all of it inside the stretch, before the closing braces: the sentence "cc-stretch 0.6.0 fixes labels, tables and jumpy openings." then a blank line, then a markdown table with the columns Change, Before and Now and the rows: Phrases, sometimes only a label, say their point; Tables, written as typed, drawn as tables; Openings, text jumped a cell, nothing jumps.';
const BEFORE = `${OUT}/plugin-0.5.6`;

/** A take at 60 columns, so two of them stand side by side in the film: the reply, then its one stretch opened. */
async function table(out, plugin) {
	const take = await startTake({ out, append: 'Write exactly the reply asked for, in English, with no tools and no closing block.', cols: 60, rows: 36, plugin });
	try {
		await take.ready();
		await take.ask(TABLE);
		await sleep(2000);
		const stretch = take.pressables().find((p) => p.text.trim() !== '«');
		if (stretch === undefined) throw new Error(`the reply shows no closed stretch:\n${take.text()}`);
		// A table row under the reply's first row, as typed or in a frame: the film needs it inside the stretch.
		const tableRows = () => take.text().split('\n').slice(stretch.row + 1).filter((row) => /^\s*[|│]/.test(row)).length;
		if (tableRows() > 0) throw new Error(`the table stands outside the stretch:\n${take.text()}`);
		await take.click('open', stretch);
		await take.settle(1500, 15000);
		await sleep(2000);
		if (tableRows() === 0) throw new Error(`the opened stretch shows no table:\n${take.text()}`);
		take.mark('end');
	} finally {
		await take.finish();
	}
}

async function plain() {
	// 150 rows: at 80 columns a reply of about 1,000 words still fits on one screen.
	const take = await startTake({ out: `${OUT}/take-plain`, append: APPEND, cols: 80, rows: 150, plugin: null });
	try {
		await take.ready();
		await take.ask(QUESTION);
		await sleep(1500);
		take.mark('end');
	} finally {
		await take.finish();
	}
}

async function main() {
	// 60 rows: the first reply with every phrase open, the second reply with its phrase open, and the
	// toolbar all stay on one screen, so nothing scrolls and every row keeps its place through the take.
	// rowOf stops the take if a question has left the screen.
	const take = await startTake({ out: `${OUT}/take`, append: APPEND, cols: 80, rows: 60 });
	const lines = () => take.text().split('\n');
	const toolbarRow = (label) => lines().find((r) => r.startsWith(label)) ?? '';
	/** Where `word` sits on the toolbar row that starts with `label`, to click it. */
	function onToolbar(label, word) {
		const rows = lines(), row = rows.findIndex((r) => r.startsWith(label));
		const col = row < 0 ? -1 : rows[row].indexOf(word, label.length);
		if (col < 0) throw new Error(`no "${word}" on the ${label.trim()} row:\n${take.text()}`);
		return { row, col, end: col + word.length };
	}
	/**
	 * Clicks a word on the toolbar, then waits for its row to show it chosen, as `[word]`, or no longer
	 * so, and the screen to be still. Before the first reply the session reads a click as a cell
	 * (Claude Code 2.1.332), which `inCells` sends.
	 */
	async function pressToolbar(name, label, word, { isChosen = true, inCells = false } = {}) {
		await take.click(name, onToolbar(label, word), inCells);
		await take.waitFor(() => toolbarRow(label).includes(`[${word}]`) === isChosen, 10000, `${word} to be ${isChosen ? 'chosen' : 'let go'}`);
		await take.still();
		await sleep(1100);
	}
	// Under the tinted highlight with no marks, a closed stretch is a phrase on a colour of its own,
	// between the question and the toolbar.
	/** The row a question stands on, which must still be on screen. */
	const rowOf = (question) => {
		const row = lines().findIndex((r) => r.startsWith(`❯ ${question}`));
		if (row === -1) throw new Error(`"${question}" is no longer on screen:\n${take.text()}`);
		return row;
	};
	const closed = () => {
		const from = rowOf(QUESTION), to = lines().findIndex((r) => r.startsWith('marks '));
		return take.highlighted().filter((p) => p.row > from && p.row < to);
	};
	/** Presses `keys`, marks it as `name`, and gives the letters it put on the second reply, in the order the plugin hands them out. */
	const lettersOver = async (name, keys) => {
		const letters = await take.press(name, keys), asked = rowOf(FOLLOW_UP);
		return letters.filter((l) => l.row > asked).sort((a, b) => LETTERS.indexOf(a.letter) - LETTERS.indexOf(b.letter));
	};
	const isAfter = (p, q) => p.row > q.row || (p.row === q.row && p.col > q.col);
	/** The closed stretches that are items of a list: the row's text before the stretch is only a list marker. */
	const items = () => {
		const rows = lines();
		return closed().filter((p) => /^\s*(?:\d+[.)]|[-•*])\s*$/.test(rows[p.row].slice(0, p.col)));
	};
	try {
		await take.ready();
		// The toolbar stays up through the take: a style it tries is drawn at once and kept while it is open.
		await take.type('/cc-stretch:style');
		await sleep(700);
		take.send('\r');
		await take.waitFor(() => /^highlight\s+\[no highlight\] colour tinted/m.test(take.text()), 15000, 'the toolbar');
		await take.still();
		await pressToolbar('tint', 'highlight ', 'tinted', { inCells: true });
		await pressToolbar('noMarks', 'marks ', 'underline', { isChosen: false, inCells: true });

		await take.ask(QUESTION);
		await sleep(2500);
		if (closed().length < 2) throw new Error(`the reply shows fewer than two tinted stretches:\n${take.text()}`);
		// A list's second item, or the first stretch if the list has none, then the longest stretch after
		// it: among the items when the list has more than two, else among all stretches.
		const list = items();
		const first = list[1] ?? closed()[0];
		await take.click('open1', first);
		await take.settle(1500, 15000);
		await sleep(2200);
		// What the first click added moved the rows under it, so the stretches are read again.
		const later = (list.length > 2 ? items() : closed()).filter((p) => isAfter(p, first));
		const second = later.reduce((best, p) => (p.text.length > best.text.length ? p : best), later[0]);
		if (second === undefined) throw new Error(`no closed stretch after the first one opened:\n${take.text()}`);
		await take.click('open2', second);
		await take.settle(1500, 15000);
		await sleep(2200);
		// The first closer on screen closes the first stretch opened, which stands above the second. A
		// closer is a « in a colour; one among a long form's own words is drawn plain.
		const closer = take.screen().flatMap((runs, row) => runs.filter((run) => run.text.trim() === '«' && run.fg !== null).map((run) => ({ row, col: run.col + run.text.indexOf('«') })))[0];
		if (closer === undefined) throw new Error(`no « on screen:\n${take.text()}`);
		await take.click('close', { ...closer, end: closer.col + 1 });
		await take.settle(1500, 15000);
		await sleep(1800);
		await take.ask(FOLLOW_UP, '2');
		await sleep(2500);

		// Letters over the phrases, and the letter of one in the second reply typed, as a reader choosing
		// would: its second list item's, or failing a list its first phrase's.
		const letters = await lettersOver('letters', ALT_DOWN);
		const lettered = lines();
		const listed = letters.filter((l) => /^\s*(?:[-*+]|\d+[.)])\s/.test(lettered[l.row] ?? ''));
		const pick = listed[1] ?? letters[0];
		if (pick === undefined) throw new Error(`alt+down put no letter on the second reply:\n${take.text()}`);
		await sleep(1400);
		take.mark('typed', pick);
		await take.type(pick.letter);
		await take.settle(1500, 15000);
		await sleep(2200);
		// Letters over each «, and the letter of the second reply's typed: it closes what the first letter opened.
		const [shut] = await lettersOver('letters2', ALT_UP);
		if (shut === undefined) throw new Error(`alt+up put no letter on the second reply:\n${take.text()}`);
		await sleep(1400);
		take.mark('typed2', shut);
		await take.type(shut.letter);
		await take.settle(1500, 15000);
		await sleep(1800);
		take.mark('keyed');

		// Other styles, one click each, and back to the tinted highlight with no marks.
		await pressToolbar('colour', 'highlight ', 'colour');
		const highlightRow = lines().findIndex((r) => r.startsWith('highlight '));
		const purple = take.screen()[highlightRow]?.find((run) => run.bg === PURPLE);
		if (purple === undefined) throw new Error(`no purple swatch on the highlight row:\n${take.text()}`);
		await take.click('swatch', { row: highlightRow, col: purple.col, end: purple.col + 2 });
		await take.settle(600, 10000);
		await sleep(1100);
		await pressToolbar('underline', 'marks ', 'underline');
		await pressToolbar('none', 'highlight ', 'no highlight');
		await pressToolbar('bold', 'marks ', 'bold');
		await pressToolbar('tinted', 'highlight ', 'tinted');
		await pressToolbar('unbold', 'marks ', 'bold', { isChosen: false });
		await pressToolbar('bare', 'marks ', 'underline', { isChosen: false });
		await sleep(1200);
		take.mark('end');

		// Every phrase of the first reply opened, a click each, those inside an opened one too.
		const folded = () => { const asked = rowOf(FOLLOW_UP); return closed().filter((p) => p.row < asked); };
		for (let clicks = 1; folded().length > 0; clicks++) {
			if (clicks > 20) throw new Error(`the first reply still holds a closed stretch after 20 clicks:\n${take.text()}`);
			await take.click(`unfold${clicks}`, folded()[0]);
			await take.settle(1200, 15000);
			await sleep(400);
		}
		await sleep(800);
		take.mark('unfolded');
	} finally {
		await take.finish();
	}
}

const only = process.argv[2];
if (only !== undefined && !['plain', 'main', 'table', 'table-before'].includes(only)) throw new Error('usage: take.mjs [plain|main|table|table-before]');
if (only === undefined || only === 'plain') await plain();
if (only === undefined || only === 'main') await main();
if (only === undefined || only === 'table') await table(`${OUT}/take-table`, REPO);
if (only === undefined || only === 'table-before') await table(`${OUT}/take-table-before`, BEFORE);
