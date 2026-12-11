#include "window-enumerator.hpp"

#include <windows.h>
#include <dwmapi.h>

#include <cstdint>
#include <utility>
#include <vector>

namespace application_audio {
namespace {

constexpr DWORD kTitleTimeoutMs = 50;
constexpr int kTitleBufferLength = 512;

bool IsCloaked(HWND hwnd) {
  DWORD cloaked = 0;
  const HRESULT result = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked));
  return SUCCEEDED(result) && cloaked != 0;
}

bool ReadWindowTitle(HWND hwnd, std::wstring* title) {
  wchar_t buffer[kTitleBufferLength] = {};
  DWORD_PTR copied = 0;
  const LRESULT length = SendMessageTimeoutW(
      hwnd, WM_GETTEXT, kTitleBufferLength, reinterpret_cast<LPARAM>(buffer),
      SMTO_ABORTIFHUNG | SMTO_BLOCK, kTitleTimeoutMs, &copied);
  if (length == 0) return false;
  title->assign(buffer);
  return !title->empty();
}

std::string ToUtf8(const std::wstring& value) {
  if (value.empty()) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()),
                                       nullptr, 0, nullptr, nullptr);
  if (size <= 0) return {};
  std::string output(static_cast<std::size_t>(size), '\0');
  WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()),
                      output.data(), size, nullptr, nullptr);
  return output;
}

BOOL CALLBACK EnumMinimizedWindow(HWND hwnd, LPARAM parameter) {
  auto* windows = reinterpret_cast<std::vector<EnumeratedWindow>*>(parameter);
  // Minimized windows keep WS_VISIBLE, so IsIconic is the discriminator.
  // Hidden helper windows can also report IsIconic; require visibility.
  if (!IsIconic(hwnd) || !IsWindowVisible(hwnd)) return TRUE;

  DWORD process_id = 0;
  GetWindowThreadProcessId(hwnd, &process_id);
  if (process_id == 0 || process_id == GetCurrentProcessId()) return TRUE;

  const LONG_PTR extended_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  if ((extended_style & WS_EX_TOOLWINDOW) != 0) return TRUE;
  if (GetWindow(hwnd, GW_OWNER) != nullptr) return TRUE;
  if (IsCloaked(hwnd)) return TRUE;

  std::wstring title;
  if (!ReadWindowTitle(hwnd, &title)) return TRUE;

  std::string title_utf8 = ToUtf8(title);
  if (title_utf8.empty()) return TRUE;

  windows->push_back({
      std::to_string(reinterpret_cast<std::uintptr_t>(hwnd)),
      std::move(title_utf8),
  });
  return TRUE;
}

}  // namespace

std::vector<EnumeratedWindow> EnumerateMinimizedWindows() {
  std::vector<EnumeratedWindow> windows;
  EnumWindows(EnumMinimizedWindow, reinterpret_cast<LPARAM>(&windows));
  return windows;
}

}  // namespace application_audio
