import fs from 'node:fs';
import path from 'node:path';

/**
 * 079 #674: the setup must not tell the operator that the password reset tool is there without having checked that it is.
 *
 * Found in review of #668, and the same class as #609 and #686's cousin: a box that states something the setup did not verify. Three gaps in one step:
 *
 *  - `reset-admin.ps1` was never checked, and `reset-admin.cmd` only starts it, so a copy that dropped the script still reported the tool in place;
 *  - the shortcut box said "The tool itself is there" without consulting what the copy check found, so a missing tool was announced as present;
 *  - the shortcut was written even when the tool was incomplete, pointing the Start menu at a file that does not exist.
 *
 * The recovery-code box had the same problem one step earlier: it ended with "This setup puts the tool in $ClinicHost\bin" before the tool was copied.
 *
 * These are structural assertions over the installer source, because the installer needs Windows to run. They fail on the version this was written against
 * and pass on the fix, which is the property that matters: each one names a sentence or an order, not a substring that could survive a rewrite.
 */
const INSTALLER = path.resolve(__dirname, '../../../desktop/installer/installer.nsh');
const MESSAGES = path.resolve(__dirname, '../../../desktop/installer/setup-messages.nsh');

const installer = fs.readFileSync(INSTALLER, 'utf8');
const messages = fs.readFileSync(MESSAGES, 'utf8');

/** The body of one `Function` in the installer, so an assertion cannot be satisfied by a line in a different step. */
const functionBody = (name: string): string => {
  const start = installer.indexOf(`Function ${name}`);
  expect(start).toBeGreaterThan(-1);
  const end = installer.indexOf('FunctionEnd', start);
  return installer.slice(start, end);
};

const resetTool = functionBody('WriteResetTool');
const recoveryCode = functionBody('WriteRecoveryCode');

describe('the setup states the reset tool is there only after checking it (#674)', () => {
  it('checks all three files, not the one that starts the others', () => {
    // `reset-admin.cmd` is a launcher; without the script beside it the tool does not run.
    for (const file of ['reset-admin.cmd', 'reset-admin.ps1', 'recovery-code-acl.ps1']) {
      expect(resetTool).toMatch(new RegExp(`\\$\\{IfNot\\} \\$\\{FileExists\\} "\\$ClinicHost\\\\bin\\\\${file.replace(/\./g, '\\.')}"`));
    }
  });

  it('does not write a shortcut to a file that is not there', () => {
    const guard = resetTool.indexOf('$ResetToolMissing != ""');
    const shortcut = resetTool.indexOf('new-elevated-shortcut.ps1');
    expect(guard).toBeGreaterThan(-1);
    expect(shortcut).toBeGreaterThan(guard);
    // The incomplete branch returns before the shortcut step, rather than falling through to it.
    const incompleteBranch = resetTool.slice(guard, shortcut);
    expect(incompleteBranch).toMatch(/\bReturn\b/);
  });

  it('names what is missing instead of saying the tool is there', () => {
    // The box that used to say "the tool itself is there" is only reachable when the tool is complete.
    const shortcutBox = resetTool.indexOf('$(MsgResetShortcut)');
    const guard = resetTool.indexOf('$ResetToolMissing != ""');
    expect(shortcutBox).toBeGreaterThan(guard);
    // And the incomplete branch has a box of its own, carrying the list of what did not arrive.
    const incompleteBranch = resetTool.slice(guard, resetTool.indexOf('new-elevated-shortcut.ps1'));
    expect(incompleteBranch).toContain('$(MsgResetToolMissing)');
    expect(incompleteBranch).toContain('$ResetToolMissing');
  });

  it('declares its variables only in the pass that uses them', () => {
    // electron-builder compiles with `-WX`, and a variable declared for the setup but unreferenced in the uninstaller's pass is `warning 6001` and a
    // failed build - which is how the first version of this fix arrived. Both declarations live inside `!ifndef BUILD_UNINSTALLER`.
    for (const name of ['ResetToolMissing', 'ResetToolNote']) {
      const declaration = installer.indexOf(`Var ${name}`);
      expect(declaration).toBeGreaterThan(-1);
      const guard = installer.lastIndexOf('!ifndef BUILD_UNINSTALLER', declaration);
      expect(guard).toBeGreaterThan(-1);
      expect(installer.indexOf('!endif', guard)).toBeGreaterThan(declaration);
    }
  });

  it('says it in both languages', () => {
    expect(messages).toMatch(/LangString MsgResetToolMissing \$\{LANG_ENGLISH\} "[^"]*\$ResetToolMissing/);
    expect(messages).toMatch(/LangString MsgResetToolMissing \$\{LANG_ARABIC\} "[^"]*\$ResetToolMissing/);
  });

  it('copies the tool before the box that names where it is', () => {
    // The recovery-code box ends with a sentence about the tool. It can only be true if the copy and its check have already run - so the call is the
    // function's first action, not something further down that a second branch happens to reach first.
    const copy = recoveryCode.indexOf('Call WriteResetTool');
    const firstBranch = recoveryCode.search(/\$\{If\}/);
    expect(copy).toBeGreaterThan(-1);
    expect(firstBranch).toBeGreaterThan(-1);
    expect(copy).toBeLessThan(firstBranch);
  });

  it('lets the recovery-code sentence follow the check rather than asserting it', () => {
    // The sentence is a variable set by WriteResetTool in both of its branches: what was copied, or what is missing.
    expect(resetTool).toContain('StrCpy $ResetToolNote "This setup puts the reset tool in $ClinicHost\\bin: run reset-admin.cmd there, and Windows asks for administrator rights when it does."');
    expect(resetTool).toContain('StrCpy $ResetToolNote "The tool that uses this code could not be copied onto this computer: $ResetToolMissing');
    expect(messages).toMatch(/LangString MsgRecoveryCode \$\{LANG_ENGLISH\} "[^"]*\$ResetToolNote"/);
    expect(messages).toMatch(/LangString MsgRecoveryCode \$\{LANG_ARABIC\} "[^"]*\$ResetToolNote"/);
  });
});
