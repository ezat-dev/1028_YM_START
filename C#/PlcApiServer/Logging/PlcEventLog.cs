using System.Text;

namespace PlcApiServer.Logging;

/// <summary>
/// "사람이 읽을 중요 사건"만 남기는 로그 — 통신 끊김/복구, 문제 태그 발생/정상화, 서버 오류.
///   - watchdog.log (plc-watchdog.ps1이 있는 폴더 — 워치독의 서버 꺼짐/복구 기록과 한 파일에서 시간순으로 보임,
///     트레이 메뉴 "워치독 로그 열기"로 바로 열림)
///   - D:\ER_LOG\YYYYMMDD.log (날짜별 보관)
/// 두 곳에 같은 줄을 쓴다. 2초마다 같은 실패를 반복해서 쓰지 않도록, 호출하는 쪽은 "상태가 바뀔 때"만 부른다.
/// 기술적인 상세(예외 원문, 재연결 시도)는 D:\SC_LOG(ScFileLogger)에 그대로 남는다.
/// </summary>
public static class PlcEventLog
{
    private static readonly object _lock = new();
    private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);

    // 실행 파일(bin\Release\net8.0) 기준으로 위로 올라가며 plc-watchdog.ps1이 있는 폴더를 찾는다.
    // 못 찾으면(다른 위치에서 실행) watchdog.log에는 쓰지 않고 ER_LOG에만 쓴다.
    private static readonly string? WatchdogLogPath = FindWatchdogLog();

    private static string? FindWatchdogLog()
    {
        try
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            for (int i = 0; i < 6 && dir != null; i++, dir = dir.Parent)
                if (File.Exists(Path.Combine(dir.FullName, "plc-watchdog.ps1")))
                    return Path.Combine(dir.FullName, "watchdog.log");
        }
        catch { }
        return null;
    }

    /// <param name="kind">짧은 분류 — 예: "통신끊김", "통신복구", "태그이상", "태그정상", "서버오류"</param>
    public static void Write(string kind, string message)
    {
        ErFileLogger.Write(kind, message);
        if (WatchdogLogPath == null) return;

        string line = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} [{kind}] {message}{Environment.NewLine}";
        lock (_lock)
        {
            // 워치독(PowerShell)도 같은 파일에 쓰므로 잠깐 겹치면 몇 번 다시 시도한다.
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try
                {
                    using var fs = new FileStream(WatchdogLogPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
                    var bytes = Utf8NoBom.GetBytes(line);
                    fs.Write(bytes, 0, bytes.Length);
                    return;
                }
                catch (IOException) { Thread.Sleep(30); }
                catch { return; }   // 로그 실패는 서비스 동작에 영향 없이 무시
            }
        }
    }

    // "1시간 2분 3초" / "45초" 형태
    public static string Duration(TimeSpan t)
    {
        if (t < TimeSpan.Zero) t = TimeSpan.Zero;
        var parts = new List<string>();
        if (t.Days > 0) parts.Add($"{t.Days}일");
        if (t.Hours > 0) parts.Add($"{t.Hours}시간");
        if (t.Minutes > 0) parts.Add($"{t.Minutes}분");
        if (t.Seconds > 0 || parts.Count == 0) parts.Add($"{t.Seconds}초");
        return string.Join(" ", parts);
    }
}
