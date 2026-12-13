import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const workflowPath = path.join(projectRoot, '.github', 'workflows', 'build-windows.yml');
const canaryWorkflowPath = path.join(projectRoot, '.github', 'workflows', 'windows-canary.yml');
const registryProbePath = path.join(projectRoot, 'scripts', 'windows-standard-user-registry-probe.ps1');
const roundtripPath = path.join(projectRoot, 'scripts', 'verify-windows-installer-roundtrip.ps1');
const appStartsPath = path.join(projectRoot, 'scripts', 'verify-windows-app-starts.ps1');
const installerScriptPath = path.join(projectRoot, 'installer', 'windows', 'ritemark.iss');

test('Windows release workflow separates immutable product source from workflow revision', async () => {
  const workflow = await readFile(workflowPath, 'utf8');

  assert.match(workflow, /source_commit:\s*\n\s+description:[^\n]+\n\s+required: true\n\s+type: string/);
  assert.match(workflow, /uses: actions\/checkout@v4[\s\S]*?ref: \$\{\{ inputs\.source_commit \}\}/);
  assert.match(workflow, /- name: Checkout reviewed release harness[\s\S]*?ref: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /SOURCE_COMMIT='\$\{\{ inputs\.source_commit \}\}'/);
  assert.match(workflow, /\^\[0-9a-fA-F\]\{40\}\$/);
  assert.match(workflow, /CHECKED_OUT_COMMIT="\$\(git rev-parse HEAD\)"/);
  assert.match(workflow, /HARNESS_COMMIT="\$\(git -C \.\.\/ci-harness rev-parse HEAD\)"/);
  assert.match(workflow, /verify-release-source\.sh --target win32-x64 --phase pristine/);
  assert.match(workflow, /source_commit=\$\(\(git rev-parse HEAD\)\.Trim\(\)\)/);
  assert.match(workflow, /workflow_commit=\$env:GITHUB_SHA/);
});

