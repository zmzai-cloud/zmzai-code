Unicode true
RequestExecutionLevel user
ManifestDPIAware true
CRCCheck force
SetCompress off
!include "MUI2.nsh"
!include "x64.nsh"

!define NAME "ZMZAI Code"
!define ENTRY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ZMZAI Code"
!define APP "$INSTDIR\app"
!define PROGRAM "${APP}\ZMZAI Code.exe"
!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
Name "${NAME}"
OutFile "ZMZAI-Code-Installer.exe"
VIProductVersion "${FILE_VERSION}"
VIAddVersionKey "CompanyName" "ZMZAI"
VIAddVersionKey "ProductName" "${NAME}"
VIAddVersionKey "FileDescription" "ZMZAI Code Setup (Windows x64)"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "© ZMZAI"

!define MUI_WELCOMEPAGE_TEXT "$(Welcome)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "${PROGRAM}"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString Welcome ${LANG_ENGLISH} "Install ZMZAI Code ${VERSION} for the current user, with desktop and Start menu shortcuts.$\r$\n$\r$\n$INSTDIR$\r$\n$\r$\nPlease quit ZMZAI Code before continuing. Your projects, settings and sessions will be preserved."
LangString Welcome ${LANG_SIMPCHINESE} "为当前用户安装 ZMZAI Code ${VERSION}，并创建桌面和开始菜单快捷方式。$\r$\n$\r$\n$INSTDIR$\r$\n$\r$\n请先退出正在运行的 ZMZAI Code。安装和卸载都会保留项目、设置和历史会话。"
LangString Busy ${LANG_ENGLISH} "Quit ZMZAI Code and any other installer, then try again."
LangString Busy ${LANG_SIMPCHINESE} "请先退出 ZMZAI Code 和其他安装程序，再重试。"
LangString Invalid ${LANG_ENGLISH} "Unrecognized installation directory. Check $INSTDIR before continuing."
LangString Invalid ${LANG_SIMPCHINESE} "无法确认安装目录归属，请检查 $INSTDIR 后重试。"
LangString Unsupported ${LANG_ENGLISH} "This installer requires 64-bit Windows with the system tar.exe."
LangString Unsupported ${LANG_SIMPCHINESE} "请使用带有系统 tar.exe 的 64 位 Windows。"
LangString Failure ${LANG_ENGLISH} "Setup failed. Check disk space and write access, then try again."
LangString Failure ${LANG_SIMPCHINESE} "安装失败，请检查磁盘空间和目录写入权限后重试。"

Var stage
Var tar
Var existing

!macro fail message
  MessageBox MB_OK|MB_ICONSTOP "$(${message})" /SD IDOK
  SetErrorLevel 1
  Abort
!macroend

; Pin the per-user path even for /D= or _?= overrides. Files owned by
; Setup stay outside app, where they survive the client's ZIP directory swap.
!macro init
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\ZMZAI Code"
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\ZMZAI-Code-Setup") p .r0 ?e'
  Pop $1
  ${If} $1 = 183
  ${OrIf} $0 = 0
    !insertmacro fail Busy
  ${EndIf}
!macroend

; Never replace a portable copy or delete an unrecognized folder.
!macro checkExisting
  ReadRegStr $0 HKCU "${ENTRY}" "InstallLocation"
  ${If} $0 != $INSTDIR
  ${OrIfNot} ${FileExists} "$INSTDIR\Uninstall.exe"
  ${OrIfNot} ${FileExists} "${APP}\zmzai-portable.json"
  ${OrIfNot} ${FileExists} "${PROGRAM}"
    !insertmacro fail Invalid
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w "${APP}") i .r0'
  IntOp $0 $0 & 0x400
  ${If} $0 <> 0
    !insertmacro fail Invalid
  ${EndIf}
  ; Opening the image for exclusive write fails while the program is running.
  System::Call 'kernel32::CreateFileW(w "${PROGRAM}", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p .r0'
  ${If} $0 = -1
    !insertmacro fail Busy
  ${EndIf}
  System::Call 'kernel32::CloseHandle(p r0)'
!macroend

