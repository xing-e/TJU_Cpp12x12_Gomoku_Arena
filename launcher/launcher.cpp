#include <windows.h>
#include <winhttp.h>

#include <cwchar>
#include <string>
#include <vector>

namespace {

std::wstring moduleDirectory() {
    std::vector<wchar_t> buffer(1024);
    for (;;) {
        const DWORD length = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
        if (length == 0) return L".";
        if (length < buffer.size() - 1) {
            std::wstring path(buffer.data(), length);
            const size_t slash = path.find_last_of(L"\\/");
            return slash == std::wstring::npos ? L"." : path.substr(0, slash);
        }
        buffer.resize(buffer.size() * 2);
    }
}

bool fileExists(const std::wstring& path) {
    const DWORD attributes = GetFileAttributesW(path.c_str());
    return attributes != INVALID_FILE_ATTRIBUTES && !(attributes & FILE_ATTRIBUTE_DIRECTORY);
}

std::wstring environmentValue(const wchar_t* name) {
    const DWORD needed = GetEnvironmentVariableW(name, nullptr, 0);
    if (needed == 0) return L"";
    std::wstring value(needed, L'\0');
    const DWORD written = GetEnvironmentVariableW(name, value.data(), needed);
    value.resize(written);
    return value;
}

std::wstring findNode(const std::wstring& root) {
    const std::wstring configured = environmentValue(L"GOMOKU_NODE");
    if (!configured.empty() && fileExists(configured)) return configured;

    const std::wstring localNode = root + L"\\node.exe";
    if (fileExists(localNode)) return localNode;

    std::vector<wchar_t> buffer(32768);
    const DWORD length = SearchPathW(nullptr, L"node.exe", nullptr,
                                     static_cast<DWORD>(buffer.size()), buffer.data(), nullptr);
    if (length > 0 && length < buffer.size()) return std::wstring(buffer.data(), length);
    return L"";
}

unsigned short servicePort() {
    const std::wstring value = environmentValue(L"PORT");
    if (value.empty()) return 4173;
    wchar_t* end = nullptr;
    const unsigned long port = wcstoul(value.c_str(), &end, 10);
    if (!end || *end != L'\0' || port == 0 || port > 65535) return 4173;
    return static_cast<unsigned short>(port);
}

std::wstring quoteArgument(const std::wstring& value) {
    std::wstring quoted = L"\"";
    for (const wchar_t ch : value) {
        if (ch == L'\"') quoted += L"\\";
        quoted += ch;
    }
    quoted += L"\"";
    return quoted;
}

bool serviceIsReady(unsigned short port) {
    bool ready = false;
    HINTERNET session = WinHttpOpen(L"GomokuArenaLauncher/1.0",
                                    WINHTTP_ACCESS_TYPE_NO_PROXY,
                                    WINHTTP_NO_PROXY_NAME,
                                    WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session) return false;
    WinHttpSetTimeouts(session, 600, 600, 600, 600);

    HINTERNET connection = WinHttpConnect(session, L"127.0.0.1", port, 0);
    if (connection) {
        HINTERNET request = WinHttpOpenRequest(connection, L"GET", L"/api/health", nullptr,
                                               WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0);
        if (request) {
            if (WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0,
                                   WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
                WinHttpReceiveResponse(request, nullptr)) {
                DWORD status = 0;
                DWORD statusSize = sizeof(status);
                WinHttpQueryHeaders(request,
                                    WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                                    WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusSize,
                                    WINHTTP_NO_HEADER_INDEX);
                std::string body;
                char buffer[2048];
                DWORD bytesRead = 0;
                while (body.size() < 8192 &&
                       WinHttpReadData(request, buffer, sizeof(buffer), &bytesRead) && bytesRead > 0) {
                    body.append(buffer, bytesRead);
                }
                ready = status == 200 && body.find("\"service\":\"gomoku-arena\"") != std::string::npos;
            }
            WinHttpCloseHandle(request);
        }
        WinHttpCloseHandle(connection);
    }
    WinHttpCloseHandle(session);
    return ready;
}

void openBrowser(unsigned short port) {
    const std::wstring url = L"http://127.0.0.1:" + std::to_wstring(port) + L"/";
    const HINSTANCE result = ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    if (reinterpret_cast<INT_PTR>(result) <= 32) {
        MessageBoxW(nullptr, L"服务已经启动，但无法自动打开浏览器。请手动访问：\nhttp://127.0.0.1:4173",
                    L"五子棋算法对战台", MB_ICONINFORMATION | MB_OK);
    }
}

}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    const std::wstring root = moduleDirectory();
    const unsigned short port = servicePort();

    if (serviceIsReady(port)) {
        openBrowser(port);
        return 0;
    }

    const std::wstring server = root + L"\\server.js";
    if (!fileExists(server)) {
        MessageBoxW(nullptr, L"未找到 server.js。请将 GomokuArena.exe 放在完整项目根目录中，不要单独移动启动器。",
                    L"五子棋算法对战台 · 启动失败", MB_ICONERROR | MB_OK);
        return 1;
    }

    const std::wstring node = findNode(root);
    if (node.empty()) {
        MessageBoxW(nullptr,
                    L"未找到 Node.js。请先安装 Node.js 22 或更高版本，并确保 node.exe 已加入 PATH。\n\n也可以将 node.exe 放在启动器同目录，或通过 GOMOKU_NODE 环境变量指定完整路径。",
                    L"五子棋算法对战台 · 缺少运行环境", MB_ICONERROR | MB_OK);
        return 2;
    }

    const std::wstring runtime = root + L"\\runtime";
    CreateDirectoryW(runtime.c_str(), nullptr);
    const std::wstring logPath = runtime + L"\\server.log";

    SECURITY_ATTRIBUTES security{};
    security.nLength = sizeof(security);
    security.bInheritHandle = TRUE;

    HANDLE log = CreateFileW(logPath.c_str(), FILE_APPEND_DATA,
                             FILE_SHARE_READ | FILE_SHARE_WRITE, &security,
                             OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    HANDLE nullInput = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                   &security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (log == INVALID_HANDLE_VALUE || nullInput == INVALID_HANDLE_VALUE) {
        if (log != INVALID_HANDLE_VALUE) CloseHandle(log);
        if (nullInput != INVALID_HANDLE_VALUE) CloseHandle(nullInput);
        MessageBoxW(nullptr, L"无法创建运行日志。请检查项目目录是否可写。",
                    L"五子棋算法对战台 · 启动失败", MB_ICONERROR | MB_OK);
        return 3;
    }
    SetFilePointer(log, 0, nullptr, FILE_END);

    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdInput = nullInput;
    startup.hStdOutput = log;
    startup.hStdError = log;

    PROCESS_INFORMATION process{};
    std::wstring command = quoteArgument(node) + L" " + quoteArgument(server);
    DWORD creationFlags = CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_BREAKAWAY_FROM_JOB;
    BOOL created = CreateProcessW(node.c_str(), command.data(), nullptr, nullptr, TRUE,
                                  creationFlags, nullptr, root.c_str(), &startup, &process);
    if (!created && GetLastError() == ERROR_ACCESS_DENIED) {
        creationFlags &= ~CREATE_BREAKAWAY_FROM_JOB;
        created = CreateProcessW(node.c_str(), command.data(), nullptr, nullptr, TRUE,
                                 creationFlags, nullptr, root.c_str(), &startup, &process);
    }
    CloseHandle(log);
    CloseHandle(nullInput);

    if (!created) {
        MessageBoxW(nullptr, L"Node.js 进程启动失败。请检查 Node.js 安装与项目目录权限。",
                    L"五子棋算法对战台 · 启动失败", MB_ICONERROR | MB_OK);
        return 4;
    }

    CloseHandle(process.hThread);
    bool ready = false;
    bool exited = false;
    for (int attempt = 0; attempt < 80; ++attempt) {
        if (serviceIsReady(port)) {
            ready = true;
            break;
        }
        DWORD exitCode = STILL_ACTIVE;
        if (GetExitCodeProcess(process.hProcess, &exitCode) && exitCode != STILL_ACTIVE) {
            exited = true;
            break;
        }
        Sleep(250);
    }

    if (!ready) {
        if (!exited) TerminateProcess(process.hProcess, 1);
        CloseHandle(process.hProcess);
        const std::wstring message =
            (exited ? L"本地服务提前退出。" : L"等待本地服务超时。") +
            std::wstring(L"\n\n请检查端口是否被占用、Node.js 是否可用，并查看运行日志：\n") + logPath;
        MessageBoxW(nullptr, message.c_str(), L"五子棋算法对战台 · 启动失败", MB_ICONERROR | MB_OK);
        return 5;
    }

    CloseHandle(process.hProcess);
    openBrowser(port);
    return 0;
}
