<#
  The wizard's pages, photographed.

  Why this exists: an NSIS page is drawn by Windows, not by the script that describes it, so a label that reads correctly in
  `backup-page.nsh` can be clipped by its control or reordered by the bidirectional algorithm on screen - and no compiler, test or log
  can see either. The owner sent a photograph of the backup page whose key-folder label had lost the words after "USB" (#912), and that
  photograph is the only place the fault has ever been visible.

  So this drives the real wizard - `installer/harness.nsi`, which compiles the same pages, in the same order, with the same compiler as
  the build - and saves one PNG per page. It is not an assertion: it produces the picture a person would look at, and the job that runs
  it uploads them. What it must not do is install anything: the harness carries no payload, and this stops on the page it was asked for.

  `-Pages` names the pages to stop after, in the order the wizard asks them: welcome, directory, joinmode, join, clinic, specialty, backup, finish.
  `joinmode` and `join` exist only in a harness built with `CAPTURE_JOIN_PAGE` (T029, 079 WP-06): the question that decides what this computer is,
  and the page a machine that joins another clinic answers after it.
#>
param(
  [Parameter(Mandatory)][string]$Exe,
  [Parameter(Mandatory)][string]$Out,
  [string]$Prefix = 'page',
  [string[]]$Pages = @('welcome', 'directory', 'clinic', 'specialty', 'backup'),
  # #912: the harness built with `CAPTURE_ONE_PAGE` asks one page and installs nothing, so the wizard can be walked to its end and the
  # uninstaller it writes photographed. The uninstaller's first page is the data question, which is the other page the owner was shown.
  [switch]$ToTheEnd,
  [string]$Uninstaller,
  # 079 (#592): the language the setup is told to run in, answered the way a person answers it - in the dialog, before the first page. This
  # replaced forcing `$LANGUAGE` with a define, which photographed the pages in Arabic without ever showing that the question exists.
  [ValidateSet('english', 'arabic')][string]$Language = 'english'
)

# `-Pages 'joinmode,join'` arrives here as ONE string. `powershell -File` binds a `[string[]]` parameter from a single token, so a comma-separated
# list handed over that way is one element - and the walk then looks up `$PageMarkers['joinmode,join']`, finds nothing, and asserts an empty marker
# list on the first page it meets. The arms that photograph the join pages pass two of them, so the list is split here rather than trusted, and the
# empty entries a trailing comma would leave are dropped.
$Pages = @($Pages | ForEach-Object { $_ -split ',' } | Where-Object { $_ -ne '' })

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class Native {
  public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumProc(IntPtr hwnd, IntPtr l);

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
  [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageText(IntPtr hwnd, uint msg, IntPtr wParam, StringBuilder lParam);
  // An edit control's text is not its window text to `GetWindowTextW` from another process - that call answers with the cached title, which for a
  // control is empty. `WM_GETTEXT` is the question the control itself answers, and it is the only one that can see what was typed.
  public static string TypedText(IntPtr hwnd, int max) {
    var buffer = new StringBuilder(max);
    SendMessageText(hwnd, 0x000D, (IntPtr)max, buffer);
    return buffer.ToString();
  }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hwnd, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hwnd, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SetWindowTextW(IntPtr hwnd, string text);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr parent, int id);

  public static List<IntPtr> Children(IntPtr parent) {
    var found = new List<IntPtr>();
    EnumChildWindows(parent, delegate(IntPtr h, IntPtr l) { found.Add(h); return true; }, IntPtr.Zero);
    return found;
  }

  public static List<IntPtr> EveryTopLevel() {
    var found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) { if (IsWindowVisible(h)) found.Add(h); return true; }, IntPtr.Zero);
    return found;
  }

  public static List<IntPtr> TopLevel(uint pid) {
    var found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (owner == pid && IsWindowVisible(h)) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static string ClassOf(IntPtr h) { var s = new StringBuilder(256); GetClassNameW(h, s, 256); return s.ToString(); }
  public static string TextOf(IntPtr h) { var s = new StringBuilder(4096); GetWindowTextW(h, s, 4096); return s.ToString(); }
}
'@