test('Windows shell build stages Ritemark outside the eager VS Code packager', async () => {
  const workflow = await readFile(workflowPath, 'utf8');
  const preserveFontStep = workflow.indexOf('- name: Preserve dependency-backed workbench font');
  const pruneStep = workflow.indexOf('- name: Prune extension dev files before build');
  const floorVersionStep = workflow.indexOf('- name: Floor staged extension version');
  const stageStep = workflow.indexOf('- name: Stage extension outside VS Code shell build');
  const applyPatchesStep = workflow.indexOf('- name: Apply patches to staged shell state');
  const shellBuildStep = workflow.indexOf('- name: Build VS Code (win32-x64-min)');
  const finalCopyStep = workflow.indexOf('- name: Copy extension to build output');
  const provenanceStep = workflow.indexOf('- name: Embed and verify build provenance');
  const signedPayloadStep = workflow.indexOf('- name: Verify signed payload');
  const validateBuildStep = workflow.indexOf('- name: Validate build');

  assert.notEqual(preserveFontStep, -1, 'font preservation step must exist');
  assert.notEqual(pruneStep, -1, 'extension pruning step must exist');
  assert.notEqual(floorVersionStep, -1, 'staged extension version step must exist');
  assert.notEqual(stageStep, -1, 'staging step must exist');
  assert.notEqual(applyPatchesStep, -1, 'post-staging patch step must exist');
  assert.notEqual(shellBuildStep, -1, 'Windows shell build step must exist');
  assert.notEqual(finalCopyStep, -1, 'final extension copy step must exist');
  assert.notEqual(provenanceStep, -1, 'build provenance step must exist');
  assert.notEqual(signedPayloadStep, -1, 'signed payload verification step must exist');
  assert.notEqual(validateBuildStep, -1, 'post-sign build validation step must exist');
  assert.ok(preserveFontStep < pruneStep, 'the dependency-backed font must be copied before npm prune');
  assert.ok(pruneStep < floorVersionStep, 'the compiled extension must be pruned before its final version transform');
  assert.ok(floorVersionStep < stageStep, 'all extension transforms must finish before staging');
  assert.ok(stageStep < shellBuildStep, 'extension must leave vscode/extensions before the shell build');
  assert.ok(stageStep < applyPatchesStep, 'extension must be staged before derived state is recorded');
  assert.ok(applyPatchesStep < shellBuildStep, 'the staged shell state must be verified before build');
  assert.ok(shellBuildStep < finalCopyStep, 'final extension copy must happen after the shell build');
  assert.ok(finalCopyStep < provenanceStep, 'the copied extension must be attested before later packaging steps');
  assert.ok(signedPayloadStep < validateBuildStep, 'Authenticode-normalized payload verification must run after PE signing');

  assert.match(
    workflow,
    /stage-extension-for-shell-build\.sh\s+\\\s*\n\s*vscode\/extensions\/ritemark\s+\\\s*\n\s*"\$RUNNER_TEMP\/ritemark-extension"/,
  );
  assert.match(
    workflow.slice(stageStep, shellBuildStep),
    /tree-sha256\.mjs[\s\\]+"\$RUNNER_TEMP\/ritemark-extension"/,
    'the staged extension digest must be recorded before the shell build',
  );
  assert.match(workflow, /STAGED_EXTENSION="\$RUNNER_TEMP\/ritemark-extension"/);
  assert.match(workflow, /cp -R "\$STAGED_EXTENSION" "\$EXT_DEST"/);
  assert.match(
    workflow.slice(floorVersionStep, stageStep),
    /floor-bundled-extension\.sh[\s\\]+"vscode\/extensions\/ritemark"/,
    'the version floor must be included in the staged payload digest',
  );
  assert.match(
    workflow.slice(finalCopyStep),
    /--extension-input "\$STAGED_EXTENSION"[\s\\]+--expected-extension-sha "\$STAGED_EXTENSION_SHA"/,
    'provenance must compare the final copied extension with the pre-build staged digest',
  );
  assert.match(
    workflow.slice(validateBuildStep),
    /build-provenance\.mjs[\s\\]+--verify --target win32-x64 --app "\$BUILD_DIR"[\s\\]+--verify-recorded-extension-authenticode[\s\\]+--expected-extension-sha "\$STAGED_EXTENSION_SHA"[\s\\]+--expected-extension-authenticode-sha "\$STAGED_EXTENSION_AUTHENTICODE_SHA"/,
    'post-sign validation must bind the original tree and Authenticode-normalized digests',
  );
  const finalCopyCommand = workflow.indexOf('cp -R "$STAGED_EXTENSION" "$EXT_DEST"', finalCopyStep);
  assert.notEqual(finalCopyCommand, -1, 'the staged extension must be copied into the final app');
  assert.doesNotMatch(
    workflow.slice(finalCopyCommand, provenanceStep),
    /floor-bundled-extension|strip-foreign-agent-runtimes|rm -rf "\$EXT_DEST\//,
    'the final copied extension must remain byte-identical until provenance verification',
  );
  assert.match(
    workflow.slice(preserveFontStep, pruneStep),
    /node_modules\/@phosphor-icons\/web\/src\/regular\/Phosphor\.woff2/,
    'the locked Phosphor font must be copied while its dev dependency exists',
  );
  assert.match(
    workflow.slice(preserveFontStep, pruneStep),
    /test -s "\$PHOSPHOR_DESTINATION"/,
    'the preserved font must be validated before pruning',
  );
  assert.match(
    workflow.slice(applyPatchesStep, shellBuildStep),
    /apply-patches\.sh --extension-layout absent/,
    'apply-patches must record the exact absent-extension Windows shell state',
  );
  assert.match(
    workflow.slice(applyPatchesStep, shellBuildStep),
    /verify-release-source\.sh\s+\\\s*\n\s*--target win32-x64 --phase patched --extension-layout absent/,
    'the staged shell state must pass the canonical source gate before the build starts',
  );
  assert.doesNotMatch(
    workflow,
    /cp -R vscode\/extensions\/ritemark "\$EXT_DEST"/,
    'the post-build step must not depend on an extension left inside the eager packager tree',
  );
  assert.doesNotMatch(
    workflow.slice(0, stageStep),
    /apply-patches\.sh(?! --dry-run)/,
    'release patches must not record provenance before the extension is staged',
  );
});

