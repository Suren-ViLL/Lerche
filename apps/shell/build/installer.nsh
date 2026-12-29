; Clean up the CLI path from earlier installations only.
!include "WinMessages.nsh"
!include "StrFunc.nsh"
!include "nsProcess.nsh"

; Broadcast Environment changes with SMTO_ABORTIFHUNG (matching
; packages/cli/src/install.ts) so hung top-level windows elsewhere on the
; desktop cannot stall install or uninstall for minutes (NSIS's built-in
; SendMessage /TIMEOUT uses SMTO_NORMAL, which waits out the full timeout
; sequentially for every unresponsive window).
!ifndef SMTO_ABORTIFHUNG
  !define SMTO_ABORTIFHUNG 0x0002
!endif
!macro LercheBroadcastEnvironmentChange
  System::Call 'user32::SendMessageTimeoutW(p ${HWND_BROADCAST}, i ${WM_WININICHANGE}, p 0, w "Environment", i ${SMTO_ABORTIFHUNG}, i 5000, p 0)'
!macroend

!macro LercheKillHelper NAME
  ${nsProcess::FindProcess} "${NAME}" $R0
  ${if} $R0 == 0
    ${nsProcess::KillProcess} "${NAME}" $R0
    Sleep 300
  ${endIf}
!macroend