$WM_COMMAND = 0x0111
$LB_GETCOUNT = 0x018B
$LB_GETTEXT = 0x0189
$LB_SETCURSEL = 0x0186
$CB_GETCOUNT = 0x0146
$CB_GETLBTEXT = 0x0148
$CB_SETCURSEL = 0x014E
$BM_CLICK = 0x00F5
$BM_GETCHECK = 0x00F0
$CB_SETCURSEL = 0x014E
$IDOK = [IntPtr]1

# The wizard, once: the process's own top-level dialog. Anything else the process shows while it runs is a box over it - an error, which
# is itself worth photographing, because its sentences are the ones a person reads when the page refuses an answer.
# An NSIS uninstaller copies itself into %TEMP% and re-launches from there, so the window that appears belongs to a process this script
# never started - a search by process id finds nothing and waits out its whole deadline, which is what the first version of the uninstaller
# phase did. The window is found by what it says instead.
function Get-WindowByTitle {
  param([string]$TitlePart)
  foreach ($handle in [Native]::EveryTopLevel()) {
    if ([Native]::ClassOf($handle) -ne '#32770') { continue }
    if ([Native]::TextOf($handle) -like "*$TitlePart*") { return $handle }
  }
  return [IntPtr]::Zero
}

function Get-WizardWindow {
  param($Process)
  $handles = [Native]::TopLevel([uint32]$Process.Id)
  if ($handles.Count -eq 0) { return [IntPtr]::Zero }
  return $handles | Sort-Object { $r = New-Object Native+RECT; [Native]::GetWindowRect($_, [ref]$r) | Out-Null; ($r.Right - $r.Left) * ($r.Bottom - $r.Top) } -Descending | Select-Object -First 1
}