test('Windows standard-user test uses one observable, replayable roundtrip harness', async () => {
  const [workflow, roundtrip] = await Promise.all([
    readFile(workflowPath, 'utf8'),
    readFile(roundtripPath, 'utf8'),
  ]);
  const verificationStep = workflow.indexOf('- name: Verify install and uninstall as a standard user');
  const uploadStep = workflow.indexOf('- name: Upload signed Windows artifacts');
  assert.notEqual(verificationStep, -1, 'standard-user verification step must exist');
  assert.notEqual(uploadStep, -1, 'Windows artifact upload step must exist');

  const verification = workflow.slice(verificationStep, uploadStep);
  assert.match(verification, /ci-harness\\scripts\\verify-windows-installer-roundtrip\.ps1/);
  assert.match(verification, /ci-harness\\scripts\\windows-standard-user-registry-probe\.ps1/);
  assert.match(verification, /-EvidenceDirectory 'installer-output\\roundtrip-evidence'/);
  assert.doesNotMatch(verification, /New-LocalUser|Start-Process|HKEY_USERS|NTUSER\.DAT/);

  const profileInitialization = roundtrip.indexOf("Start-Process -FilePath 'cmd.exe'");
  const stageInstaller = roundtrip.indexOf('Copy-Item -LiteralPath $installer -Destination $stagedInstaller');
  const compareInstallerHash = roundtrip.indexOf("Get-FileHash -LiteralPath $stagedInstaller -Algorithm SHA256");
  const defineUserEnvironment = roundtrip.indexOf('$userProcessEnvironment = @{');
  const environmentProbe = roundtrip.indexOf("-Label 'environment-probe'");
  const compareProbe = roundtrip.indexOf('$expectedProbe = [ordered]@{');
  const registryProbeFunction = roundtrip.indexOf('function Invoke-RegistryProbe');
  const launchInstaller = roundtrip.indexOf("-Label 'installer'");
  const verifyInstalled = roundtrip.indexOf("Invoke-RegistryProbe 'verify-installed'");
  const launchUninstaller = roundtrip.indexOf("-Label 'uninstaller'");
  const verifyUninstalled = roundtrip.indexOf("Invoke-RegistryProbe 'verify-uninstalled'");

  assert.ok(profileInitialization >= 0, 'the standard-user profile must be initialized');
  assert.ok(stageInstaller > profileInitialization, 'installer staging must happen after profile initialization');
  assert.ok(compareInstallerHash > stageInstaller, 'staged installer bytes must be hashed after copying');
  assert.ok(defineUserEnvironment > compareInstallerHash, 'the user environment must be defined after exact installer staging');
  assert.ok(environmentProbe > defineUserEnvironment, 'the alternate-user environment must be probed before install');
  assert.ok(compareProbe > environmentProbe, 'the probe result must be checked before install');
  assert.ok(registryProbeFunction > compareProbe, 'current-user registry inspection must share the proven user boundary');
  assert.ok(launchInstaller > compareProbe, 'only the user-readable, exact staged copy may be launched');
  assert.ok(verifyInstalled > launchInstaller, 'HKCU must be checked as the standard user after install');
  assert.ok(launchUninstaller > verifyInstalled, 'uninstall must run after the installed HKCU state is proven');
  assert.ok(verifyUninstalled > launchUninstaller, 'HKCU must be checked as the standard user after uninstall');
  for (const variable of ['USERNAME', 'USERDOMAIN', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP']) {
    assert.match(roundtrip, new RegExp(`\\b${variable}\\s*=`), `${variable} must be explicit at the user boundary`);
  }
  assert.match(roundtrip, /-WorkingDirectory \$profileRoot/, 'every alternate-user child must use the user profile');
  assert.match(roundtrip, /-Environment \$Environment/, 'every alternate-user child must receive the explicit user environment');
  assert.match(roundtrip, /InstallerSha256 = \$originalInstallerSha/, 'the user-side installer hash must match the signed source');
  assert.match(roundtrip, /\/LOG=\$installLog/, 'installation failures must retain an Inno Setup log');
  assert.match(roundtrip, /\/LOG=\$uninstallLog/, 'uninstallation failures must retain an Inno Setup log');
  assert.match(roundtrip, /-RedirectStandardOutput \$stdoutPath -RedirectStandardError \$stderrPath/, 'child-process failures must expose their diagnostics');
  assert.match(roundtrip, /Get-Content -LiteralPath \$entry\.Path -Encoding oem/, 'redirected Windows console diagnostics must be decoded with the runner OEM code page');
  assert.match(roundtrip, /registry-\$mode\.result\.json/, 'the exact UTF-8 registry result must be preserved independently from console output');
  assert.match(roundtrip, /Copy-Item -Path \(Join-Path \$userEvidence '\*'\) -Destination \$evidenceRoot/, 'roundtrip diagnostics must survive test-user deletion');
  assert.doesNotMatch(roundtrip, /HKEY_USERS|NTUSER\.DAT|reg\.exe (?:load|unload)|Mount-TestUserHive|Dismount-TestUserHive/, 'admin-side profile hive mounting must not return');
  assert.match(workflow.slice(uploadStep), /- name: Upload signed Windows artifacts\n\s+if: always\(\)/, 'a built signed installer must remain downloadable when the roundtrip test fails');
  assert.match(workflow.slice(uploadStep), /r\/installer-output\/roundtrip-evidence/, 'release artifacts must retain roundtrip diagnostics');
});

test('an update clears the previous version\'s app code before installing (Sprint 136)', async () => {
  const installerScript = await readFile(installerScriptPath, 'utf8');
  const installDelete = installerScript.indexOf('\n[InstallDelete]\n');
  const files = installerScript.indexOf('\n[Files]\n');
  assert.ok(installDelete >= 0 && installDelete < files, '[InstallDelete] must come before [Files]');

  const uninstallDelete = installerScript.indexOf('\n[UninstallDelete]\n');
  assert.ok(uninstallDelete > installDelete && uninstallDelete < files, '[UninstallDelete] follows [InstallDelete]');
  const section = installerScript.slice(installDelete, uninstallDelete);
  for (const folder of ['out', 'plugins', 'extensions', 'node_modules', 'node_modules.asar.unpacked', 'node-compile-cache']) {
    assert.match(
      section,
      new RegExp(`^Type: filesandordirs; Name: "\\{app\\}\\\\resources\\\\app\\\\${folder.replace(/\./g, '\\.')}"$`, 'm'),
      `an update must clear resources\\app\\${folder}`,
    );
  }
  assert.match(section, /^Type: files; Name: "\{app\}\\resources\\app\\node_modules\.asar"$/m);
  const uninstallSection = installerScript.slice(uninstallDelete, files);
  assert.match(
    uninstallSection,
    /^Type: filesandordirs; Name: "\{app\}\\resources\\app\\node-compile-cache"$/m,
    'uninstalling removes the compile cache entries written after install',
  );
  for (const line of installerScript.slice(installDelete, files).split('\n').filter((entry) => entry.startsWith('Type:'))) {
    assert.match(line, /Name: "\{app\}\\resources\\app\\/, `only the app's own files may be cleared: ${line}`);
  }
});

test('every install registers the deck file type, .rtms, with its icon (Sprint 172, #940)', async () => {
  const installerScript = (await readFile(installerScriptPath, 'utf8')).replace(/\r\n/g, '\n');
  const section = (name) => {
    const start = installerScript.indexOf(`\n[${name}]\n`);
    assert.ok(start >= 0, `[${name}] exists`);
    const next = installerScript.indexOf('\n[', start + 1);
    return installerScript.slice(start, next < 0 ? undefined : next);
  };

  assert.match(installerScript, /^#ifndef DeckIconPath\n\s+#define DeckIconPath "\.\.\\\.\.\\branding\\win32\\deck\.ico"\n#endif$/m);
  assert.match(section('Setup'), /^ChangesAssociations=yes$/m, 'Explorer redraws file icons after install and uninstall');
  assert.match(
    section('Files'),
    /^Source: "\{#DeckIconPath\}"; DestDir: "\{app\}\\resources"; DestName: "deck\.ico"; Flags: ignoreversion$/m,
  );

  const registry = section('Registry');
  const deckLines = registry.split('\n').filter((line) => /rtms/.test(line) && line.startsWith('Root:'));
  // HKA: the current user's classes, or every user's in an "Install for all users" install.
  assert.deepEqual(deckLines, [
    'Root: HKA; Subkey: "Software\\Classes\\.rtms"; ValueType: string; ValueName: ""; ValueData: "Ritemark.rtms"; Flags: uninsdeletekeyifempty',
    'Root: HKA; Subkey: "Software\\Classes\\.rtms\\OpenWithProgids"; ValueType: string; ValueName: "Ritemark.rtms"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty',
    'Root: HKA; Subkey: "Software\\Classes\\Ritemark.rtms"; ValueType: string; ValueName: ""; ValueData: "Ritemark Deck"; Flags: uninsdeletekey',
    'Root: HKA; Subkey: "Software\\Classes\\Ritemark.rtms\\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\\resources\\deck.ico"',
    'Root: HKA; Subkey: "Software\\Classes\\Ritemark.rtms\\shell\\open\\command"; ValueType: string; ValueName: ""; ValueData: """{app}\\{#AppExeName}"" ""%1"""',
  ]);
  for (const line of deckLines) {
    assert.doesNotMatch(line, /Tasks:|Check:/, 'Ritemark owns .rtms: it is never behind the unchecked .md task');
  }
  // The .md association stays behind its task, as before.
  for (const line of registry.split('\n').filter((entry) => /Ritemark\.md|\\\.md"|\\\.markdown"/.test(entry))) {
    assert.match(line, /Tasks: associatewithfiles$/, line);
  }

  // #1076: .md and .markdown list Ritemark.md in OpenWithProgids, so Ritemark stays in
  // Open with after another app takes the default; uninstall removes only that value.
  const markdownLines = registry.split('\n').filter((line) => /\\\.(md|markdown)(\\|")/.test(line) && line.startsWith('Root:'));
  assert.deepEqual(markdownLines, [
    'Root: HKCU; Subkey: "Software\\Classes\\.md"; ValueType: string; ValueName: ""; ValueData: "Ritemark.md"; Flags: uninsdeletekeyifempty; Tasks: associatewithfiles',
    'Root: HKCU; Subkey: "Software\\Classes\\.md\\OpenWithProgids"; ValueType: string; ValueName: "Ritemark.md"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty; Tasks: associatewithfiles',
    'Root: HKCU; Subkey: "Software\\Classes\\.markdown"; ValueType: string; ValueName: ""; ValueData: "Ritemark.md"; Flags: uninsdeletekeyifempty; Tasks: associatewithfiles',
    'Root: HKCU; Subkey: "Software\\Classes\\.markdown\\OpenWithProgids"; ValueType: string; ValueName: "Ritemark.md"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty; Tasks: associatewithfiles',
  ]);

  // One icon with the Experience lead's six drawn sizes; 256 px as PNG, the rest as 32-bit bitmaps.
  const icon = await readFile(path.join(projectRoot, 'branding', 'win32', 'deck.ico'));
  assert.equal(icon.readUInt16LE(0), 0);
  assert.equal(icon.readUInt16LE(2), 1, 'an icon resource');
  const frames = [];
  for (let index = 0; index < icon.readUInt16LE(4); index++) {
    const entry = 6 + 16 * index;
    const size = icon[entry] || 256;
    const offset = icon.readUInt32LE(entry + 12);
    assert.equal(icon[entry + 1] || 256, size, 'square frames');
    assert.equal(icon.readUInt16LE(entry + 6), 32, 'every frame is 32-bit');
    assert.ok(offset + icon.readUInt32LE(entry + 8) <= icon.length, 'the frame lies inside the file');
    const png = icon.subarray(offset, offset + 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(png, size === 256, `${size} px is ${size === 256 ? 'PNG' : 'a bitmap'}`);
    frames.push(size);
  }
  assert.deepEqual(frames, [16, 24, 32, 48, 64, 256]);
});

test('the install round trip checks the deck file type both ways (Sprint 172, #940)', async () => {
  const normalized = (text) => text.replace(/\r\n/g, '\n');
  const [registryProbe, roundtrip, canaryWorkflow] = (await Promise.all([
    readFile(registryProbePath, 'utf8'),
    readFile(roundtripPath, 'utf8'),
    readFile(canaryWorkflowPath, 'utf8'),
  ])).map(normalized);

  assert.match(roundtrip, /RITEMARK_CI_INSTALL_ROOT = \$installRoot/, 'the round trip names the install folder');
  assert.doesNotMatch(canaryWorkflow, /RITEMARK_CI_INSTALL_ROOT/, 'the canary\'s synthetic registration has no install to check');
  assert.match(registryProbe, /\$installRoot = \$env:RITEMARK_CI_INSTALL_ROOT/);
  assert.match(registryProbe, /\$deckFileType = if \(\[string\]::IsNullOrWhiteSpace\(\$installRoot\)\) \{ \$null \}/);
  assert.match(registryProbe, /'HKCU:\\Software\\Classes\\\.rtms'/);
  assert.match(registryProbe, /'HKCU:\\Software\\Classes\\Ritemark\.rtms'/);

  // D1: the harness may move ahead of a product source. Every installer from
  // 2.3.0 on must register the type; an earlier one (a canary replay of a
  // preserved installer) is checked only if it wrote the keys.
  assert.match(registryProbe, /\$deckFileTypeSince = \[version\]'2\.3\.0'/);
  assert.match(registryProbe, /\$deckFileTypeRequired = \[version\][^\n]+-ge \$deckFileTypeSince/);
  assert.match(
    registryProbe,
    /if \(\$mode -eq 'verify-installed' -and -not \$deckFileTypeRequired -and -not \$written\) \{\n\s+Write-Host "The deck file type is not checked/,
  );

  // #1076: the association round trip checks Ritemark.md in .md/.markdown Open with.
  assert.match(registryProbe, /\$markdownOpenWith = @\('\.md', '\.markdown'\)/);
  assert.match(registryProbe, /\$markdownOpenWithSince = \[version\]'2\.6\.0'/);
  assert.match(registryProbe, /Test-OpenWithProgId "HKCU:\\Software\\Classes\\\$extension" 'Ritemark\.md'/);
  assert.match(registryProbe, /throw "OpenWithProgids lists Ritemark\.md for/);
  assert.match(registryProbe, /throw "Uninstall left Ritemark\.md in OpenWithProgids/);

  assert.match(registryProbe, /\$deckFileType\.ProgId -ne 'Ritemark\.rtms'/);
  assert.match(registryProbe, /-not \$deckFileType\.InOpenWith/);
  assert.match(registryProbe, /\$deckFileType\.Name -ne 'Ritemark Deck'/);
  assert.match(registryProbe, /\$expectedIcon = "\$root\\resources\\deck\.ico"/);
  assert.match(registryProbe, /-not \$deckFileType\.IconFileExists/, 'the icon file itself is installed');
  assert.match(registryProbe, /\$expectedCommand = '"' \+ "\$root\\Ritemark\.exe" \+ '" "%1"'/);
  assert.match(registryProbe, /\$written = \$deckFileType\.ExtensionKey -or \$deckFileType\.ProgIdKey/);
  assert.match(
    registryProbe,
    /if \(\$mode -eq 'verify-uninstalled'\) \{\n\s+if \(\$written\) \{\n\s+throw "Uninstall left the deck file type behind/,
    'after any uninstall neither key is left, whatever the version',
  );
  assert.match(registryProbe, /DeckFileType = \$deckFileType/, 'the evidence JSON records what was found');
});

test('the standard-user check also updates from the previous release and starts the app', async () => {
  const [workflow, canaryWorkflow, roundtrip, appStarts] = await Promise.all([
    readFile(workflowPath, 'utf8'),
    readFile(canaryWorkflowPath, 'utf8'),
    readFile(roundtripPath, 'utf8'),
    readFile(appStartsPath, 'utf8'),
  ]);

  for (const definition of [workflow, canaryWorkflow]) {
    assert.match(definition, /PREVIOUS_RELEASE_INSTALLER_URL: 'https:\/\/github\.com\/jarmo-productory\/ritemark-public\/releases\/download\/v[0-9.]+\/Ritemark-Setup\.exe'/);
    assert.match(definition, /PREVIOUS_RELEASE_INSTALLER_SHA256: '[0-9a-f]{64}'/);
    assert.match(definition, /- name: Fetch the previous release's installer[\s\S]*?Get-FileHash[\s\S]*?\$env:PREVIOUS_RELEASE_INSTALLER_SHA256/);
    const verification = definition.slice(definition.indexOf('- name: Verify install and uninstall as a standard user'));
    assert.match(verification, /-PreviousInstallerPath \$env:PREVIOUS_INSTALLER_PATH/);
    assert.match(verification, /-PreviousInstallerSha256 \$env:PREVIOUS_RELEASE_INSTALLER_SHA256/);
    assert.match(verification, /-AppStartVerifierPath '[^']*verify-windows-app-starts\.ps1'/);
  }
  assert.match(workflow, /sparse-checkout: \|[\s\S]*?scripts\/verify-windows-app-starts\.ps1/, 'the reviewed harness must carry the start check');
  assert.match(workflow, /-AppStartVerifierPath '\.\.\\ci-harness\\scripts\\verify-windows-app-starts\.ps1'/);

  assert.match(workflow, /^\s+-VerifyAssociationDefaults /m);
  assert.doesNotMatch(canaryWorkflow, /-VerifyAssociationDefaults/);
  assert.match(roundtrip, /\/TASKS=associatewithfiles/);

  const freshUninstalled = roundtrip.indexOf("Invoke-RegistryProbe 'verify-uninstalled'");
  const freshFiles = roundtrip.indexOf('$freshFiles = ');
  const freshStart = roundtrip.indexOf("'fresh-app-start'");
  const previousInstall = roundtrip.indexOf("-Label 'previous-installer'");
  const updateInstall = roundtrip.indexOf("-Label 'update-installer'");
  const staleCheck = roundtrip.indexOf('$staleFiles = @(Get-InstalledFiles');
  const updateStart = roundtrip.indexOf("'update-app-start'");
  const updateUninstall = roundtrip.indexOf("-Label 'update-uninstaller'");
  assert.ok(freshFiles >= 0 && freshFiles < freshUninstalled, "a fresh install's files are recorded before it is uninstalled");
  assert.ok(freshStart > freshFiles && freshStart < freshUninstalled, 'a fresh install must start');
  assert.ok(previousInstall > freshUninstalled, 'the update runs after the fresh round trip');
  assert.ok(updateInstall > previousInstall, 'this release installs over the previous one');
  assert.ok(staleCheck > updateInstall, 'leftovers are checked after the update');
  assert.ok(updateStart > staleCheck, 'the updated app must start');
  const changeDefaults = roundtrip.indexOf("Invoke-RegistryProbe 'replace-association-defaults'");
  const verifyDefaults = roundtrip.indexOf("Invoke-RegistryProbe 'verify-replacement-defaults'");
  assert.ok(changeDefaults > updateStart && changeDefaults < updateUninstall, 'replace defaults before uninstall');
  assert.ok(verifyDefaults > updateUninstall, 'verify replacement defaults after uninstall');
  assert.ok(updateUninstall > updateStart, 'the update is uninstalled last');
  assert.match(roundtrip, /Get-FileHash -LiteralPath \$stagedPreviousInstaller -Algorithm SHA256/, 'the staged previous installer bytes must be checked');
  assert.match(roundtrip, /\/LOG=\$previousInstallLog/);
  assert.match(roundtrip, /\/LOG=\$updateInstallLog/);
  assert.match(roundtrip, /\/LOG=\$updateUninstallLog/);

  assert.match(appStarts, /ExtensionService#_doActivateExtension ritemark\.ritemark/);
  assert.match(appStarts, /'terminated unexpectedly'/);
  assert.match(appStarts, /RITEMARK_BUILD_CHANNEL = 'test'/, 'a test launch is marked as one for usage data');
  for (const flag of ['--user-data-dir', '--extensions-dir', '--shared-data-dir']) {
    assert.match(appStarts, new RegExp(`"${flag}=`), `a test launch gets its own ${flag}`);
  }
});

test('free Windows canary exercises the shared current-user registry verifier', async () => {
  const [canaryWorkflow, registryProbe] = await Promise.all([
    readFile(canaryWorkflowPath, 'utf8'),
    readFile(registryProbePath, 'utf8'),
  ]);

  assert.match(canaryWorkflow, /Verify standard-user process and HKCU boundary/);
  for (const mode of ['seed-canary', 'verify-installed', 'remove-canary', 'verify-uninstalled']) {
    assert.match(canaryWorkflow, new RegExp(`Invoke-CanaryRegistryProbe '${mode}'`));
    assert.match(registryProbe, new RegExp(`'${mode}'`));
  }
  assert.match(registryProbe, /HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall/);
  assert.match(registryProbe, /\$expectedDisplayName = "Ritemark \$expectedVersion"/);
  assert.match(registryProbe, /DisplayName -Value \$expectedDisplayName/);
  assert.match(registryProbe, /DisplayName -ne \$expectedDisplayName/);
  assert.match(canaryWorkflow, /-RedirectStandardOutput \$stdoutPath -RedirectStandardError \$stderrPath/);
  assert.doesNotMatch(registryProbe, /HKEY_USERS|NTUSER\.DAT|reg\.exe/);
});

test('free Windows workflow can replay an immutable preserved installer without rebuilding', async () => {
  const canaryWorkflow = await readFile(canaryWorkflowPath, 'utf8');

  for (const input of ['installer_run_id', 'expected_source_commit', 'expected_sha256', 'expected_version']) {
    assert.match(canaryWorkflow, new RegExp(`\\n\\s{6}${input}:`), `${input} must be an explicit replay input`);
  }
  assert.match(canaryWorkflow, /verify-preserved-installer:/);
  assert.match(canaryWorkflow, /uses: actions\/download-artifact@v4[\s\S]*?run-id: \$\{\{ inputs\.installer_run_id \}\}/);
  assert.match(canaryWorkflow, /Get-FileHash -LiteralPath \$installer -Algorithm SHA256/);
  assert.match(canaryWorkflow, /\$manifest\.source_commit -ne \$expectedSource/);
  assert.match(canaryWorkflow, /verify-windows-installer-roundtrip\.ps1/);
  assert.match(canaryWorkflow, /-EvidenceDirectory 'roundtrip-evidence'/);
  assert.doesNotMatch(
    canaryWorkflow.slice(canaryWorkflow.indexOf('verify-preserved-installer:')),
    /gulp|ISCC|artifact-signing-action|Build VS Code/,
    'the replay path must verify preserved bytes without compiling or signing a new product',
  );
});
