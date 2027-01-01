import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * T029 (079 WP-06): what the two join pages offer, and to whom.
 *
 * The owner met the one-page version on 1 January 2027, on the 0.1.1 build: the address box and the pairing-code box were drawn in both modes, with
 * the code's explanation under them whatever answer was chosen, and the leave function read neither of them in host mode. So a person installing the
 * computer that holds the clinic could type an address and a code, press Next, and have both dropped without a word - and the page looked as though
 * it had asked.
 *
 * The shape that replaces it is two pages, and these are the properties that make the split real rather than cosmetic. A field that is created and
 * then hidden is still in the wizard and in the tab order, so "hidden" is not one of the things asserted here: the host's page must create no box at
 * all, and the page that does create them must be one a host never reaches.
 *
 * Checked as source, because that is what runs on a Linux job: `windows-installer-pages.yml` drives the compiled pages and photographs them, and
 * that is the other half of this.
 */
const page = readFileSync(new URL('../installer/join-page.nsh', import.meta.url), 'utf8');
const lib = readFileSync(new URL('../installer/join-lib.ps1', import.meta.url), 'utf8');
/** The instructions only: a comment that describes a page is prose, not the page. */
const code = (text) => text
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith(';'))
  .join('\n');
const instructions = code(page);

/** One function's body, by name, from `Function <name>` to its `FunctionEnd`. */
const body = (name) => {
  const found = new RegExp(`Function ${name}\\b[\\s\\S]*?\\nFunctionEnd`).exec(instructions)?.[0];
  assert.ok(found, `join-page.nsh has no Function ${name}`);
  return found;
};

test('the page that asks what this computer is offers no box at all', () => {
  const create = body('JoinPageCreate');
  assert.doesNotMatch(create, /NSD_CreateText|NSD_CreatePassword|NSD_CreateNumber/, 'a machine that holds the clinic has no address and no code to type, so this page draws no field - not even one that is hidden afterwards');
  assert.match(create, /NSD_CreateRadioButton/, 'the two answers are what the page is for');
});

test('the host is told its own address, so hiding the field does not hide the value', () => {
  const note = body('JoinPageNoteUpdate');
  assert.match(note, /\$\(JoinHostNote\) \$\{CLINIC_ADDRESS\}/, 'the answer "this computer holds the clinic" does not say the address it will answer at');
  assert.match(note, /\$\(JoinWorkstationNote\)/, 'the other answer says nothing about what the next page asks');
  // And the sentence follows the choice, rather than both being drawn and one hidden: a page says one thing at a time.
  const create = body('JoinPageCreate');
  assert.match(create, /\$\{NSD_OnClick\} \$JoinHostRadio JoinPageNoteUpdate/);
  assert.match(create, /\$\{NSD_OnClick\} \$JoinWorkstationRadio JoinPageNoteUpdate/);
});

test('the two fields live on a page a host never reaches', () => {
  const create = body('JoinDetailsPageCreate');
  const abort = create.indexOf('${If} $ClinicIsWorkstation != "1"');
  const firstField = create.search(/NSD_CreateText/);
  assert.ok(abort > 0, 'the workstation page is drawn whatever this machine is');
  assert.ok(firstField > abort, 'the page creates a field before it decides whether it should exist');
  assert.match(create.slice(abort, firstField), /Abort/, 'the page decides to be absent and does not abort');
  assert.equal((create.match(/NSD_CreateText/g) ?? []).length, 2, 'the workstation types exactly two things: the clinic address and the pairing code');
});

test('a host answer clears what a workstation answer left behind', () => {
  const leave = body('JoinPageLeave');
  const hostBranch = leave.slice(leave.indexOf('${Else}'));
  assert.match(hostBranch, /StrCpy \$ClinicIsWorkstation ""/, 'choosing the host leaves the workstation flag set');
  assert.match(hostBranch, /StrCpy \$ClinicJoinAddress ""/, 'an address typed before the answer changed survives the page');
  assert.match(hostBranch, /StrCpy \$ClinicJoinCode ""/, 'a pairing code typed before the answer changed survives the page');
});