; electron-builder's stock CHECK_APP_RUNNING runs powershell.exe via nsExec
; (CREATE_NEW_CONSOLE + SW_HIDE); Windows Terminal as default host ignores
; SW_HIDE, so every silent update flashed a PowerShell window. nsProcess does
; the same work in-process. Used by both the installer and the uninstaller.
!macro customCheckAppRunning
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
  ${if} $R0 == 0
    ${if} ${isUpdated}
      ; let the app finish quitting on its own
      Sleep 1000
      Goto lercheStopApp
    ${endIf}
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK lercheStopApp
    Quit

    lercheStopApp:
    DetailPrint "$(appClosing)"
    ${nsProcess::CloseProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    Sleep 300
    StrCpy $R1 0

    lercheWaitLoop:
      IntOp $R1 $R1 + 1
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
      ${if} $R0 == 0
        Sleep 1000
        ${nsProcess::KillProcess} "${APP_EXECUTABLE_FILENAME}" $R0
        ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
        ${if} $R0 == 0
          DetailPrint `Waiting for "${PRODUCT_NAME}" to close.`
          Sleep 2000
        ${else}
          Goto lercheAppClosed
        ${endIf}
      ${else}
        Goto lercheAppClosed
      ${endIf}
      ${if} $R1 > 1
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY lercheWaitLoop
        Quit
      ${else}
        Goto lercheWaitLoop
      ${endIf}
    lercheAppClosed:
  ${endIf}
  ; the stock macro closed every process under $INSTDIR; a killed app can
  ; orphan its helpers, which keep their binaries locked
  !insertmacro LercheKillHelper "xlsx-sidecar.exe"
  !insertmacro LercheKillHelper "win-ocr.exe"
  ${nsProcess::Unload}
  !ifndef BUILD_UNINSTALLER
    !insertmacro LercheBeginStagedUpdate
  !endif
!macroend

; A silent update installs into a sibling folder and swaps it in with two
; renames once complete. The template's own order removes the old version
; first, so an update cut short left no app at all (lerche#3324).
; The elevated instance of a per-machine install skips this hook and keeps the
; template's order.
!define LERCHE_STAGING_SUFFIX ".update"
!define LERCHE_RETIRED_SUFFIX ".previous"

!ifndef BUILD_UNINSTALLER
Var lercheStagedFrom
Var lercheOldUninstall
Var lercheOldQuietUninstall
Var lercheOldVersion
Var lercheOldIcon
Var lercheOldName
!ifdef UNINSTALL_REGISTRY_KEY_2
Var lercheOldUninstall2
!endif
!endif

!macro LercheBeginStagedUpdate
  ${if} $lercheStagedFrom == ""
  ${andIf} ${isUpdated}
  ${andIf} ${Silent}
  ${andIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    RMDir /r "$INSTDIR${LERCHE_STAGING_SUFFIX}"
    RMDir /r "$INSTDIR${LERCHE_RETIRED_SUFFIX}"
    ClearErrors
    CreateDirectory "$INSTDIR${LERCHE_STAGING_SUFFIX}"
    ${ifNot} ${Errors}
    ${andIfNot} ${FileExists} "$INSTDIR${LERCHE_RETIRED_SUFFIX}\*.*"
      ReadRegStr $lercheOldUninstall SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      ReadRegStr $lercheOldQuietUninstall SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString
      ReadRegStr $lercheOldVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
      ReadRegStr $lercheOldIcon SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon
      ReadRegStr $lercheOldName SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayName
      ; the template removes no old version when it finds no UninstallString
      DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      !ifdef UNINSTALL_REGISTRY_KEY_2
        ReadRegStr $lercheOldUninstall2 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
        DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
      !endif
      StrCpy $lercheStagedFrom "$INSTDIR"
      StrCpy $INSTDIR "$INSTDIR${LERCHE_STAGING_SUFFIX}"
    ${endIf}
    ClearErrors
  ${endIf}
!macroend

!macro customUnInstallCheck
  ${if} $lercheStagedFrom != ""
    ClearErrors
    ${if} $lercheOldUninstall != ""
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString "$lercheOldUninstall"
    ${endIf}
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${if} $lercheOldUninstall2 != ""
        WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString "$lercheOldUninstall2"
      ${endIf}
    !endif
  ${elseIfNot} ${Errors}
  ${andIf} $R0 != 0
    ; the template's own check, which defining this macro replaces
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    SetErrorLevel 2
    Quit
  ${endIf}
!macroend

; the template wrote these with the staging folder's path
!macro LerchePointRegistryAtInstallDir
  StrCpy $INSTDIR "$lercheStagedFrom"
  !insertmacro registryAddInstallInfo
  !ifmacrodef registerFileAssociations
    !insertmacro registerFileAssociations
  !endif
!macroend

!macro LercheAbandonStagedUpdate
  ${if} $lercheOldUninstall != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString "$lercheOldUninstall"
  ${endIf}
  ${if} $lercheOldQuietUninstall != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString "$lercheOldQuietUninstall"
  ${endIf}
  ${if} $lercheOldVersion != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion "$lercheOldVersion"
  ${endIf}
  ${if} $lercheOldIcon != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon "$lercheOldIcon"
  ${endIf}
  ${if} $lercheOldName != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayName "$lercheOldName"
  ${endIf}
  SetOutPath $TEMP
  RMDir /r "$lercheStagedFrom${LERCHE_STAGING_SUFFIX}"
  SetErrorLevel 2
!macroend

!macro LercheFinishStagedUpdate
  ${if} $lercheStagedFrom != ""
    !insertmacro LerchePointRegistryAtInstallDir
    ; the installer's working directory is the staging folder; leave it or the rename fails
    SetOutPath $TEMP
    ${if} ${FileExists} "$lercheStagedFrom${LERCHE_STAGING_SUFFIX}\${APP_EXECUTABLE_FILENAME}"
    ${andIf} ${FileExists} "$lercheStagedFrom${LERCHE_STAGING_SUFFIX}\resources\app.asar"
      StrCpy $R1 0
      lercheSwapRetry:
        IntOp $R1 $R1 + 1
        ClearErrors
        Rename "$lercheStagedFrom" "$lercheStagedFrom${LERCHE_RETIRED_SUFFIX}"
        ${if} ${Errors}
          ${if} $R1 < 5
            Sleep 1000
            Goto lercheSwapRetry
          ${endIf}
          ${if} ${isForceRun}
            MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" IDRETRY lercheSwapRetry
          ${endIf}
          !insertmacro LercheAbandonStagedUpdate
        ${else}
          ClearErrors
          Rename "$lercheStagedFrom${LERCHE_STAGING_SUFFIX}" "$lercheStagedFrom"
          ${if} ${Errors}
            Rename "$lercheStagedFrom${LERCHE_RETIRED_SUFFIX}" "$lercheStagedFrom"
            !insertmacro LercheAbandonStagedUpdate
          ${else}
            RMDir /r "$lercheStagedFrom${LERCHE_RETIRED_SUFFIX}"
          ${endIf}
        ${endIf}
    ${else}
      ${if} ${isForceRun}
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(decompressionFailed)"
      ${endIf}
      !insertmacro LercheAbandonStagedUpdate
    ${endIf}
    ClearErrors
    SetOutPath $INSTDIR
    ; chosen by the template while $INSTDIR was the staging folder
    ${if} ${FileExists} "$newStartMenuLink"
      StrCpy $launchLink "$newStartMenuLink"
    ${else}
      StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${endIf}
    StrCpy $lercheStagedFrom ""
  ${endIf}
!macroend

; an update cut short between its two renames leaves the app under the retired name
!macro customInit
  ; a killed update can leave the staging folder recorded as the install location
  Push $R0
  StrLen $R0 "${LERCHE_STAGING_SUFFIX}"
  StrCpy $R0 "$INSTDIR" "" -$R0
  ${if} $R0 == "${LERCHE_STAGING_SUFFIX}"
    StrLen $R0 "${LERCHE_STAGING_SUFFIX}"
    StrCpy $R0 "$INSTDIR" -$R0
    ; a folder the user named that way has no install next to it
    ${if} ${FileExists} "$R0\${APP_EXECUTABLE_FILENAME}"
    ${orIf} ${FileExists} "$R0${LERCHE_RETIRED_SUFFIX}\${APP_EXECUTABLE_FILENAME}"
      StrCpy $INSTDIR "$R0"
    ${endIf}
  ${endIf}
  Pop $R0
  ${ifNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${andIf} ${FileExists} "$INSTDIR${LERCHE_RETIRED_SUFFIX}\${APP_EXECUTABLE_FILENAME}"
    RMDir "$INSTDIR"
    Rename "$INSTDIR${LERCHE_RETIRED_SUFFIX}" "$INSTDIR"
    ClearErrors
  ${endIf}
!macroend

!define LERCHE_PATH_MAX 7900
!define LERCHE_CAPABILITIES "Software\${PRODUCT_NAME}\Capabilities"
!define LERCHE_FILE_EXTS "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts"

; Scope templates to our ProgIDs (electron-builder uses fileAssociations.name).
; A shared .ext\ShellNew would overwrite Office/WPS templates. OOXML files
; must be copied from valid packages, never created with NullFile.
!macro LercheRegisterShellNew EXT PROGID
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}\ShellNew" "FileName" "$INSTDIR\resources\shell-new\blank.${EXT}"
!macroend

!macro LercheUnregisterShellNew EXT PROGID
  ; Only remove our own registration, including when uninstalling for an update.
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}\ShellNew" "FileName"
  ${If} $0 == "$INSTDIR\resources\shell-new\blank.${EXT}"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}\ShellNew"
    DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}"
  ${EndIf}