Function .onInit
  !insertmacro init
  StrCpy $tar "$WINDIR\Sysnative\tar.exe"
  ${IfNot} ${FileExists} "$tar"
    StrCpy $tar "$SYSDIR\tar.exe"
  ${EndIf}
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${FileExists} "$tar"
    !insertmacro fail Unsupported
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro init
FunctionEnd

Section "ZMZAI Code"
  StrCpy $existing 0
  ${If} ${FileExists} "${APP}\*.*"
  ${OrIf} ${FileExists} "$INSTDIR\Uninstall.exe"
    !insertmacro checkExisting
    StrCpy $existing 1
  ${EndIf}
  SetOutPath "$INSTDIR"
  ClearErrors
  GetTempFileName $stage "$INSTDIR"
  IfErrors failed
  Delete "$stage"
  CreateDirectory "$stage\app"
  IfErrors failed
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=payload.zip "${PAYLOAD}"
  nsExec::Exec '"$tar" -xf "payload.zip" -C "$stage\app"'
  Pop $0
  Delete "$PLUGINSDIR\payload.zip"
  StrCmp $0 "0" 0 discard
  IfFileExists "$stage\app\ZMZAI Code.exe" 0 discard
  IfFileExists "$stage\app\zmzai-portable.json" 0 discard
  IfFileExists "$stage\app\resources\app.asar" 0 discard
  ClearErrors
  WriteUninstaller "$stage\Uninstall.exe"
  IfErrors discard
  ${If} $existing = 1
    Rename "${APP}" "$stage\previous"
    IfErrors discard
    Rename "$INSTDIR\Uninstall.exe" "$stage\previous.exe"
    IfErrors restore
  ${EndIf}
  Rename "$stage\app" "${APP}"
  IfErrors restore
  Rename "$stage\Uninstall.exe" "$INSTDIR\Uninstall.exe"
  IfErrors rollback
  ClearErrors
  WriteRegStr HKCU "${ENTRY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${ENTRY}" "Publisher" "ZMZAI"
  WriteRegStr HKCU "${ENTRY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ENTRY}" "DisplayIcon" '"$INSTDIR\Uninstall.exe",0'
  WriteRegStr HKCU "${ENTRY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ENTRY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ENTRY}" "NoModify" 1
  WriteRegDWORD HKCU "${ENTRY}" "NoRepair" 1
  WriteRegStr HKCU "${ENTRY}" "DisplayVersion" "${VERSION}"
  IfErrors unregister
  SetOutPath "${APP}"
  CreateShortCut "$DESKTOP\ZMZAI Code.lnk" "${PROGRAM}" "" "$INSTDIR\Uninstall.exe" 0
  CreateShortCut "$SMPROGRAMS\ZMZAI Code.lnk" "${PROGRAM}" "" "$INSTDIR\Uninstall.exe" 0
  RMDir /r "$stage\previous"
  Delete "$stage\previous.exe"
  RMDir "$stage"
  Goto done

  unregister:
    StrCmp $existing 1 +2
    DeleteRegKey HKCU "${ENTRY}"
    Delete "$INSTDIR\Uninstall.exe"
  rollback:
    Rename "${APP}" "$stage\app"
  restore:
    IfFileExists "$stage\previous.exe" 0 +2
    Rename "$stage\previous.exe" "$INSTDIR\Uninstall.exe"
    IfFileExists "$stage\previous\*.*" 0 +2
    Rename "$stage\previous" "${APP}"
  discard:
    ; Never recurse through the parent or a previous version left by a failed restore.
    RMDir /r "$stage\app"
    Delete "$stage\Uninstall.exe"
    RMDir "$stage"
  failed:
    !insertmacro fail Failure
  done:
SectionEnd

Section "Uninstall"
  !insertmacro checkExisting
  SetOutPath "$TEMP"
  ClearErrors
  RMDir /r "${APP}"
  ${If} ${Errors}
    !insertmacro fail Busy
  ${EndIf}
  Delete "$DESKTOP\ZMZAI Code.lnk"
  Delete "$SMPROGRAMS\ZMZAI Code.lnk"
  DeleteRegKey HKCU "${ENTRY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
