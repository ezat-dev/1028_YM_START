// ============================================================================
// PlcPollSettings.cs — PLC별 폴링 주기 (tb_plc.folders_poll_ms / trend_poll_ms / string_poll_ms / dword_poll_ms)
// ============================================================================
// [동작]
//   - 서버가 시작할 때 Program.cs가 Load()를 "한 번만" 부른다 — 주기는 거의 바꾸지 않으므로 매번 DB를 보지 않는다.
//     값을 바꾸면 서버를 재시작해야 반영된다(트레이 메뉴 "PLC 서버 다시 시작").
//   - 값이 NULL이면 서버 기본값(appsettings), 숫자면 그 PLC만 그 주기(ms). 너무 작은 값은 최소값으로 올린다
//     (알람·폴더 100ms, 나머지 1000ms) — PLC를 너무 자주 두드리지 않게.
//   - 서버가 도는 중에 새로 추가한 PLC는 재시작 전까지 기본값으로 돈다.
//   - 컬럼이 아직 없는 DB(구버전)에서도 서버가 뜨도록, 읽기 실패 시 경고만 남기고 전부 기본값을 쓴다.
// [서비스별 적용]
//   - 알람+폴더(LiveTagMonitorService) : PLC마다 따로 도는 반복이 자기 주기(folders_poll_ms)를 쓴다.
//   - 트렌드(TempMonitorService)        : 모든 PLC 값을 한 시각에 한 행으로 저장하는 구조라, 활성 PLC의
//                                         trend_poll_ms 중 가장 작은 값을 전체 저장 주기로 쓴다.
//   - 문자열/더블워드                    : 가장 짧은 주기로 돌면서, 차례가 된 PLC만 읽는다.
// ============================================================================

using MySqlConnector;

namespace PlcApiServer.Services;

public static class PlcPollSettings
{
    public sealed record Row(bool Enabled, int? FoldersMs, int? TrendMs, int? StringMs, int? DwordMs);

    public const int MinFoldersMs = 100;
    public const int MinOtherMs   = 1000;

    private static IReadOnlyDictionary<string, Row> _rows = new Dictionary<string, Row>(StringComparer.OrdinalIgnoreCase);
    public static bool Loaded { get; private set; }

    public static void Load(string connectionString, ILogger logger)
    {
        var rows = new Dictionary<string, Row>(StringComparer.OrdinalIgnoreCase);
        try
        {
            using var conn = new MySqlConnection(connectionString);
            conn.Open();
            using var cmd = new MySqlCommand(
                "SELECT plc_id, enabled, folders_poll_ms, trend_poll_ms, string_poll_ms, dword_poll_ms FROM tb_plc", conn);
            using var rd = cmd.ExecuteReader();
            while (rd.Read())
            {
                int? N(int i) => rd.IsDBNull(i) ? null : rd.GetInt32(i);
                rows[rd.GetString(0)] = new Row(rd.GetBoolean(1), N(2), N(3), N(4), N(5));
            }
            _rows = rows;
            Loaded = true;
        }
        catch (Exception ex)
        {
            // 컬럼이 없는 DB거나 DB가 아직 안 떠 있음 — 서버는 그대로 뜨고 전부 기본 주기로 돈다
            logger.LogWarning(ex, "PLC별 폴링 주기를 읽지 못해 모두 기본값을 씁니다 (tb_plc *_poll_ms)");
            Logging.PlcEventLog.Write("주기설정", $"PLC별 폴링 주기를 읽지 못해 모두 기본값 사용 — {ex.Message}");
            return;
        }

        // 사용 중인 PLC만 중요 로그에 1줄씩 — 재시작할 때 "지금 어떤 주기로 도는지" 바로 보이게
        // (비활성 PLC는 폴링하지 않으므로 개수만 남긴다)
        var active = rows.Where(r => r.Value.Enabled).OrderBy(r => r.Key).ToList();
        if (active.Count == 0)
            Logging.PlcEventLog.Write("주기설정", "사용 중인 PLC 없음");
        foreach (var (id, r) in active)
        {
            string F(string name, int? v, int min) => v == null ? $"{name} 기본" : $"{name} {Clamp(v.Value, min) / 1000.0:0.###}초";
            Logging.PlcEventLog.Write("주기설정",
                $"{id} — {F("알람·폴더", r.FoldersMs, MinFoldersMs)}, {F("트렌드", r.TrendMs, MinOtherMs)}, " +
                $"{F("문자열", r.StringMs, MinOtherMs)}, {F("더블워드", r.DwordMs, MinOtherMs)}");
        }
        int inactive = rows.Count - active.Count;
        Logging.PlcEventLog.Write("주기설정",
            $"트렌드 저장 주기는 사용 중인 PLC 중 가장 짧은 값을 씀{(inactive > 0 ? $" · 비활성 PLC {inactive}대는 폴링 안 함" : "")}");
    }

    private static int Clamp(int v, int min) => Math.Max(min, v);

    // 화면용 — 지금 DB 값이 서버 시작 때 읽어 둔 값과 다르면 true (재시작해야 적용됨)
    public static bool DiffersFromLoaded(string plcId, int? folders, int? trend, int? str, int? dword)
    {
        if (!Loaded) return folders != null || trend != null || str != null || dword != null;
        if (!_rows.TryGetValue(plcId, out var r))
            return folders != null || trend != null || str != null || dword != null;   // 시작 후에 추가된 PLC
        return r.FoldersMs != folders || r.TrendMs != trend || r.StringMs != str || r.DwordMs != dword;
    }

    private static int Pick(string plcId, Func<Row, int?> sel, int defaultMs, int min)
    {
        if (_rows.TryGetValue(plcId, out var r) && sel(r) is int v && v > 0) return Clamp(v, min);
        return defaultMs;
    }

    // PLC 한 대의 주기 (값이 없으면 defaultMs)
    public static int FoldersMs(string plcId, int defaultMs) => Pick(plcId, r => r.FoldersMs, defaultMs, MinFoldersMs);
    public static int StringMs(string plcId, int defaultMs)  => Pick(plcId, r => r.StringMs,  defaultMs, MinOtherMs);
    public static int DwordMs(string plcId, int defaultMs)   => Pick(plcId, r => r.DwordMs,   defaultMs, MinOtherMs);

    // 활성 PLC에 설정된 값 중 가장 작은 것 (설정이 하나도 없으면 null)
    private static int? MinEnabled(Func<Row, int?> sel, int min)
    {
        var vals = _rows.Values.Where(r => r.Enabled).Select(sel).Where(v => v is > 0).Select(v => Clamp(v!.Value, min)).ToList();
        return vals.Count == 0 ? null : vals.Min();
    }

    // 트렌드 저장 주기 = 활성 PLC의 trend_poll_ms 중 가장 작은 값 (없으면 기본값)
    public static int TrendSnapshotMs(int defaultMs) => MinEnabled(r => r.TrendMs, MinOtherMs) ?? defaultMs;

    // 문자열/더블워드 반복 주기 = 기본값과 PLC별 값 중 가장 작은 것 (그 주기로 돌며 차례가 된 PLC만 읽음)
    public static int StringTickMs(int defaultMs) => Math.Min(defaultMs, MinEnabled(r => r.StringMs, MinOtherMs) ?? defaultMs);
    public static int DwordTickMs(int defaultMs)  => Math.Min(defaultMs, MinEnabled(r => r.DwordMs,  MinOtherMs) ?? defaultMs);
}
