; Ritemark Windows Installer Script
; Built with Inno Setup 6.x
;
; Usage:
;   ISCC.exe /DSourcePath="C:\path\to\VSCode-win32-x64" ritemark.iss
;
; See docs/BUILD-WINDOWS-INSTALLER.md for full instructions.

; Allow SourcePath to be passed from command line
#ifndef SourcePath
  #define SourcePath "..\..\VSCode-win32-x64"
#endif

; Allow IconPath to be passed from command line
#ifndef IconPath
  #define IconPath "..\..\branding\icons\icon.ico"
#endif

; The deck file's icon (Sprint 172): Explorer draws a .rtms with it. Installed
; beside the app's resources, the way IconPath reaches the installer, so no
; VS Code packaging patch is needed.
#ifndef DeckIconPath
  #define DeckIconPath "..\..\branding\win32\deck.ico"
#endif

#define AppName "Ritemark"
; Keep in sync with extensions/ritemark/package.json version.
; Overridable from the command line: ISCC.exe /DAppVersion="1.8.2" ...
; (scripts/create-windows-installer.sh also sed-replaces this default.)
#ifndef AppVersion
  #define AppVersion "2.6.0"
#endif
#define AppPublisher "Productory Services OÜ"
#define AppURL "https://ritemark.app"
#define AppExeName "Ritemark.exe"
#define AppMutex "ritemarknative"

