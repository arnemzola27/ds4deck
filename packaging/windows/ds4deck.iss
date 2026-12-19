; Inno Setup script for Ds4Deck (Credits: Andrew Zein / Arnem27)
#define MyAppName "Ds4Deck"
#define MyAppVersion "0.4.0"
#define MyAppPublisher "Andrew Zein (Arnem27)"
#define MyAppExeName "ds4deck.exe"

[Setup]
AppId={{7B6C7B5C-2C3B-4A6A-9E8D-3C1A5F0B2E41}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\dist\windows
OutputBaseFilename=ds4deck-0.4.0-win64-setup
Compression=lzma
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Files]
Source: "..\build\windows\ds4deck\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"; Flags: unchecked

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
