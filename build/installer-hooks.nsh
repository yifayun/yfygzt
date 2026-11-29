; ---------------------------------------------------------------------------
; Installer hooks for the assisted NSIS wizard.
;
; Problem: when the user picks a drive root (e.g. D:\) in the directory page,
; NSIS keeps the path as "D:\" and the app folder name seems to disappear.
; NSIS's own sanitizer appends ${APP_FILENAME} right before extraction, but the
; wizard field stays misleading. This hook normalises the value when the user
; leaves the directory page and refreshes the visible field (control 1019 in
; the NSIS directory page).
; ---------------------------------------------------------------------------

!include WinMessages.nsh

; Verify the directory when the user clicks Next (DirVerify leave).
!define MUI_DIRECTORYPAGE_VERIFYONLEAVE

Function .onVerifyInstDir
  StrLen $R0 "$INSTDIR"

  ; "D:" -> "D:\<app folder>"
  StrCmp $R0 2 0 checkRoot
  StrCpy $R1 "$INSTDIR" 1 -1
  StrCmp $R1 ":" 0 done
  StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
  Goto refresh

  checkRoot:
  ; "D:\" -> "D:\<app folder>"
  StrCmp $R0 3 0 done
  StrCpy $R1 "$INSTDIR" 1 -1
  StrCmp $R1 "\" 0 done
  StrCpy $INSTDIR "$INSTDIR${APP_FILENAME}"

  refresh:
  FindWindow $R2 "#32770" "" $HWNDPARENT
  GetDlgItem $R3 $R2 1019
  SendMessage $R3 ${WM_SETTEXT} 0 "STR:$INSTDIR"

  done:
FunctionEnd

; Recreate shortcuts with a dedicated icon file (resources/app-icon.ico) and
; tell Explorer to drop its cached icon, so upgrades never keep the old mark.
!macro customInstall
  CreateShortCut "$newDesktopLink" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\resources\app-icon.ico" 0
  CreateShortCut "$newStartMenuLink" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\resources\app-icon.ico" 0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
