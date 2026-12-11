#include "window-enumerator.hpp"

#include <windows.h>
#include <dwmapi.h>

#include <cerrno>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <iterator>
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

std::wstring ProcessImagePath(DWORD process_id) {
  HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, process_id);
  if (!process) return {};
  wchar_t buffer[32768] = {};
  DWORD size = static_cast<DWORD>(std::size(buffer));
  std::wstring path;
  if (QueryFullProcessImageNameW(process, 0, buffer, &size)) {
    path.assign(buffer, size);
  }
  CloseHandle(process);
  return path;
}

std::wstring ReadVersionString(const std::wstring& path, const wchar_t* name) {
  DWORD handle = 0;
  const DWORD size = GetFileVersionInfoSizeW(path.c_str(), &handle);
  if (size == 0) return {};
  std::vector<BYTE> data(size);
  if (!GetFileVersionInfoW(path.c_str(), 0, size, data.data())) return {};

  struct Translation {
    WORD language;
    WORD code_page;
  };
  Translation* translations = nullptr;
  UINT translation_bytes = 0;
  if (!VerQueryValueW(data.data(), L"\\VarFileInfo\\Translation",
                      reinterpret_cast<LPVOID*>(&translations), &translation_bytes) ||
      translation_bytes < sizeof(Translation) || translations == nullptr) {
    return {};
  }

  wchar_t query[128] = {};
  swprintf_s(query, L"\\StringFileInfo\\%04x%04x\\%s", translations[0].language,
             translations[0].code_page, name);
  wchar_t* value = nullptr;
  UINT value_chars = 0;
  if (!VerQueryValueW(data.data(), query, reinterpret_cast<LPVOID*>(&value), &value_chars) ||
      value_chars == 0 || value == nullptr) {
    return {};
  }
  return std::wstring(value);
}

std::wstring FileStem(const std::wstring& path) {
  const std::size_t slash = path.find_last_of(L"\\/");
  std::wstring name = slash == std::wstring::npos ? path : path.substr(slash + 1);
  const std::size_t dot = name.find_last_of(L'.');
  if (dot != std::wstring::npos) name.resize(dot);
  return name;
}

std::wstring ApplicationName(const std::wstring& executable_path) {
  if (executable_path.empty()) return {};
  std::wstring name = ReadVersionString(executable_path, L"FileDescription");
  if (name.empty()) name = ReadVersionString(executable_path, L"ProductName");
  if (name.empty()) name = FileStem(executable_path);
  return name;
}

bool ParseHwndDecimal(const std::string& value, HWND* hwnd) {
  if (value.empty() || value.front() == '0') return false;
  for (const char character : value) {
    if (character < '0' || character > '9') return false;
  }
  errno = 0;
  char* end = nullptr;
  const unsigned long long parsed = std::strtoull(value.c_str(), &end, 10);
  if (errno != 0 || end == value.c_str() || *end != '\0' || parsed == 0) return false;
  *hwnd = reinterpret_cast<HWND>(static_cast<std::uintptr_t>(parsed));
  return true;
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

  const std::wstring executable_path = ProcessImagePath(process_id);
  const std::wstring app_name = ApplicationName(executable_path);

  windows->push_back({
      std::to_string(reinterpret_cast<std::uintptr_t>(hwnd)),
      std::move(title_utf8),
      ToUtf8(app_name),
      ToUtf8(executable_path),
  });
  return TRUE;
}

}  // namespace

std::vector<EnumeratedWindow> EnumerateMinimizedWindows() {
  std::vector<EnumeratedWindow> windows;
  EnumWindows(EnumMinimizedWindow, reinterpret_cast<LPARAM>(&windows));
  return windows;
}

std::vector<WindowIdentity> DescribeWindows(const std::vector<std::string>& hwnd_decimals) {
  std::vector<WindowIdentity> identities;
  for (const std::string& hwnd_decimal : hwnd_decimals) {
    HWND hwnd = nullptr;
    if (!ParseHwndDecimal(hwnd_decimal, &hwnd) || !IsWindow(hwnd)) continue;
    DWORD process_id = 0;
    GetWindowThreadProcessId(hwnd, &process_id);
    if (process_id == 0) continue;
    const std::wstring executable_path = ProcessImagePath(process_id);
    const std::wstring app_name = ApplicationName(executable_path);
    identities.push_back({
        hwnd_decimal,
        ToUtf8(app_name),
        ToUtf8(executable_path),
    });
  }
  return identities;
}

}  // namespace application_audio
