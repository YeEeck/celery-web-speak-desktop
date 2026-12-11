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

// Enumerates minimized top-level windows. Chromium's WGC enumerator does not
// return them; this is only a supplement to desktopCapturer.getSources.
std::vector<EnumeratedWindow> EnumerateMinimizedWindows();

}  // namespace application_audio
