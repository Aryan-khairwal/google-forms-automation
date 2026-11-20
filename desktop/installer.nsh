!macro customInstall
  # The browser cache belongs to the user who runs AutoForm.
  ${ifNot} ${UAC_IsAdmin}
    DetailPrint "Setting up Chromium for Google Forms..."
    ClearErrors
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --install-browser' $0
    ${if} ${Errors}
    ${orIf} $0 != 0
      DetailPrint "Chromium setup will retry when you open AutoForm."
      MessageBox MB_OK|MB_ICONEXCLAMATION "Chromium setup did not finish. AutoForm will try again when you open it." /SD IDOK
    ${endif}
  ${endif}
!macroend