!macroend

; A choice made by browsing to the exe while our document types were missing is
; stored as the type-less Applications\<exe> class, which shows the app icon for
; every file type (lerche#3199). Dropping it lets Windows fall back to the
; extension's default, which is our document type.
!macro LercheDropGenericChoice USER_KEY EXT PROGID
  ReadRegStr $R6 HKU "${USER_KEY}\${LERCHE_FILE_EXTS}\${EXT}\UserChoiceLatest\ProgId" "ProgId"
  ReadRegStr $R7 HKU "${USER_KEY}\${LERCHE_FILE_EXTS}\${EXT}\UserChoice" "ProgId"
  ; what this user falls back to (their own class default, else the machine's) must be ours
  ReadRegStr $R5 HKU "${USER_KEY}\Software\Classes\${EXT}" ""
  ${If} $R5 == ""
    ReadRegStr $R5 HKLM "Software\Classes\${EXT}" ""
  ${EndIf}
  ${If} $R5 != "${PROGID}"
    StrCpy $R6 "-"
  ${EndIf}
  ${If} $R6 == "Applications\${APP_EXECUTABLE_FILENAME}"
    DeleteRegKey HKU "${USER_KEY}\${LERCHE_FILE_EXTS}\${EXT}\UserChoiceLatest"
    DeleteRegKey HKU "${USER_KEY}\${LERCHE_FILE_EXTS}\${EXT}\UserChoice"
  ${ElseIf} $R6 == ""
  ${AndIf} $R7 == "Applications\${APP_EXECUTABLE_FILENAME}"
    DeleteRegKey HKU "${USER_KEY}\${LERCHE_FILE_EXTS}\${EXT}\UserChoice"
  ${EndIf}
!macroend

; These types stay with the system's own editor or with Office: Lerche is
; offered in Open with (class, icon and OpenWithProgids stay registered) but
; gives back the default the stock association macro just took.
!macro LercheOpenWithOnly EXT PROGID SYSTEM_CLASS
  ReadRegStr $R5 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${If} $R5 == "${PROGID}"
    StrCpy $R6 ""
    !if "${SYSTEM_CLASS}" != ""
      EnumRegKey $R6 HKCR "${SYSTEM_CLASS}" 0
    !endif
    ${If} $R6 == ""
      DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
    ${Else}
      WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}" "" "${SYSTEM_CLASS}"
    ${EndIf}
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "${LERCHE_CAPABILITIES}\FileAssociations" ".${EXT}" "${PROGID}"
!macroend

!macro LercheOpenWithOnlyTypes
  !insertmacro LercheOpenWithOnly "txt" "Text Document" "txtfile"
  !insertmacro LercheOpenWithOnly "json" "JSON Document" ""
  !insertmacro LercheOpenWithOnly "mdx" "MDX Document" ""
  !insertmacro LercheOpenWithOnly "xml" "XML Document" "xmlfile"
  !insertmacro LercheOpenWithOnly "yaml" "YAML Document" ""
  !insertmacro LercheOpenWithOnly "yml" "YAML Document" ""
  !insertmacro LercheOpenWithOnly "log" "Log File" "txtfile"
  !insertmacro LercheOpenWithOnly "ini" "Configuration File" "inifile"
  !insertmacro LercheOpenWithOnly "toml" "TOML Document" ""
  !insertmacro LercheOpenWithOnly "conf" "Configuration File" ""
  !insertmacro LercheOpenWithOnly "html" "HTML Document" "htmlfile"
  !insertmacro LercheOpenWithOnly "htm" "HTML Document" "htmlfile"
  !insertmacro LercheOpenWithOnly "xhtml" "XHTML Document" "xhtmlfile"
  !insertmacro LercheOpenWithOnly "mht" "MHTML Web Archive" "mhtmlfile"
  !insertmacro LercheOpenWithOnly "mhtml" "MHTML Web Archive" "mhtmlfile"
  !insertmacro LercheOpenWithOnly "svg" "SVG Vector Image" "svgfile"
  !insertmacro LercheOpenWithOnly "doc" "Word 97-2003 Document" "Word.Document.8"
  !insertmacro LercheOpenWithOnly "dot" "Word 97-2003 Template" "Word.Template.8"
  !insertmacro LercheOpenWithOnly "ppt" "PowerPoint 97-2003 Presentation" "PowerPoint.Show.8"
  !insertmacro LercheOpenWithOnly "vsdx" "Visio Drawing" "Visio.Drawing.15"
  !insertmacro LercheOpenWithOnly "vsdm" "Visio Macro-Enabled Drawing" "Visio.DrawingMacroEnabled.15"
!macroend

; Lists Lerche under Settings > Default apps with each extension mapped to
; its document type, for every extension whose default class opens this install.
!macro LercheRegisterDefaultApp
  DeleteRegKey SHELL_CONTEXT "${LERCHE_CAPABILITIES}"
  WriteRegStr SHELL_CONTEXT "${LERCHE_CAPABILITIES}" "ApplicationName" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "${LERCHE_CAPABILITIES}" "ApplicationDescription" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "${PRODUCT_NAME}" "${LERCHE_CAPABILITIES}"
  ; before the walk below, which repairs choices only for the defaults we keep
  !insertmacro LercheOpenWithOnlyTypes
  StrCpy $R0 0
  lercheClassLoop:
    EnumRegKey $R1 SHELL_CONTEXT "Software\Classes" $R0
    StrCmp $R1 "" lercheClassDone
    IntOp $R0 $R0 + 1
    StrCpy $R2 $R1 1
    StrCmp $R2 "." 0 lercheClassLoop
    ReadRegStr $R3 SHELL_CONTEXT "Software\Classes\$R1" ""
    StrCmp $R3 "" lercheClassLoop
    ReadRegStr $R4 SHELL_CONTEXT "Software\Classes\$R3\shell\open\command" ""
    StrCmp $R4 '$INSTDIR\${APP_EXECUTABLE_FILENAME} "%1"' lercheClassOurs
    StrCmp $R4 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"' 0 lercheClassLoop
    lercheClassOurs:
    WriteRegStr SHELL_CONTEXT "${LERCHE_CAPABILITIES}\FileAssociations" "$R1" "$R3"
    ; every signed-in user: an all-users install may be elevated as another account
    StrCpy $R8 0
    lercheUserLoop:
      EnumRegKey $R9 HKU "" $R8
      StrCmp $R9 "" lercheClassLoop
      IntOp $R8 $R8 + 1
      !insertmacro LercheDropGenericChoice "$R9" "$R1" "$R3"
      Goto lercheUserLoop
  lercheClassDone:
!macroend

; The stock uninstall deletes our classes but leaves each extension's default
; naming them; under HKCU that dead name hides the machine's default (Office).
!macro LercheUnregisterDefaultApp
  StrCpy $R0 0
  lercheReleaseLoop:
    EnumRegValue $R1 SHELL_CONTEXT "${LERCHE_CAPABILITIES}\FileAssociations" $R0
    StrCmp $R1 "" lercheReleaseDone
    IntOp $R0 $R0 + 1
    ReadRegStr $R2 SHELL_CONTEXT "${LERCHE_CAPABILITIES}\FileAssociations" "$R1"
    ReadRegStr $R3 SHELL_CONTEXT "Software\Classes\$R1" ""
    StrCmp $R3 $R2 0 lercheReleaseLoop
    DeleteRegValue SHELL_CONTEXT "Software\Classes\$R1" ""
    Goto lercheReleaseLoop
  lercheReleaseDone:
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "${PRODUCT_NAME}"
  DeleteRegKey SHELL_CONTEXT "${LERCHE_CAPABILITIES}"
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\${PRODUCT_NAME}"
!macroend

!macro customInstall
  !insertmacro LercheFinishStagedUpdate
  Push "$INSTDIR\resources\cli"
  Call LercheCleanLegacyPath
  !insertmacro LercheRegisterShellNew "docx" "Word Document"
  !insertmacro LercheRegisterShellNew "xlsx" "Excel Workbook"
  !insertmacro LercheRegisterShellNew "pptx" "PowerPoint Presentation"
  !insertmacro LercheRegisterDefaultApp
  !insertmacro UPDATEFILEASSOC
!macroend

!macro customUnInstall
  Push "$INSTDIR\resources\cli"
  Call un.LercheRemoveFromUserPath
  Push $0
  !insertmacro LercheUnregisterShellNew "docx" "Word Document"
  !insertmacro LercheUnregisterShellNew "xlsx" "Excel Workbook"
  !insertmacro LercheUnregisterShellNew "pptx" "PowerPoint Presentation"
  Pop $0
  ; an update registers these again; a failed one must leave the old app's intact
  ${IfNot} ${isUpdated}
    !insertmacro LercheUnregisterDefaultApp
  ${EndIf}
  !insertmacro UPDATEFILEASSOC
!macroend

!ifndef BUILD_UNINSTALLER
${StrStr}
${StrRep}
Function LercheCleanLegacyPath
  Exch $0
  Push $1
  Push $2
  ReadRegStr $1 HKCU "Environment" "Path"
  StrLen $2 $1
  IntCmp $2 ${LERCHE_PATH_MAX} done 0 done
  ${StrStr} $2 ";$1;" ";$0;"
  StrCmp $2 "" done
  StrCpy $1 ";$1;"
  ${StrRep} $1 $1 ";$0;" ";"
  StrCpy $1 $1 -1
  StrCpy $1 $1 "" 1
  WriteRegExpandStr HKCU "Environment" "Path" $1
  !insertmacro LercheBroadcastEnvironmentChange
done:
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
!endif

!ifdef BUILD_UNINSTALLER
${UnStrStr}
${UnStrRep}

Function un.LercheRemoveFromUserPath
  Exch $0 ; directory
  Push $1
  Push $2
  ReadRegStr $1 HKCU "Environment" "Path"
  StrCmp $1 "" done
  ${UnStrStr} $2 ";$1;" ";$0;"
  StrCmp $2 "" done
  StrCpy $1 ";$1;"
  ${UnStrRep} $1 $1 ";$0;" ";"
  ; strip the sentinels added above
  StrCpy $1 $1 -1
  StrCpy $1 $1 "" 1
  WriteRegExpandStr HKCU "Environment" "Path" $1
  !insertmacro LercheBroadcastEnvironmentChange
done:
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
!endif
