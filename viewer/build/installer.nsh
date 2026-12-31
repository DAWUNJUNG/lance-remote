; The sentences of the installer besides the English ones: those of electron-builder are stiff, and some are missing.
; Setting a sentence again is a warning (6030), and warnings stop the build.
; 1042 Korean, 1041 Japanese, 2052 Chinese (simplified), 1028 Chinese (traditional)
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

  LangString win7Required 1041 "この Windows は古いため、インストールできません。"
  LangString x64WinRequired 1041 "64 ビット版の Windows が必要です。"
  LangString installing 1041 "インストールしています。しばらくお待ちください。"
  LangString appRunning 1041 "${PRODUCT_NAME} が起動しています。$\r$\n「OK」を押すと、終了してから続けます。"
  LangString appClosing 1041 "${PRODUCT_NAME} を終了しています。"
  LangString appCannotBeClosed 1041 "${PRODUCT_NAME} を終了できませんでした。$\r$\nご自分で終了してから「再試行」を押してください。"
  LangString areYouSureToUninstall 1041 "${PRODUCT_NAME} をアンインストールしますか？"
  LangString decompressionFailed 1041 "ファイルを展開できませんでした。インストーラーをもう一度開いてください。"
  LangString uninstallFailed 1041 "前のバージョンを削除できませんでした。インストーラーをもう一度開いてください。"

  LangString win7Required 2052 "此 Windows 版本过旧，无法安装。"
  LangString x64WinRequired 2052 "需要 64 位的 Windows。"
  LangString installing 2052 "正在安装，请稍候。"
  LangString appRunning 2052 "${PRODUCT_NAME} 正在运行。$\r$\n点击“确定”将其关闭并继续。"
  LangString appClosing 2052 "正在关闭 ${PRODUCT_NAME}。"
  LangString appCannotBeClosed 2052 "无法关闭 ${PRODUCT_NAME}。$\r$\n请手动关闭，然后点击“重试”。"
  LangString areYouSureToUninstall 2052 "要卸载 ${PRODUCT_NAME} 吗？"
  LangString decompressionFailed 2052 "无法解压文件，请重新打开安装程序。"
  LangString uninstallFailed 2052 "无法移除旧版本，请重新打开安装程序。"

  LangString win7Required 1028 "此 Windows 版本過舊，無法安裝。"
  LangString x64WinRequired 1028 "需要 64 位元的 Windows。"
  LangString installing 1028 "正在安裝，請稍候。"
  LangString appRunning 1028 "${PRODUCT_NAME} 正在執行。$\r$\n按「確定」將其關閉並繼續。"
  LangString appClosing 1028 "正在關閉 ${PRODUCT_NAME}。"
  LangString appCannotBeClosed 1028 "無法關閉 ${PRODUCT_NAME}。$\r$\n請手動關閉，然後按「重試」。"
  LangString areYouSureToUninstall 1028 "要解除安裝 ${PRODUCT_NAME} 嗎？"
  LangString decompressionFailed 1028 "無法解壓縮檔案，請重新開啟安裝程式。"
  LangString uninstallFailed 1028 "無法移除舊版本，請重新開啟安裝程式。"
  !pragma warning pop
!macroend
