# Script NSIS bổ sung cho Privacy Guard (electron-builder: nsis.include).
#
# Khi trình cài đặt / trình gỡ cài đặt bắt đầu chạy, tạo tệp cờ bảo trì
#   %APPDATA%\Privacy Guard\update.lock   với nội dung  {"reason":"installer","pid":<pid>}
# để tiến trình canh gác (guardian) và ứng dụng đang chạy nhường đường (tự thoát êm) thay vì
# khóa phiên Windows / khởi động lại. Cờ chỉ có hiệu lực khi tiến trình ghi cờ còn đang chạy
# (kiểm tra pid ở phía ứng dụng), nên không thể bị lạm dụng để mở khóa màn hình.

!ifndef BUILD_UNINSTALLER
!macro customInit
  Call pgWriteMaintenanceFlag
!macroend

Function pgWriteMaintenanceFlag
  System::Call 'kernel32::GetCurrentProcessId() i .r0'
  CreateDirectory "$APPDATA\Privacy Guard"
  FileOpen $1 "$APPDATA\Privacy Guard\update.lock" w
  FileWrite $1 '{"reason":"installer","pid":$0}'
  FileClose $1
FunctionEnd
!endif

!ifdef BUILD_UNINSTALLER
!macro customUnInit
  Call un.pgWriteMaintenanceFlag
!macroend

Function un.pgWriteMaintenanceFlag
  System::Call 'kernel32::GetCurrentProcessId() i .r0'
  CreateDirectory "$APPDATA\Privacy Guard"
  FileOpen $1 "$APPDATA\Privacy Guard\update.lock" w
  FileWrite $1 '{"reason":"uninstaller","pid":$0}'
  FileClose $1
FunctionEnd
!endif