[Setup]
AppId={{B8F5E4A2-7C3D-4E9F-A1B6-8D2E5F3C9A7B}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
AppUpdatesURL={#AppURL}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
AllowNoIcons=yes
OutputDir=..\..\installer-output
OutputBaseFilename=Ritemark-{#AppVersion}-win32-x64-setup
Compression=lzma2
SolidCompression=yes
; Use modern wizard style
WizardStyle=modern
; Setup icon (pass /DIconPath="..." if relative path doesn't work)
SetupIconFile={#IconPath}
; Uninstall icon
UninstallDisplayIcon={app}\{#AppExeName}
; Windows 10+ only
MinVersion=10.0
; 64-bit only
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Mutex to prevent running during install
AppMutex={#AppMutex}
; Don't require admin by default (user install)
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
; The .rtms association is written on every install (Sprint 172): tell
; Explorer to redraw file icons at once, after install and after uninstall.
ChangesAssociations=yes

; --- Code signing (Azure Trusted Signing) — #130 Smart App Control fix ---
; Active when CI passes /DSign and registers an "azuresign" sign tool via
; ISCC's /Sazuresign="<signing command containing $f>". This REQUIRES a native
; Windows ISCC with signtool.exe + the Trusted Signing dlib — it does NOT work
; in the Docker/Linux build (scripts/create-windows-installer.sh), which remains
; a local development helper. Distributed installers are built by Windows CI
; with /DSign so that Inno signs
; the Setup.exe, its extracted temp loader, AND the uninstaller — the exact
; pieces Smart App Control rejects when unsigned (#130). See
; .claude/skills/windows-installer/SKILL.md "Code signing".
#ifdef Sign
SignTool=azuresign
SignedUninstaller=yes
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "associatewithfiles"; Description: "Associate with .md files"; GroupDescription: "File associations:"; Flags: unchecked
Name: "addtopath"; Description: "Add to PATH"; GroupDescription: "Other:"; Flags: unchecked

[InstallDelete]
; An update installs over the previous version's folder, and [Files] only adds
; and overwrites. Clear the app's own code first, the same list as VS Code's
; build/win32/code.iss, so nothing the new version no longer ships stays behind.
; Ritemark 1.14 (VS Code 1.117) shipped resources\app\node_modules unpacked;
; 2.0 (VS Code 1.142) packs it into node_modules.asar, and the old folder's
; @vscode/proxy-agent stopped 2.0's extension host on its first start.
; Only paths inside {app}: the person's own data (%APPDATA%\Ritemark,
; %USERPROFILE%\.ritemark, which holds extension updates and dictation models,
; and %USERPROFILE%\.ritemark-shared) is never under {app}.
Type: filesandordirs; Name: "{app}\resources\app\out"
Type: filesandordirs; Name: "{app}\resources\app\plugins"
Type: filesandordirs; Name: "{app}\resources\app\extensions"
Type: filesandordirs; Name: "{app}\resources\app\node_modules"
Type: filesandordirs; Name: "{app}\resources\app\node_modules.asar.unpacked"
Type: files; Name: "{app}\resources\app\node_modules.asar"
; VS Code 1.142's Node compile cache ships here, and Ritemark's processes can
; add to it as they run (an extension host's exit wrote new entries in CI).
; Each release brings its own, so an update starts it afresh.
Type: filesandordirs; Name: "{app}\resources\app\node-compile-cache"

[UninstallDelete]
; The compile cache entries written after install are not in the uninstall
; log; without this, uninstalling leaves the install folder behind.
Type: filesandordirs; Name: "{app}\resources\app\node-compile-cache"

[Files]
; Copy everything from the built app, excluding deeply nested node_modules that exceed MAX_PATH (260 chars)
; NOTE: docx\build IS needed for Word export - do NOT exclude it
; Sprint 64 Phase D: this wildcard + recursesubdirs also covers the bundled
; agent runtimes at resources\app\extensions\ritemark\binaries\agents\win32-x64\
; (including codex-app-server.exe and its codex-code-mode-host.exe sibling).
; Do NOT tighten the include pattern or
; add an exclude that filters them out. The pre-flight in
; scripts\create-windows-installer.sh asserts they exist before ISCC runs.
Source: "{#SourcePath}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*\node_modules\*\node_modules\*\node_modules\*"
; The deck file's icon, named by the .rtms association's DefaultIcon below.
Source: "{#DeckIconPath}"; DestDir: "{app}\resources"; DestName: "deck.ico"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExeName}"
Name: "{group}\{cm:UninstallProgram,{#AppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExeName}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

[Registry]
; Associate .md files with Ritemark
Root: HKCU; Subkey: "Software\Classes\.md"; ValueType: string; ValueName: ""; ValueData: "Ritemark.md"; Flags: uninsdeletekeyifempty; Tasks: associatewithfiles
Root: HKCU; Subkey: "Software\Classes\.md\OpenWithProgids"; ValueType: string; ValueName: "Ritemark.md"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty; Tasks: associatewithfiles
Root: HKCU; Subkey: "Software\Classes\Ritemark.md"; ValueType: string; ValueName: ""; ValueData: "Markdown File"; Flags: uninsdeletekey; Tasks: associatewithfiles
Root: HKCU; Subkey: "Software\Classes\Ritemark.md\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\{#AppExeName},0"; Tasks: associatewithfiles
Root: HKCU; Subkey: "Software\Classes\Ritemark.md\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#AppExeName}"" ""%1"""; Tasks: associatewithfiles

; Also associate .markdown files
Root: HKCU; Subkey: "Software\Classes\.markdown"; ValueType: string; ValueName: ""; ValueData: "Ritemark.md"; Flags: uninsdeletekeyifempty; Tasks: associatewithfiles
Root: HKCU; Subkey: "Software\Classes\.markdown\OpenWithProgids"; ValueType: string; ValueName: "Ritemark.md"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty; Tasks: associatewithfiles

; A deck, <name>.rtms, is Ritemark's own file type (Sprint 172, #940), so it is
; registered on every install, not behind the unchecked .md task above. Its
; default is removed on uninstall only while it still names Ritemark.rtms.
; Explorer names it "Ritemark Deck", draws the deck icon
; and opens it in Ritemark; OpenWithProgids keeps Ritemark in Open with if
; another app takes the type later. HKA follows the install mode: the current
; user's classes, or every user's when "Install for all users" is chosen.
; scripts\windows-standard-user-registry-probe.ps1 checks these keys after
; install and checks cleanup after uninstall.
Root: HKA; Subkey: "Software\Classes\.rtms"; ValueType: string; ValueName: ""; ValueData: "Ritemark.rtms"; Flags: uninsdeletekeyifempty
Root: HKA; Subkey: "Software\Classes\.rtms\OpenWithProgids"; ValueType: string; ValueName: "Ritemark.rtms"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty
Root: HKA; Subkey: "Software\Classes\Ritemark.rtms"; ValueType: string; ValueName: ""; ValueData: "Ritemark Deck"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\Ritemark.rtms\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\resources\deck.ico"
Root: HKA; Subkey: "Software\Classes\Ritemark.rtms\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#AppExeName}"" ""%1"""

; Add to PATH
Root: HKCU; Subkey: "Environment"; ValueType: expandsz; ValueName: "Path"; ValueData: "{olddata};{app}\bin"; Tasks: addtopath; Check: NeedsAddPath('{app}\bin')

[Code]
var
  SavedMdDefault, SavedMarkdownDefault, SavedDeckDefault: string;
  DeckRootKey: Integer;

function NeedsAddPath(Param: string): Boolean;
var
  OrigPath: string;
begin
  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Environment', 'Path', OrigPath) then
  begin
    Result := True;
    exit;
  end;
  Result := Pos(';' + Param + ';', ';' + OrigPath + ';') = 0;
end;

procedure RemoveAssociationDefault(RootKey: Integer; Extension, ProgId: string;
  var SavedDefault: string);
var
  Subkey, CurrentProgId: string;
begin
  SavedDefault := '';
  Subkey := 'Software\Classes\' + Extension;
  if RegQueryStringValue(RootKey, Subkey, '', CurrentProgId) then
  begin
    if CompareText(CurrentProgId, ProgId) = 0 then
      RegDeleteValue(RootKey, Subkey, '')
    else
      SavedDefault := CurrentProgId;
  end;
end;

procedure RestoreAssociationDefault(RootKey: Integer; Extension, SavedDefault: string);
var
  Subkey: string;
begin
  Subkey := 'Software\Classes\' + Extension;
  if (SavedDefault <> '') and not RegValueExists(RootKey, Subkey, '') then
    if not RegWriteStringValue(RootKey, Subkey, '', SavedDefault) then
      Log('Could not restore the previous default for ' + Extension);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    RemoveAssociationDefault(HKEY_CURRENT_USER, '.md', 'Ritemark.md', SavedMdDefault);
    RemoveAssociationDefault(HKEY_CURRENT_USER, '.markdown', 'Ritemark.md', SavedMarkdownDefault);
    { Match HKA in [Registry] for the deck association. }
    if IsAdminInstallMode then
      DeckRootKey := HKEY_LOCAL_MACHINE
    else
      DeckRootKey := HKEY_CURRENT_USER;
    RemoveAssociationDefault(DeckRootKey, '.rtms', 'Ritemark.rtms', SavedDeckDefault);
  end
  else if CurUninstallStep = usPostUninstall then
  begin
    { Inno replays older uninsdeletevalue records from its appended log. }
    RestoreAssociationDefault(HKEY_CURRENT_USER, '.md', SavedMdDefault);
    RestoreAssociationDefault(HKEY_CURRENT_USER, '.markdown', SavedMarkdownDefault);
    RestoreAssociationDefault(DeckRootKey, '.rtms', SavedDeckDefault);
  end;
end;
