Unicode true
RequestExecutionLevel user
Name "yomawari"
!ifdef ISOLATED_SMOKE
OutFile "..\..\dist\yomawari-windows-x64-smoke.exe"
!else
OutFile "..\..\dist\yomawari-windows-x64-unsigned.exe"
!endif
InstallDir "$LOCALAPPDATA\Programs\yomawari"
ShowInstDetails show
ShowUninstDetails show
Page components
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

!macro RequireAppStopped
  ; Windows denies write access to the running image. Probe without writing.
  IfFileExists "$INSTDIR\payload\node.exe" 0 appStopped
  ClearErrors
  FileOpen $0 "$INSTDIR\payload\node.exe" a
  IfErrors 0 probeClosed
  MessageBox MB_OK|MB_ICONEXCLAMATION "Close yomawari and try again." /SD IDOK
  SetErrorLevel 2
  Quit
probeClosed:
  FileClose $0
appStopped:
!macroend

Section "yomawari (required)"
  SectionIn RO
  !insertmacro RequireAppStopped
  SetShellVarContext current
  SetOutPath "$INSTDIR\payload"
  File /r "..\..\dist\windows-payload\*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\uninstall.exe"
!ifndef ISOLATED_SMOKE
  CreateShortcut "$SMPROGRAMS\yomawari.lnk" "$INSTDIR\payload\start.cmd"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\yomawari" "DisplayName" "yomawari"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\yomawari" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\yomawari" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\yomawari" "NoRepair" 1
!endif
SectionEnd

Section "Uninstall"
  !insertmacro RequireAppStopped
  SetShellVarContext current
!ifndef ISOLATED_SMOKE
  Delete "$SMPROGRAMS\yomawari.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\yomawari"
!endif
  ; Settings and SQLite live outside the install directory.
  RMDir /r "$INSTDIR\payload\web"
  Delete "$INSTDIR\payload\LICENSE"
  Delete "$INSTDIR\payload\launch.mjs"
  Delete "$INSTDIR\payload\local.env.example"
  Delete "$INSTDIR\payload\node.exe"
  Delete "$INSTDIR\payload\server.mjs"
  Delete "$INSTDIR\payload\server-licenses.txt"
  Delete "$INSTDIR\payload\start.cmd"
  Delete "$INSTDIR\payload\version.txt"
  RMDir "$INSTDIR\payload"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
