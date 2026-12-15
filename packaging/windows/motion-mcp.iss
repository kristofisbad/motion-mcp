#ifndef AppVersion
  #error "AppVersion must be defined via /DAppVersion=..."
#endif
#ifndef SourceDir
  #error "SourceDir must be defined via /DSourceDir=..."
#endif
#ifndef OutputDir
  #error "OutputDir must be defined via /DOutputDir=..."
#endif
#ifndef OutputBaseFilename
  #error "OutputBaseFilename must be defined via /DOutputBaseFilename=..."
#endif

[Setup]
AppId={{8D6E4B1A-9C3F-4E72-A15B-6F2D8C4E9A01}
AppName=Motion MCP
AppVersion={#AppVersion}
AppPublisher=Motion MCP
PrivilegesRequired=lowest
DefaultDirName={userappdata}\Adobe\CEP\extensions\local.ae-motion-agent
DisableDirPage=yes
DisableProgramGroupPage=yes
LicenseFile=..\..\LICENSE
UninstallFilesDir={localappdata}\Motion MCP\uninstall
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBaseFilename}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
FinishedLabel=Setup has finished installing [name] on your computer.%n%nRestart After Effects, then open Window > Extensions > Motion MCP.
FinishedLabelNoIcons=Setup has finished installing [name] on your computer.%n%nRestart After Effects, then open Window > Extensions > Motion MCP.

[InstallDelete]
Type: filesandordirs; Name: "{app}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