# 079 (#592): the window the real setup opens before it draws anything. electron-builder's generated `.onInit` asks `MUI_LANGDLL_DISPLAY`
# first when `nsis.displayLanguageSelector` is set, so this is the first thing a person sees, and it is the only window in the wizard that no
# photograph has ever been taken of. It is asserted three ways, each of which can fail: it appears, nothing of the wizard is on screen while it
# is up, and it offers the two languages the build carries. The answer is then given the way a person gives it - a selection and OK.
function Assert-LanguageDialog {
  param($Process, [string]$Out, [string]$Prefix, [string]$Language)
  # The two titles are `MUI_LANGDLL_WINDOWTITLE` in `installer.nsh`, one per language. Anything else means the macro expanded before that
  # define existed, which is MUI's own default ("Installer Language") and would be a dialog with no title of ours on it.
  $titles = @('KelanCare - choose the language', 'KelanCare - اختر اللغة')
  $wizardTitle = 'Kelan Care installer compile check'
  $deadline = (Get-Date).AddSeconds(60)
  $dialog = [IntPtr]::Zero
  while ((Get-Date) -lt $deadline) {
    foreach ($handle in [Native]::TopLevel([uint32]$Process.Id)) {
      if ([Native]::ClassOf($handle) -ne '#32770') { continue }
      $text = [Native]::TextOf($handle)
      foreach ($title in $titles) { if ($text -like "*$title*") { $dialog = $handle } }
      if ($dialog -ne [IntPtr]::Zero) { break }
    }
    if ($dialog -ne [IntPtr]::Zero) { break }
    if ($Process.HasExited) { throw "the setup exited before it asked which language to use: exit code $($Process.ExitCode)" }
    Start-Sleep -Milliseconds 500
  }
  if ($dialog -eq [IntPtr]::Zero) {
    $seen = @([Native]::TopLevel([uint32]$Process.Id) | ForEach-Object { [Native]::ClassOf($_) + ' "' + [Native]::TextOf($_) + '"' })
    throw ("the setup never asked which language to use. It showed: " + ($seen -join '; '))
  }
  # The question is the first window: no page of the wizard is on screen while it is up. If the dialog were inserted after the welcome page,
  # this is the assertion that says so.
  $onScreen = @([Native]::TopLevel([uint32]$Process.Id) | Where-Object { [Native]::TextOf($_) -like "*$wizardTitle*" })
  if ($onScreen.Count -gt 0) { throw ('the language dialog is up and so is the wizard (' + [Native]::TextOf($onScreen[0]) + '), so the question is not the first window the setup shows') }
  $shot = Join-Path $Out ("{0}-00-language.png" -f $Prefix)
  Save-Shot -Window $dialog -Path $shot
  Write-PageText -Window $dialog -Path ([System.IO.Path]::ChangeExtension($shot, '.txt'))
  Write-Host ('the language question is the first window: "' + [Native]::TextOf($dialog) + '"')
  # What the dialog holds is printed before it is judged: run 52300981535 found the window and its title in all four arms and then failed on
  # "0 list boxes", so the list is not a `ListBox` - LangDLL draws it as a combo box. Both are handled, and a dialog with neither says what it
  # does hold rather than only what it lacks.
  $everyChild = @([Native]::Children($dialog) | ForEach-Object { [Native]::ClassOf($_) + ' #' + [Native]::GetDlgCtrlID($_) })
  Write-Host ('the language dialog holds: ' + ($everyChild -join '; '))
  $lists = @([Native]::Children($dialog) | Where-Object { @('ListBox', 'ComboBox') -contains [Native]::ClassOf($_) })
  if ($lists.Count -ne 1) { throw ('the language dialog has ' + $lists.Count + ' list or combo boxes and this case knows only the one. It holds: ' + ($everyChild -join '; ')) }
  $list = $lists[0]
  $isCombo = [Native]::ClassOf($list) -eq 'ComboBox'
  # The two families of message differ in their numbers and in nothing else that matters here.
  $getCount = if ($isCombo) { $CB_GETCOUNT } else { $LB_GETCOUNT }
  $getText = if ($isCombo) { $CB_GETLBTEXT } else { $LB_GETTEXT }
  $setSel = if ($isCombo) { $CB_SETCURSEL } else { $LB_SETCURSEL }
  $count = [int][Native]::SendMessage($list, $getCount, [IntPtr]::Zero, [IntPtr]::Zero)
  $names = @()
  for ($i = 0; $i -lt $count; $i++) {
    $buffer = New-Object System.Text.StringBuilder 256
    [Native]::SendMessageText($list, $getText, [IntPtr]$i, $buffer) | Out-Null
    $names += $buffer.ToString()
  }
  Write-Host ('the question offers ' + $count + ' languages: ' + ($names -join ', '))
  if ($count -ne 2) { throw ('the language dialog offers ' + $count + ' languages, and this build carries two') }
  # Selected by position, not by name: the names are the language files' own, and the order is the order `MUI_LANGUAGE` loads them in -
  # English first, Arabic second, the same order as `installerLanguages` in `desktop/package.json`.
  $index = if ($Language -eq 'arabic') { 1 } else { 0 }
  [Native]::SendMessage($list, $setSel, [IntPtr]$index, [IntPtr]::Zero) | Out-Null
  Start-Sleep -Milliseconds 250
  # The button itself when it is there, because a click on it is what a person does and it carries its own id; the dialog's `IDOK` is the
  # fallback for a dialog whose buttons are not children.
  $ok = [Native]::GetDlgItem($dialog, 1)
  if ($ok -ne [IntPtr]::Zero) { [Native]::PostMessage($ok, $BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }
  else { [Native]::PostMessage($dialog, $WM_COMMAND, $IDOK, [IntPtr]::Zero) | Out-Null }
  $gone = (Get-Date).AddSeconds(30)
  while (((Get-Date) -lt $gone) -and ([Native]::IsWindowVisible($dialog))) { Start-Sleep -Milliseconds 250 }
  if ([Native]::IsWindowVisible($dialog)) { throw 'the language dialog stayed up after the answer was given' }
  Write-Host ("the language question was answered: $Language")
}

function Save-Shot {
  param([IntPtr]$Window, [string]$Path)
  $rect = New-Object Native+RECT
  [Native]::GetWindowRect($Window, [ref]$rect) | Out-Null
  $width = $rect.Right - $rect.Left
  $height = $rect.Bottom - $rect.Top
  if ($width -le 0 -or $height -le 0) { throw "the window at $Path has no size: $width x $height" }
  $bitmap = New-Object System.Drawing.Bitmap($width, $height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $hdc = $graphics.GetHdc()
  # PW_RENDERFULLCONTENT: a dialog that is not the foreground window still renders, which is what makes this work on a runner with no
  # one sitting in front of it.
  $printed = [Native]::PrintWindow($Window, $hdc, 2)
  $graphics.ReleaseHdc($hdc)
  $graphics.Dispose()
  $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  # A capture that came back one colour is a black rectangle, and a black rectangle in an artifact reads as "the page is fine" to
  # nobody but wastes the run. Say so rather than leaving it to be discovered.
  $first = $bitmap.GetPixel(0, 0).ToArgb()
  $flat = $true
  for ($x = 0; $x -lt $width; $x += [Math]::Max(1, [int]($width / 20))) {
    for ($y = 0; $y -lt $height; $y += [Math]::Max(1, [int]($height / 20))) {
      if ($bitmap.GetPixel($x, $y).ToArgb() -ne $first) { $flat = $false; break }
    }
    if (-not $flat) { break }
  }
  $bitmap.Dispose()
  if ($flat) { Write-Warning "$Path is a single colour - PrintWindow drew nothing for this window" }
  Write-Host "captured $Path ($width x $height, printwindow=$printed)"
}

# What the page says, in the order Windows lays it out: the dump is evidence a person can read without opening the picture, and it is
# how a page that drew nothing is told apart from a page that drew the wrong words.
function Write-PageText {
  param([IntPtr]$Window, [string]$Path)
  $lines = New-Object System.Collections.Generic.List[string]
  foreach ($child in [Native]::Children($Window)) {
    $class = [Native]::ClassOf($child)
    if ($class -notin @('Static', 'Button', 'Edit', 'ComboBox')) { continue }
    $text = [Native]::TextOf($child)
    if ([string]::IsNullOrWhiteSpace($text)) { continue }
    $lines.Add("$class`t$text")
  }
  $lines | Set-Content -Path $Path -Encoding UTF8
}

# The pages ask questions, and the wizard will not move past one that has not been answered. These are the answers a clinic would give;
# nothing here reaches an installation, because the harness has no payload and the run stops on the page being photographed.
function Fill-PageFields {
  param([IntPtr]$Window, [string]$Page = '')
  $values = @('Capture Clinic', 'عيادة التصوير', 'capture@clinic.example', 'Capture Owner', 'Clinic2026x', 'Clinic2026x')
  $edits = @([Native]::Children($Window) | Where-Object { [Native]::ClassOf($_) -eq 'Edit' -and [Native]::IsWindowVisible($_) })
  # T029 (079 WP-06): the page that decides what this computer is offers no box at all, and that is the property this case exists for. The owner
  # met the version that drew the address box and the pairing-code box in both modes on 1 January 2027, with the code's explanation under them
  # whatever was chosen, and it read neither in host mode - a value typed into a box the install ignores. So the count is asserted before the
  # workstation answer is chosen, which is the state a person sees first.
  if ($Page -eq 'joinmode') {
    if ($edits.Count -ne 0) {
      throw ('the page that decides what this computer is offers ' + $edits.Count + ' box(es): a machine that holds the clinic has no address and no code to type, so a box it can type into is a value the install will never use')
    }
    $workstation = @([Native]::Children($Window) | Where-Object {
        [Native]::ClassOf($_) -eq 'Button' -and [Native]::IsWindowVisible($_) -and (([Native]::TextOf($_)) -match 'ينضم|joins')
      }) | Select-Object -First 1
    if (-not $workstation) { throw 'the page offers no answer for a computer that joins a clinic on another computer' }
    [Native]::SendMessage($workstation, $BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    Write-Host 'the page offers no box, and "this computer joins a clinic on another computer" was chosen'
    return
  }
  # The workstation's page: both boxes, because both are required, and the address is filled with the shape the page accepts rather than with a
  # sentence about it.
  if ($Page -eq 'join') {
    if ($edits.Count -ne 2) { throw ('the joining machine''s page offers ' + $edits.Count + ' box(es); a machine joining a clinic types the clinic''s address and the pairing code') }
    [Native]::SetWindowTextW($edits[0], 'https://clinic.local') | Out-Null
    [Native]::SetWindowTextW($edits[1], '4F2A9C31') | Out-Null
    Write-Host 'the joining machine''s page offers both boxes, and both were filled'
    return
  }
  if ($edits.Count -eq 0) { return }
  # The backup page is answered by leaving both boxes empty - "install without backups" - and that is the only answer that can be given on a
  # runner with one disk: the page refuses a key folder on the clinic's own disk, which is the only disk there is. It prefills the backup
  # folder, so the boxes are cleared rather than filled.
  if ($Page -eq 'backup') {
    foreach ($edit in $edits) { [Native]::SetWindowTextW($edit, '') | Out-Null }
    Write-Host "cleared $($edits.Count) boxes on the backup page: no destination and no key is a setup that installs without backups"
    return
  }
  # The directory page has one box and a default that is already right: writing the clinic's answers into it would install to a folder
  # called "Capture Clinic", so a page with one box is left alone.
  if ($edits.Count -eq 1) { return }
  for ($i = 0; $i -lt [Math]::Min($edits.Count, $values.Count); $i++) {
    [Native]::SetWindowTextW($edits[$i], $values[$i]) | Out-Null
  }
  # Read back, because "I wrote it" and "the box has it" are two claims and only the second one explains a page that will not move on: a page
  # whose required fields are empty is a page whose Next does nothing, and a run that cannot tell an empty box from a filled one cannot say which.
  $readback = @($edits | ForEach-Object { [Native]::TextOf($_) })
  Write-Host ("filled {0} of {1} boxes on this page: {2}" -f [Math]::Min($edits.Count, $values.Count), $edits.Count, ($readback -join ' | '))
  foreach ($combo in [Native]::Children($Window) | Where-Object { [Native]::ClassOf($_) -eq 'ComboBox' }) {
    [Native]::SendMessage($combo, $CB_SETCURSEL, [IntPtr]0, [IntPtr]::Zero) | Out-Null
  }
  # A specialty nobody picked is a page that refuses to leave, so the first one is picked when none is.
  $radios = @([Native]::Children($Window) | Where-Object { [Native]::ClassOf($_) -eq 'Button' -and [Native]::TextOf($_) -ne '' })
  $chosen = $false
  foreach ($radio in $radios) {
    if ([Native]::SendMessage($radio, $BM_GETCHECK, [IntPtr]::Zero, [IntPtr]::Zero) -ne [IntPtr]::Zero) { $chosen = $true }
  }
  if (-not $chosen -and $radios.Count -gt 0) { [Native]::SendMessage($radios[0], $BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }
}

# Next. The wizard answers `WM_COMMAND`/`IDOK` - the same message its own button sends - and that is what moves it, in every language. A click
# posted at the button by control id was tried first and moved nothing: `GetDlgItem(hwnd, 1)` finds a control on these pages, and clicking it
# leaves the page where it is. The words are no help either: Arabic draws Next as `ال&تالي`, with the mnemonic inside the word.
function Click-Next {
  param([IntPtr]$Window)
  # The button itself, by its word with the mnemonic taken out: `ال&تالي` is Next, and `&Next` is Next. A `WM_COMMAND`/IDOK posted at the dialog
  # moved the wizard's own pages and left the custom ones where they were, which is the difference this line exists for.
  $next = @([Native]::Children($Window) | Where-Object {
      [Native]::ClassOf($_) -eq 'Button' -and [Native]::IsWindowEnabled($_) -and
      (([Native]::TextOf($_)) -replace '&', '') -match 'التالي|Next|تثبيت|Install|إنهاء|Finish'
    }) | Select-Object -First 1
  if ($next) { [Native]::PostMessage($next, $BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null; return }
  [Native]::PostMessage($Window, $WM_COMMAND, $IDOK, [IntPtr]::Zero) | Out-Null
}

# What is on the page, as one string: two captures that agree are the same page, and a click that changed nothing is a click that did not land.
function Get-PageSignature {
  param([IntPtr]$Window)
  $texts = @([Native]::Children($Window) | ForEach-Object { [Native]::TextOf($_) } | Where-Object { $_ })
  return ($texts -join "`n")
}

# A picture is evidence only if it is the page it claims to be, and the uninstaller's window is found by its title - the one place a wrong
# window could be photographed and still look like a photograph. So every picture is checked against a control that only that page has,
# before it is accepted: the page's own heading or its own field. Both languages, because the build under the camera may be either.
$PageMarkers = @{
  'welcome'   = @('مرحبا بك', 'Welcome')
  'directory' = @('إختر موقع التنصيب', 'Choose Install Location')
  'clinic'    = @('البريد الإلكتروني للمالك', "Owner's e-mail")
  'specialty' = @('نوع العيادة', 'Kind of clinic')
  'backup'    = @('النسخ الاحتياطي', 'Backups')
  # T029 (079 WP-06): the two join pages. The question names both answers, so the marker is the first one and the sentence under it; the
  # workstation's page is recognised by its own opening sentence, which no other page has.
  'joinmode'  = @('هذا الكمبيوتر يحتضن العيادة', 'This computer holds the clinic')
  'join'      = @('العنوان الذي تصل به إلى الخادم', 'The address you reach the host at')
}
# The uninstaller's first page is the data question, and the checkbox is the one control no other window has.
$UninstallerMarkers = @('احذف بيانات العيادة', 'Delete the clinic')

function Assert-Page {
  param([IntPtr]$Window, [string[]]$Markers, [string]$What)
  $texts = @([Native]::Children($Window) | ForEach-Object { [Native]::TextOf($_) })
  foreach ($marker in $Markers) {
    foreach ($text in $texts) {
      if ($text -and $text.Contains($marker)) { Write-Host "the $What window is the $What window: it says ""$marker"""; return }
    }
  }
  throw "the window captured as the $What page is not that page: none of its controls says any of $($Markers -join ', '). What it does say: $($texts -join ' | ')"
}

# The uninstaller's confirmation box, as a person would meet it: can it take a keystroke, and does the word arrive.
#
# Why this is a case and not a picture: the owner could not type `DELETE` at all (23 December, before #591 created the field enabled), and a
# photograph of an empty box looks exactly like a photograph of a box that refuses a keystroke. So the control is asked directly - enabled, not
# read-only, and the six characters posted at it come back as the word - and the picture is taken with the word in it, which is evidence a person
# can read without trusting the dump.
#
# `WM_CHAR` and not `SetWindowText`: setting the text works on a disabled control and on a read-only one, so it would prove nothing about typing.
# The characters are posted to the edit control itself, which is what a keyboard sends to it once it has the focus.
$WM_CHAR = 0x0102
$WS_DISABLED = 0x08000000
$ES_READONLY = 0x00000800

function Test-DeleteWordBox {
  param([IntPtr]$Window, [string]$Out, [string]$Prefix)
  $edits = @([Native]::Children($Window) | Where-Object { [Native]::ClassOf($_) -eq 'Edit' -and [Native]::IsWindowVisible($_) })
  if ($edits.Count -eq 0) { throw 'the uninstaller page has no visible edit box, so there is nothing to type the word into' }
  if ($edits.Count -gt 1) { throw ('the uninstaller page has ' + $edits.Count + ' visible edit boxes and this case knows only the one') }
  $box = $edits[0]
  $style = [int64][Native]::GetWindowLongPtr($box, -16)
  $enabled = [Native]::IsWindowEnabled($box)
  $readOnly = (($style -band $ES_READONLY) -ne 0)
  $disabledStyle = (($style -band $WS_DISABLED) -ne 0)
  Write-Host ('the word box: enabled=' + $enabled + ' style=0x' + $style.ToString('x8') + ' WS_DISABLED=' + $disabledStyle + ' ES_READONLY=' + $readOnly)
  # Empty before a keystroke, and said out loud when it is not: run 52290060813 found `DELETEDELETE` on the second arm because the first arm's
  # uninstaller was still on screen - an NSIS uninstaller re-launches itself from %TEMP%, so the process this script started is not the one that owns
  # the window, and killing it leaves the real one running for the next arm to type into. Read here, before a character is sent: the first version of
  # this check ran after the typing and reported the word it had just typed as pre-existing.
  $before = [Native]::TypedText($box, 4096)
  if ($before -ne '') { throw ('the word box already held [' + $before + '] before a keystroke: this is a window left by an earlier arm, not a fresh page') }
  # `SendMessage` and not `PostMessage`: posted, the six characters came back as an empty box on the lane (run 52285904894 - the control was
  # enabled, the style had neither bit, and the read-back was `[]`), because a posted message is delivered by the target's own message loop and this
  # one is a dialog in another process. Sent, the keystroke reaches the control's window procedure in the caller's own call, and the return value says
  # whether it arrived. `WM_KEYDOWN` first, because that is the pair a keyboard produces and an edit control is free to ignore a bare `WM_CHAR`.
  $WM_KEYDOWN = 0x0100
  $sent = @()
  foreach ($character in 'DELETE'.ToCharArray()) {
    [Native]::SendMessage($box, $WM_KEYDOWN, [IntPtr][int]$character, [IntPtr]::Zero) | Out-Null
    $sent += [int64][Native]::SendMessage($box, $WM_CHAR, [IntPtr][int]$character, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 40
  }
  Write-Host ('the box answered the six keystrokes with: ' + ($sent -join ','))
  Start-Sleep -Milliseconds 300
  # `TypedText` and not `TextOf`: run 52287676103 sent the six characters and got `1,1,1,1,1,1` back from the control, then read the box as `[]` -
  # the read was the broken half. `GetWindowTextW` on a control in another process returns the cached title, which for an edit is empty.
  $typed = [Native]::TypedText($box, 4096)
  Write-Host ('typed into the box, and it now reads: [' + $typed + ']')
  $shot = Join-Path $Out ($Prefix + '-uninstall-typed.png')
  Save-Shot -Window $Window -Path $shot
  Write-PageText -Window $Window -Path ([System.IO.Path]::ChangeExtension($shot, '.txt'))
  # What this asserts, and what it does not. `WM_CHAR` sent to the control reaches its window procedure even when the control is disabled, so the
  # read-back alone cannot tell an enabled box from a disabled one: run 52296676102 mutated the page to create the field disabled and the box still
  # read [DELETE]. The state is therefore what the guard reads, and it is the cause of what the owner met on 23 December - a box created with
  # `EnableWindow ... 0` takes no keystroke from a person. This does not assert that a keystroke is swallowed, and it must not be described that way.
  if ((-not $enabled) -or $disabledStyle) { throw ('the word box is disabled (enabled=' + $enabled + ', WS_DISABLED=' + $disabledStyle + '), so a person cannot type the word at all - the defect the owner hit on 23 December') }
  if ($readOnly) { throw 'the word box carries ES_READONLY, so a person can put the caret in it and no keystroke arrives' }
  if ($typed -ne 'DELETE') { throw ('six keystrokes posted at the word box left it reading [' + $typed + '] instead of DELETE') }
  Write-Host 'the word box is enabled, holds nothing before the typing, and holds the word after it'
}

$process = Start-Process -FilePath $Exe -PassThru
try {
  Assert-LanguageDialog -Process $process -Out $Out -Prefix $Prefix -Language $Language
  $deadline = (Get-Date).AddSeconds(60)
  $wizard = [IntPtr]::Zero
  while ((Get-Date) -lt $deadline) {
    $wizard = Get-WizardWindow -Process $process
    if ($wizard -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 500
  }
  if ($wizard -eq [IntPtr]::Zero) { throw "the wizard never showed a window: $Exe" }

  $index = 0
  foreach ($page in $Pages) {
    $index++
    Start-Sleep -Milliseconds 1200
    $shot = Join-Path $Out ("{0}-{1:D2}-{2}.png" -f $Prefix, $index, $page)
    Assert-Page -Window $wizard -Markers $PageMarkers[$page] -What $page
    Save-Shot -Window $wizard -Path $shot
    Write-PageText -Window $wizard -Path ([System.IO.Path]::ChangeExtension($shot, '.txt'))

    if ($page -eq $Pages[-1]) {
      if (-not $ToTheEnd) { break }
      # The page still has to be answered before it will let the wizard go - the backup page prefills a folder and refuses to leave without a
      # key beside it - so the same fill runs here as on every other page, and only then does the walk start.
      Fill-PageFields -Window $wizard -Page $page
      # Past the last page: the install section (which writes the uninstaller and, in this build, installs nothing), then the finish page.
      for ($rest = 1; $rest -le 6; $rest++) {
        Start-Sleep -Milliseconds 1500
        if ($process.HasExited) { break }
        Click-Next -Window $wizard
      }
      break
    }
    $before = Get-PageSignature -Window $wizard
    # Three attempts, because a page that refuses an answer is a page that stays: the box is dismissed, the answers are written again (the
    # page keeps them; only a page the wizard re-creates loses them), and Next is clicked again. A page that has not moved after three is a
    # page this script cannot leave, and saying so beats five pictures of it.
    $moved = $false
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      Fill-PageFields -Window $wizard -Page $page
      Click-Next -Window $wizard
      # Polled, not slept on: a page that refuses takes a moment to put its box up, and a scan that runs too early reports "no box" and then
      # clicks into a dialog that is disabled - which is how the first version of this script produced five pictures of one page.
      $deadline = (Get-Date).AddSeconds(8)
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 300
        if (@([Native]::TopLevel([uint32]$process.Id) | Where-Object { $_ -ne $wizard }).Count -gt 0) { break }
        if ((Get-PageSignature -Window $wizard) -ne $before) { break }
      }
      $boxes = @([Native]::TopLevel([uint32]$process.Id) | Where-Object { $_ -ne $wizard })
      foreach ($box in $boxes) {
        $path = Join-Path $Out ("{0}-{1:D2}-{2}-box{3}.png" -f $Prefix, $index, $page, $attempt)
        Save-Shot -Window $box -Path $path
        Write-PageText -Window $box -Path ([System.IO.Path]::ChangeExtension($path, '.txt'))
        Write-Host "the $page page answered with a box:"
        Get-Content -Path ([System.IO.Path]::ChangeExtension($path, '.txt')) | ForEach-Object { Write-Host "   $_" }
        [Native]::PostMessage($box, $WM_COMMAND, $IDOK, [IntPtr]::Zero) | Out-Null
        Start-Sleep -Milliseconds 600
      }
      if ((Get-PageSignature -Window $wizard) -ne $before) { $moved = $true; break }
      Write-Host "the $page page did not move on attempt $attempt"
    }
    if (-not $moved) {
      throw "the wizard did not leave the $page page: $($boxes.Count) box(es) over it, and the page is unchanged"
    }
  }

  if ($Uninstaller) {
    if (-not (Test-Path $Uninstaller)) { throw "there is no uninstaller to photograph at $Uninstaller" }
    # The wizard is closed first, and deliberately: the uninstaller's window carries the same title as the setup's, so a search by title
    # finds whichever came first - and the run that taught this lesson photographed the setup's own backup page while asking for the
    # uninstaller's. The assertion below is what caught it; closing the other window is what stops it happening.
    if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit(5000) | Out-Null }
    Start-Sleep -Milliseconds 800
    $uninstall = Start-Process -FilePath $Uninstaller -PassThru
    try {
      $deadline = (Get-Date).AddSeconds(60)
      $window = [IntPtr]::Zero
      while ((Get-Date) -lt $deadline) {
        $window = Get-WindowByTitle -TitlePart 'Kelan Care installer compile check'
        if ($window -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 500
      }
      if ($window -eq [IntPtr]::Zero) { throw "the uninstaller never showed a window: $Uninstaller" }
      Start-Sleep -Milliseconds 1500
      Assert-Page -Window $window -Markers $UninstallerMarkers -What 'uninstaller'
      $shot = Join-Path $Out ("{0}-uninstall.png" -f $Prefix)
      Save-Shot -Window $window -Path $shot
      Write-PageText -Window $window -Path ([System.IO.Path]::ChangeExtension($shot, '.txt'))
      # Closed whether the probe passes or throws: the window belongs to the copy the uninstaller re-launched from %TEMP%, which is not the process
      # handle this script holds, and a page left open is a page the next arm types into.
      try {
        Test-DeleteWordBox -Window $window -Out $Out -Prefix $Prefix
      }
      finally {
        [Native]::PostMessage($window, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
        $gone = (Get-Date).AddSeconds(10)
        while (((Get-Date) -lt $gone) -and ([Native]::IsWindowVisible($window))) { Start-Sleep -Milliseconds 250 }
      }
    } finally {
      if (-not $uninstall.HasExited) { $uninstall.Kill() }
      $uninstall.WaitForExit(5000) | Out-Null
    }
  }
}
finally {
  if (-not $process.HasExited) { $process.Kill() }
  $process.WaitForExit(5000) | Out-Null
}