test('the joining machine cannot leave its page without both answers', () => {
  const leave = body('JoinDetailsPageLeave');
  for (const [message, what] of [['JoinAddressMissing', 'address'], ['JoinCodeMissing', 'code']]) {
    assert.ok(leave.includes(`$(${message})`), `the page does not refuse an empty ${what}`);
  }
  // The address is held to the rule the join applies, on the page rather than at the install's last step: an address the join will refuse is a
  // setup that copies the program and then fails.
  const check = leave.indexOf('Call JoinAddressProblem');
  const refusal = leave.indexOf('$(JoinAddressBadShape)');
  assert.ok(check > 0, 'the page accepts any address that is not empty');
  assert.ok(refusal > check, 'the page finds a bad address and carries on');
});

test('the address rule on the page is the rule the join applies', () => {
  const rule = body('JoinAddressProblem');
  // The scheme, compared the way PowerShell's `-match` compares it: case-insensitively, which is why this is a `StrCmp`.
  assert.match(rule, /\$\{If\} \$R2 != "https:\/\/"/, 'the page does not require the https scheme');
  // A trailing slash is trimmed before the rule looks, exactly as `Test-JoinAddress` trims it: the two ends agree on what a trailing slash means.
  assert.match(rule, /StrCpy \$R2 \$ClinicJoinAddress 1 -1[\s\S]*StrCpy \$ClinicJoinAddress \$ClinicJoinAddress -1/, 'the page does not treat a trailing slash the way the join does');
  // And the characters a host may not contain are the ones the join's own regex forbids: a path, a space and credentials. The query and fragment
  // characters are refused here as well, because `address-rules.js` refuses them when the shell reads the record - an address carrying one is a
  // workstation that installs and then opens nothing.
  const set = /IsInSet "([^"]*)" "\$R1"/.exec(rule)?.[1];
  assert.ok(set, 'the page walks the address with no set of characters to refuse');
  for (const character of ['/', '@', ' ']) {
    assert.ok(set.includes(character), `the page allows ${JSON.stringify(character)} in a host, which the join refuses`);
  }
  assert.match(lib, /if \(\$trimmed -notmatch '\^https:\/\/\[\^\/\\s@\]\+\$'\)/, 'join-lib.ps1 no longer applies the rule this page was written to match: change the page with it');
});

test("the photographed-page marker is the page's own opening line, in both languages", () => {
  // The probe recognises the workstation's page by a sentence from it (`$PageMarkers['join']` in `capture-pages.ps1`). The two agree only because
  // they are edited together, so this holds one to the other: a rewording that moves the page's line and not the marker would leave the arm
  // failing on a page it never recognised, and a marker that no longer appears in the page would fail it just as loudly for the wrong reason.
  const probe = readFileSync(new URL('../installer/capture-pages.ps1', import.meta.url), 'utf8');
  const marker = /^\s*'join'\s*=\s*@\('([^']*)',\s*'([^']*)'\)/m.exec(probe);
  assert.ok(marker, "capture-pages.ps1 has no 'join' marker");
  const intro = body('JoinDetailsPageCreate');
  const opening = /\$\(JoinDetailsIntro\)/.test(intro);
  assert.ok(opening, "the workstation's page no longer draws $(JoinDetailsIntro), so the marker names a sentence the page does not say");
  const strings = readFileSync(new URL('../installer/setup-messages.nsh', import.meta.url), 'utf8');
  const declared = (language) => new RegExp(`LangString JoinDetailsIntro \\$\\{LANG_${language}\\} "([^"]*)"`).exec(strings)?.[1] ?? '';
  const [arabic, english] = [declared('ARABIC'), declared('ENGLISH')];
  assert.ok(arabic && english, 'JoinDetailsIntro is not declared in both languages');
  assert.ok(arabic.includes(marker[1]), `the Arabic marker "${marker[1]}" is not in the Arabic line "${arabic}"`);
  assert.ok(english.includes(marker[2]), `the English marker "${marker[2]}" is not in the English line "${english}"`);
});

test('a silent install that names half a join is refused rather than installed as a host', () => {
  const installer = code(readFileSync(new URL('../installer/installer.nsh', import.meta.url), 'utf8'));
  const silent = installer.slice(installer.indexOf('ReadEnvStr $ClinicJoinAddress "KELANCARE_JOIN_ADDRESS"'));
  const refusal = silent.slice(0, silent.indexOf('${If} $ClinicIsWorkstation == "1"'));
  assert.match(refusal, /KELANCARE_JOIN_ADDRESS was given with no KELANCARE_JOIN_CODE/);
  assert.match(refusal, /KELANCARE_JOIN_CODE was given with no KELANCARE_JOIN_ADDRESS/);
  assert.match(refusal, /SetErrorLevel 14/, 'the refusal does not fail the run');
});
