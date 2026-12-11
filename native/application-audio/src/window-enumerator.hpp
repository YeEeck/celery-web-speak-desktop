#pragma once

#include <string>
#include <vector>

namespace application_audio {

struct EnumeratedWindow {
  std::string hwnd_decimal;
  std::string title;
  std::string app_name;
  std::string executable_path;
};

struct WindowIdentity {
  std::string hwnd_decimal;
  std::string app_name;
  std::string executable_path;
};

// Enumerates minimized top-level windows. Chromium's WGC enumerator does not
// return them; this is only a supplement to desktopCapturer.getSources.
std::vector<EnumeratedWindow> EnumerateMinimizedWindows();

// Resolves application identity for the given decimal HWND strings.
std::vector<WindowIdentity> DescribeWindows(const std::vector<std::string>& hwnd_decimals);

}  // namespace application_audio
