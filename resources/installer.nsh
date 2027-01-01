; electron-builder keeps a copy of the installer on the PC for an updater. Brahma has none, so the 107 MB go.
!macro customInstall
  RMDir /r "$LOCALAPPDATA\brahma-updater"
!macroend
