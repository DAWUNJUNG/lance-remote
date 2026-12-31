; The Korean sentences of the installer: those of electron-builder are stiff, and half of them are missing.
; Setting a sentence again is a warning (6030), and warnings stop the build. 1042 is Korean.
!macro customHeader
  !pragma warning push
  !pragma warning disable 6030
  LangString win7Required 1042 "이 윈도우는 너무 오래돼서 설치할 수 없어요."
  LangString x64WinRequired 1042 "64비트 윈도우에만 설치할 수 있어요."
  LangString installing 1042 "설치하고 있어요. 잠시만 기다려 주세요."
  LangString appRunning 1042 "${PRODUCT_NAME}가 켜져 있어요.$\r$\n‘확인’을 누르면 끄고 이어서 할게요."
  LangString appClosing 1042 "${PRODUCT_NAME}를 끄고 있어요."
  LangString appCannotBeClosed 1042 "${PRODUCT_NAME}를 끄지 못했어요.$\r$\n직접 끈 다음 ‘다시 시도’를 눌러 주세요."
  LangString areYouSureToUninstall 1042 "${PRODUCT_NAME}를 지울까요?"
  LangString decompressionFailed 1042 "파일을 풀지 못했어요. 설치 파일을 다시 열어 주세요."
  LangString uninstallFailed 1042 "이전 버전을 지우지 못했어요. 설치 파일을 다시 열어 주세요."
  !pragma warning pop
!macroend
