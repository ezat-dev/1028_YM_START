// ============================================================================
// LiveTagMonitorService.cs
// ============================================================================
// [파일 역할]
//   웹 요청으로 실행되는 API가 아니라, ASP.NET Core의 BackgroundService(호스트 서비스)다.
//   서버가 기동될 때 Program.cs가 등록해두면, 앱 생명주기 동안 별도의 백그라운드 태스크로
//   계속 돌면서 알아서 폴링을 반복한다.
//
//   원래 알람(tb_alarm_tag)과 폴더태그(folders_tags)는 각자 독립된 폴러로 만들 수도 있었지만,
//   그러면 같은 PLC를 보는 두 시스템이 "PLC → 각자 따로 요청"하게 되어 비효율이 생긴다
//   (예: 알람이 D1, 폴더태그가 D2를 같은 PLC에서 읽으면, 따로 돌면 왕복이 2번, 합치면 1번).
//   그래서 이 서비스는 알람 태그 + 폴더 태그를 "같은 폴링 주기 안에서 하나로 합쳐" 읽는다:
//     - PLC+디바이스 단위로 두 출처의 주소를 합쳐서 청크를 만들고, 한 번에 읽은 뒤
//     - 알람 태그는 기존처럼 "전환(ON/OFF)이 있을 때만 tb_alarm_history에 기록"
//     - 폴더 태그는 "DB에 쓰지 않고 메모리(FolderTagValues)에만 최신값 보관 → API가 즉시 응답"
//   으로 각자 다르게 처리한다. (온도/트랜드는 30초 주기로 "매번 스냅샷 행을 통째로 적재"하는
//   전혀 다른 목적이라 이 서비스에 합치지 않고 TempMonitorService로 계속 분리되어 있다.)
//
// [처리 흐름]
//   1) appsettings.json의 "PlcMonitor" 설정(Enabled/IntervalMs/ChunkSize/TreatNonZeroAsOn)을 읽는다.
//   2) 관리 루프가 TagCacheMs(30초)마다 tb_alarm_tag ⨝ tb_plc, folders_tags ⨝ tb_plc를 조회해서
//      PLC별 목록(CombinedTagRow, 출처 표시 포함)으로 나누고, PLC마다 따로 도는 반복(PlcWorker)에 넘긴다.
//      각 PLC 반복은 IntervalMs(기본 2000ms) 간격으로 PollPlcOnceAsync를 돈다:
//        b) 디바이스(D/M/L/X/Y/B/W/R)별로 묶어서, 두 출처의 주소를 합친 뒤
//           ReadWordsBatchAsync로 "연결 1개"로 순서대로 읽는다.
//        c) 알람 출처 결과는 "그 PLC 그룹의 읽기가 끝나는 즉시"(다른 PLC를 기다리지 않고)
//           AlarmTagValues(직전 상태)와 비교해 전환된 것만 tb_alarm_history에 기록(ProcessAlarmTransitionsAsync).
//           폴더태그 출처 결과는 FolderTagValues[tagId]에 그대로 저장(DB 미기록).
//   3) Program.cs의 /api/foldertag/values 엔드포인트가 이 인스턴스를 DI로 주입받아
//      FolderTagValues를 즉시 JSON으로 반환한다 (PLC 통신 없이 응답).
//   ※ AlarmMonitorService 시절과 달리 이 서비스는 Program.cs에서 AddSingleton으로도
//      등록해야 한다 (API 핸들러가 FolderTagValues를 직접 읽어야 하므로).
//
// [PLC 한 대가 죽었을 때 다른 PLC까지 지연되는 문제 — 두 가지 안전장치]
//   과거 구조는 모든 PLC 그룹을 Task.WhenAll로 다 읽은 "뒤에" 알람 전환 감지+DB 기록을
//   한꺼번에 처리했다. 그래서 PLC1(정상)의 알람이 0.5초만에 읽혀도, 같은 사이클에 낀
//   PLC3(응답없음)의 읽기가 15초 걸리면 PLC1의 알람 기록도 덩달아 15초 늦게 나갔다
//   (알람은 "감지" 용도라 이건 단순 성능저하가 아니라 안전 이슈로 봐야 한다).
//     1) PollOnceAsync: 각 PLC 그룹이 "자기 읽기가 끝나는 즉시" ProcessAlarmTransitionsAsync를
//        호출해서 전환 감지+DB 기록까지 마친다 — 더 이상 Task.WhenAll 전체 완료를 기다리지 않는다.
//        (폴더태그는 원래부터 그룹별 즉시반영이었고, 알람도 동일한 방식으로 맞춘 것.)
//     2) PlcService.EnsureConnectedAsync: 죽은 PLC는 "방금 연결 실패했다"를 기억해서(3초 쿨다운)
//        같은 사이클 안의 나머지 청크들이 매번 3초씩 새로 connect 타임아웃을 겪지 않도록 한다
//        (청크 5개짜리 죽은 PLC가 15초 대신 최초 1회 ~3초로 끝남).
//   두 장치를 합치면 PLC1(정상)의 알람 감지 지연은 PLC3(응답없음) 상태와 완전히 무관해지고,
//   PLC3 자신이 그 사이클에서 잡아먹는 시간도 훨씬 짧아진다.
//     3) (2026-11) 그래도 "다음 바퀴 시작"은 가장 느린 PLC를 기다렸다(PLC 하나가 죽으면 모두의
//        2초 주기가 4~12초로 늘어남) → PLC마다 따로 도는 반복(PlcWorker)으로 바꿔서 완전히 분리했다.
// ============================================================================

using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using MySqlConnector;
using PlcApiServer.Repositories;
using PlcApiServer.Models;

namespace PlcApiServer.Services;

// 폴링 실패 1건 — "실패시에만 로그"용으로 관리 화면(폴링 상태 패널)에 최근 것만 보여준다.
// Seq: 서버가 켜진 뒤 실패가 생길 때마다 1씩 오르는 번호(알람/폴더·온도 공용). 화면에 "#번호"로 보여서
//      목록을 초기화한 뒤 새로 생긴 실패인지(번호가 더 큼), 예전 것이 남은 건지 바로 구분된다.
public sealed record PollFailureEntry(DateTime At, string PlcId, string? Device, string Message)
{
    private static long _lastSeq;
    public long Seq { get; init; } = Interlocked.Increment(ref _lastSeq);
    public static long LastSeq => Interlocked.Read(ref _lastSeq);
}

// PLC 하나가 이번 사이클에 몇 개의 폴더/알람 태그를 "한 번에 묶어서" 읽고 있는지 —
// 관리 화면에서 "어떻게 묶여서 폴링되는지"를 시각적으로 보여주기 위한 요약.
// ChunkTotal/ChunkFail: 태그 개수가 아니라 "실제 PLC 왕복 요청 개수" 기준 — 주소가 얼마나
// 흩어져 있는지에 따라 태그 수천 개가 청크 몇십 개로 묶일 수도, 수백 개로 쪼개질 수도 있어서
// 태그 개수만으로는 "이번 사이클에 실제로 몇 번 통신했고 몇 번 성공했는지"를 알 수 없다.
// LastPollAt/LastCycleMs/LastOk/FailStreak: PLC마다 따로 돌기 때문에 "이 PLC의" 마지막 바퀴 정보 (화면 PLC별 표시용).
public sealed record PollGroupInfo(string PlcId, string PlcLabel, int FolderTagCount, int AlarmTagCount, int ChunkTotal, int ChunkFail,
    DateTime? LastPollAt = null, long LastCycleMs = 0, bool LastOk = true, int FailStreak = 0, int IntervalMs = 0);

// 한 바퀴(사이클) 소요시간 1건 — 관리 화면의 "폴링 주기" 차트가 시간에 따른 추이를 그릴 때 쓴다.
public sealed record CycleDurationEntry(DateTime At, long DurationMs);

public class LiveTagMonitorService : BackgroundService
{
    private readonly ILogger<LiveTagMonitorService> _logger;
    private readonly IConfiguration _config;
    private readonly PlcRepository _repo;
    private readonly PlcServiceCache _cache;

    // ── 폴더태그 최신값 캐시 (tagId → raw 값) — DB에 쓰지 않고 메모리에만 유지, API가 직접 참조 ──
    public ConcurrentDictionary<int, int?> FolderTagValues { get; } = new();
    public DateTime? LastPollAt { get; private set; }
    // 이번 사이클(모든 PLC 그룹의 Task.WhenAll)이 실제로 몇 ms 걸렸는지 — 관리 화면에 그대로 노출.
    public long LastCycleDurationMs { get; private set; }
    public int IntervalMs { get; private set; } = 2000;
    // PlcMonitor:ChunkSize — 관리 화면이 "N개를 X개씩 묶어서 읽음" 문구를 실제 설정값으로 보여주기 위해 노출.
    public int ChunkSize { get; private set; } = 100;

    // ── 최근 폴링 실패 (성공은 기록하지 않음 — "실패시에만 로그" 요구사항) ──────────────
    private readonly ConcurrentQueue<PollFailureEntry> _failures = new();
    private const int MaxFailures = 30;
    // 매 정각 D:\ER_LOG에 "지난 1시간 몇 건 실패했는지" 하트비트 한 줄을 남기는 HourlyCommLogService
    // 전용 카운터 — 상세 내용은 아래 RecordFailure가 발생 즉시 ErFileLogger로 바로 쓰므로, 여기는
    // 개수만 세면 된다(Interlocked로 스레드 안전하게 증가/리셋).
    private int _hourlyFailureCount;
    private void RecordFailure(string plcId, string? device, string message)
    {
        var entry = new PollFailureEntry(DateTime.Now, plcId, device, message);
        _failures.Enqueue(entry);
        while (_failures.Count > MaxFailures) _failures.TryDequeue(out _);
        Interlocked.Increment(ref _hourlyFailureCount);
        // 파일에는 매번 쓰지 않는다 — PLC가 끊겨 있으면 2초마다 같은 줄이 쌓여 하루 수 MB가 됐다.
        //   - PLC 통신 끊김/복구 → PlcService가 상태가 바뀔 때 1줄씩 (중요 로그)
        //   - 문제 태그 발생/정상화 → ResolveRejectedAddressesAsync가 1줄씩 (중요 로그)
        //   - 그 밖(DB 오류 등 PLC와 무관한 전체 폴링 오류)만 여기서 10분에 1번까지 남긴다.
        // 화면(폴링 상태 패널)의 "최근 실패"와 시간당 실패 건수는 위에서 그대로 쌓인다.
        if (plcId == "(전체)" && DateTime.Now - _lastGeneralErrorLogAt >= TimeSpan.FromMinutes(10))
        {
            _lastGeneralErrorLogAt = DateTime.Now;
            Logging.PlcEventLog.Write("서버오류", $"알람/폴더 폴링 오류 (PLC와 무관 — DB 등 확인): {message}");
        }
    }
    private DateTime _lastGeneralErrorLogAt = DateTime.MinValue;

    // HourlyCommLogService가 매 정각 호출 — 지난 1시간 동안 쌓인 실패 "개수"를 꺼내면서 0으로 리셋한다.
    public int DrainHourlyFailureCount() => Interlocked.Exchange(ref _hourlyFailureCount, 0);

    // ── 한 바퀴 소요시간 이력 (차트용) — 2초 주기라 150건이면 최근 5분치 ───────────────
    private readonly ConcurrentQueue<CycleDurationEntry> _durationHistory = new();
    private const int MaxDurationHistory = 150;
    public IReadOnlyList<CycleDurationEntry> DurationHistory => _durationHistory.ToArray();
    private void RecordCycleDuration(long ms)
    {
        _durationHistory.Enqueue(new CycleDurationEntry(DateTime.Now, ms));
        while (_durationHistory.Count > MaxDurationHistory) _durationHistory.TryDequeue(out _);
    }
    public IReadOnlyList<PollFailureEntry> RecentFailures => _failures.ToArray().Reverse().ToList();

    // 관리 화면 "최근 실패" 초기화 버튼 — 화면용 메모리 목록만 비운다(로그 파일·시간당 집계는 그대로)
    public DateTime? FailuresClearedAt { get; private set; }
    public void ClearRecentFailures()
    {
        while (_failures.TryDequeue(out _)) { }
        FailuresClearedAt = DateTime.Now;
    }

    // 현재 캐시된 태그를 PLC별로 묶어서 "이 PLC가 폴더+알람 태그를 몇 개씩 한 사이클에 같이
    // 읽는지" 보여준다 — PollOnceAsync가 실제로 GroupBy(t => t.Plc.Id)로 묶는 것과 동일한 기준.
    public List<PollGroupInfo> GetPollGroups()
    {
        var folderTags = _cachedFolderTags ?? new List<FolderTagRow>();
        var alarmTags  = _cachedAlarmTags  ?? new List<AlarmTagRow>();
        var labels = new Dictionary<string, string>();
        foreach (var t in folderTags) labels[t.Plc.Id] = t.Plc.Label;
        foreach (var t in alarmTags) labels[t.Plc.Id] = t.Plc.Label;

        var folderCounts = folderTags.GroupBy(t => t.Plc.Id).ToDictionary(g => g.Key, g => g.Count());
        var alarmCounts  = alarmTags.GroupBy(t => t.Plc.Id).ToDictionary(g => g.Key, g => g.Count());

        return labels.Keys.Where(id => !_stoppedPlcIds.ContainsKey(id)).OrderBy(id => id).Select(id =>
        {
            _lastCycleChunkStats.TryGetValue(id, out var chunkStat);   // 없으면 (0,0) 기본값
            _workers.TryGetValue(id, out var w);
            return new PollGroupInfo(
                id, labels[id], folderCounts.GetValueOrDefault(id, 0), alarmCounts.GetValueOrDefault(id, 0),
                chunkStat.Total, chunkStat.Fail,
                w?.LastPollAt, w?.LastCycleMs ?? 0, w?.LastOk ?? true, w?.FailStreak ?? 0,
                w?.IntervalMs ?? PlcPollSettings.FoldersMs(id, IntervalMs)
            );
        }).ToList();
    }

    // PLC별 "이번 사이클" 청크(실제 PLC 왕복 요청) 성공/실패 집계 — PollOnceAsync가 매 사이클
    // 갱신하고, GetPollGroups()가 그대로 읽어 관리 화면에 노출한다. 같은 plcId는 한 사이클에
    // 정확히 하나의 그룹 태스크만 쓰므로 별도 락 없이 그 태스크가 끝날 때 한 번만 대입한다.
    private readonly ConcurrentDictionary<string, (int Total, int Fail)> _lastCycleChunkStats = new();

    // ── 알람 상태 캐시 (tagId → 마지막 ON/OFF) — DB는 전환시에만 씀. 원래는 전환 감지에만 쓰던
    // private 필드였는데, "실시간 모니터링" 화면이 알람 현재 상태를 그대로 보여줘야 해서 공개했다.
    public ConcurrentDictionary<int, bool> AlarmTagValues { get; } = new();

    // ── 태그 목록 캐시 (알람/폴더태그 각각) ──────────────────────────────────
    private List<AlarmTagRow>? _cachedAlarmTags;
    private List<FolderTagRow>? _cachedFolderTags;
    private DateTime _tagsCachedAt = DateTime.MinValue;

    // ── PLC가 거부한 주소 격리 (plcId, 디바이스, 주소) → 다음 재확인 시각(UTC) ─────────────
    // 없는 주소(범위 초과 등) 태그가 묶음에 끼어 있으면 PLC가 그 묶음 전체를 거부해서, 같은 묶음의
    // 정상 태그까지 값을 못 받는다. 그래서 거부된 묶음은 태그별로 다시 읽어 범인 주소를 찾고,
    // 그 주소만 묶음에서 빼서 재확인 시각까지 쉬게 한다(재확인 때는 그 주소만 따로 1번 읽어본다).
    // LS·Modbus·미쓰비시 모두 해당 — 미쓰비시도 2026-11부터 에러 응답을 끝까지 읽고 PlcErrorResponseException으로 알린다.
    private readonly ConcurrentDictionary<(string PlcId, string Device, int Addr), DateTime> _quarantine = new();
    // 중요 로그에 "태그이상"으로 남긴 주소와 그 시각 — 정상화될 때 "얼마나 걸렸는지"를 남기기 위해 기억한다.
    private readonly ConcurrentDictionary<(string PlcId, string Device, int Addr), DateTime> _quarantineSince = new();
    // "요청한 주소를 PLC가 전부 거부"를 이미 남긴 PLC와 그 시각 — 같은 상태면 다시 쓰지 않는다.
    private readonly ConcurrentDictionary<string, DateTime> _allRejectedSince = new();
    private static readonly TimeSpan QuarantineRetry = TimeSpan.FromMinutes(5);
    // 이번 사이클에 그 PLC에서 성공한 읽기가 하나도 없으면 "태그가 아니라 PLC 쪽 설정/상태 문제"일
    // 가능성이 커서, PLC가 고쳐지면 금방 돌아오도록 짧게 쉰다.
    private static readonly TimeSpan QuarantineRetryAllRejected = TimeSpan.FromSeconds(30);
    // 거부된 묶음을 태그별로 다시 읽을 때 PLC 1대당 한 사이클 최대 요청 수 — 남은 주소는 다음 사이클에 이어서 찾는다.
    private const int MaxIndividualReadsPerCycle = 100;

    public LiveTagMonitorService(ILogger<LiveTagMonitorService> logger, IConfiguration config, PlcRepository repo, PlcServiceCache cache)
    {
        _logger = logger;
        _config = config;
        _repo = repo;
        _cache = cache;
    }

    // ========================================================================
    // [PLC별 폴링 구조]
    //   예전: 한 바퀴에 모든 PLC를 동시에 읽고(Task.WhenAll) "가장 느린 PLC가 끝나야" 다음 바퀴를 시작했다.
    //         → PLC 하나가 죽으면(접속 거부 2초 / 접속 시간 초과 3초 / 응답 시간 초과 10초) 정상 PLC들의
    //           2초 주기까지 같이 늘어났다.
    //   지금: PLC마다 자기 반복(PlcWorker)을 따로 돈다. 죽은 PLC는 자기 반복만 늦어지고 다른 PLC와 무관하다.
    //     - 관리 루프(ExecuteAsync): TagCacheMs(30초)마다 DB에서 태그 목록을 "한 번" 읽어 PLC별로 나눠준다.
    //       새 PLC → 반복 시작, 목록에서 빠진 PLC(삭제/비활성/태그 0개) → 반복 중지, 그 밖 → 태그 목록만 교체.
    //       IntervalMs마다 화면용 전체 요약(LastPollAt/한 바퀴 시간 차트)도 모은다.
    //     - PLC 반복(RunWorkerAsync): IntervalMs "간격 기준"으로 돈다(읽는 데 걸린 시간만큼 덜 쉼).
    //   통신(PlcService), 주소 해석, 거부 주소 격리, 알람 기록 방식은 그대로다 — "언제 읽을지"만 바뀌었다.
    // ========================================================================
    private sealed class PlcWorker
    {
        public string PlcId = "";
        public volatile List<CombinedTagRow> Tags = new();   // 관리 루프가 통째로 교체 (참조 대입이라 안전)
        public CancellationTokenSource Cts = null!;
        public Task Task = Task.CompletedTask;
        public bool FirstPoll = true;   // 이 PLC를 처음 제대로 읽은 바퀴에 알람 상태를 DB와 맞춘다
        public DateTime? LastPollAt;    // 마지막 바퀴를 끝낸 시각(UTC)
        public long LastCycleMs;        // 마지막 바퀴 소요시간
        public bool LastOk = true;      // 마지막 바퀴가 통신 실패 없이 끝났는지
        public int FailStreak;          // 연속 실패 바퀴 수
        public int IntervalMs;          // 이 PLC의 폴링 주기 (tb_plc.folders_poll_ms, 없으면 PlcMonitor:IntervalMs)
    }
    private readonly ConcurrentDictionary<string, PlcWorker> _workers = new();
    private int _intervalMs = 2000;
    private int _chunkSize = 100;
    private bool _treatNonZeroAsOn = true;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        bool enabled          = _config.GetValue("PlcMonitor:Enabled", true);
        int intervalMs        = _config.GetValue("PlcMonitor:IntervalMs", 1000);
        int chunkSize         = _config.GetValue("PlcMonitor:ChunkSize", 100);
        bool treatNonZeroAsOn = _config.GetValue("PlcMonitor:TreatNonZeroAsOn", true);
        int tagCacheMs        = _config.GetValue("PlcMonitor:TagCacheMs", 30000);

        if (!enabled)
        {
            _logger.LogInformation("LiveTagMonitorService disabled by config.");
            return;
        }

        if (chunkSize < 1) chunkSize = 100;
        if (intervalMs < 100) intervalMs = 100;
        IntervalMs = _intervalMs = intervalMs;
        ChunkSize  = _chunkSize  = chunkSize;
        _treatNonZeroAsOn = treatNonZeroAsOn;
        _logger.LogInformation(
            "LiveTagMonitorService started (PLC별 폴링). IntervalMs={Interval}, ChunkSize={ChunkSize}, TagCacheMs={TagCache}",
            intervalMs, chunkSize, tagCacheMs);

        bool loaded = false;
        var lastLoadAt = DateTime.MinValue;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                // 처음엔 성공할 때까지 매 주기 재시도, 그 뒤로는 TagCacheMs마다 다시 읽는다
                if (!loaded || (DateTime.UtcNow - lastLoadAt).TotalMilliseconds >= tagCacheMs)
                {
                    lastLoadAt = DateTime.UtcNow;
                    try
                    {
                        await ReloadTagsAndSyncWorkersAsync(stoppingToken);
                        loaded = true;
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        // DB 오류 등 — 이미 돌고 있는 PLC 반복은 직전 태그 목록으로 계속 돈다
                        _logger.LogError(ex, "LiveTagMonitorService tag reload error");
                        RecordFailure("(전체)", null, $"태그 목록 불러오기 실패: {ex.Message}");
                    }
                }

                SampleOverallStats();

                try { await Task.Delay(intervalMs, stoppingToken); }
                catch (TaskCanceledException) { break; }
            }
        }
        finally
        {
            // 서버 종료 — 모든 PLC 반복이 같은 종료 신호(연결된 토큰)를 받으므로 끝나기를 기다리기만 한다
            try { await Task.WhenAll(_workers.Values.Select(w => w.Task)); } catch { }
        }
    }

    // DB에서 태그 목록을 읽고 PLC별 반복을 맞춘다 (새 PLC 시작 / 빠진 PLC 중지 / 나머지는 태그 목록 교체)
    private async Task ReloadTagsAndSyncWorkersAsync(CancellationToken stoppingToken)
    {
        var alarmTags  = await LoadAlarmTagsAsync(stoppingToken);
        var folderTags = await LoadFolderTagsAsync(stoppingToken);
        _cachedAlarmTags  = alarmTags;
        _cachedFolderTags = folderTags;
        _tagsCachedAt     = DateTime.UtcNow;
        _stoppedPlcIds.Clear();   // 새 목록이 기준 — 다시 사용함으로 바꾼 PLC는 아래에서 다시 시작된다

        // 더 이상 유효하지 않게 된(비활성화/삭제/주소 파싱 실패로 목록에서 빠진) 폴더태그의
        // 예전 값을 FolderTagValues에서 지운다 — 안 지우면 "언제 읽힌 값인지 알 수 없는
        // 찌꺼기"가 API 응답에 영원히 섞여 나온다(예: 주소를 잘못 고쳤다가 태그가 폴링
        // 목록에서 빠져도, 고치기 전 마지막 정상값을 계속 실시간 값인 것처럼 보여줬었다).
        var validFolderTagIds = new HashSet<int>(folderTags.Select(t => t.TagId));
        foreach (var staleId in FolderTagValues.Keys.Where(id => !validFolderTagIds.Contains(id)).ToList())
            FolderTagValues.TryRemove(staleId, out _);

        var validAlarmTagIds = new HashSet<int>(alarmTags.Select(t => t.TagId));
        foreach (var staleId in AlarmTagValues.Keys.Where(id => !validAlarmTagIds.Contains(id)).ToList())
            AlarmTagValues.TryRemove(staleId, out _);

        // 태그를 지우거나 주소를 고쳐서 더 이상 폴링하지 않는 주소는 격리 목록에서도 뺀다
        var validAddrKeys = new HashSet<(string, string, int)>(
            alarmTags.Select(t => (t.Plc.Id, t.DeviceType, t.AddressValue))
                .Concat(folderTags.Select(t => (t.Plc.Id, t.DeviceType, t.AddressValue))));
        foreach (var staleKey in _quarantine.Keys.Where(k => !validAddrKeys.Contains(k)).ToList())
        {
            _quarantine.TryRemove(staleKey, out _);
            _quarantineSince.TryRemove(staleKey, out _);
        }

        // 알람 + 폴더태그를 PLC별 목록으로 합친다 (출처 표시만 다름)
        var byPlc = new Dictionary<string, List<CombinedTagRow>>();
        List<CombinedTagRow> ListOf(string plcId) =>
            byPlc.TryGetValue(plcId, out var l) ? l : byPlc[plcId] = new List<CombinedTagRow>();
        foreach (var a in alarmTags)
            ListOf(a.Plc.Id).Add(new CombinedTagRow { TagId = a.TagId, DeviceType = a.DeviceType, AddressValue = a.AddressValue, BitIndex = a.BitIndex, Plc = a.Plc, IsAlarmSource = true, Address = a.Address, Name = a.TagName });
        foreach (var f in folderTags)
            ListOf(f.Plc.Id).Add(new CombinedTagRow { TagId = f.TagId, DeviceType = f.DeviceType, AddressValue = f.AddressValue, BitIndex = f.BitIndex, Plc = f.Plc, IsAlarmSource = false, Address = f.Address, Name = f.Name });

        foreach (var (plcId, tags) in byPlc)
        {
            if (_workers.TryGetValue(plcId, out var w)) w.Tags = tags;
            else StartWorker(plcId, tags, stoppingToken);
        }
        foreach (var plcId in _workers.Keys.Where(id => !byPlc.ContainsKey(id)).ToList())
        {
            if (_workers.TryRemove(plcId, out var gone))
            {
                gone.Cts.Cancel();
                _lastCycleChunkStats.TryRemove(plcId, out _);
                _logger.LogInformation("PLC 폴링 중지 (태그 없음/비활성/삭제): {PlcId}", plcId);
            }
        }

        if (byPlc.Count == 0)
            _logger.LogWarning("LiveTagMonitor: no valid tags configured (alarm+folderTag)");
        _logger.LogDebug("Tag cache refreshed: alarm={AlarmCount}, folderTag={FolderCount}, plcs={PlcCount}",
            alarmTags.Count, folderTags.Count, byPlc.Count);
    }

    // PLC를 비활성화·삭제했을 때 관리 화면 API가 바로 부른다 — 태그 목록을 다시 읽을 때(최대 30초)까지
    // 기다리면 그 사이 폴링이 연결을 다시 맺어 버린다. 다음 태그 목록 갱신 때 그 PLC가 다시 유효하면 다시 시작된다.
    public void StopPlcPolling(string plcId)
    {
        _stoppedPlcIds[plcId] = 0;   // 다음 태그 목록 갱신 전까지 폴링 상태 화면에서도 바로 뺀다
        if (_workers.TryRemove(plcId, out var w))
        {
            w.Cts.Cancel();
            _lastCycleChunkStats.TryRemove(plcId, out _);
            _logger.LogInformation("PLC 폴링 즉시 중지 (관리 화면에서 비활성화/삭제): {PlcId}", plcId);
        }
    }
    private readonly ConcurrentDictionary<string, byte> _stoppedPlcIds = new(StringComparer.OrdinalIgnoreCase);

    private void StartWorker(string plcId, List<CombinedTagRow> tags, CancellationToken stoppingToken)
    {
        var w = new PlcWorker
        {
            PlcId = plcId,
            Tags  = tags,
            Cts   = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken),
            // PLC별 주기 — 서버 시작 때 1번 읽어 둔 tb_plc.folders_poll_ms (없으면 기본값)
            IntervalMs = PlcPollSettings.FoldersMs(plcId, _intervalMs)
        };
        _workers[plcId] = w;
        w.Task = Task.Run(() => RunWorkerAsync(w, w.Cts.Token));
        _logger.LogInformation("PLC 폴링 시작: {PlcId} (태그 {Count}개, {Interval}ms마다)", plcId, tags.Count, w.IntervalMs);
    }

    // PLC 하나의 반복 — 이 PLC의 주기(w.IntervalMs) "간격 기준"(읽는 데 걸린 시간만큼 덜 쉼, 최소 50ms는 쉼)
    private async Task RunWorkerAsync(PlcWorker w, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            var sw = Stopwatch.StartNew();
            bool ok;
            try
            {
                ok = await PollPlcOnceAsync(w, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception ex)
            {
                // 연결 자체가 거부/타임아웃된 경우(onRangeError까지 가지도 못함) — 화면 "최근 실패"에 남긴다.
                // 통신 끊김/복구의 중요 로그는 PlcService가 상태가 바뀔 때 1줄씩 남긴다.
                ok = false;
                _logger.LogWarning(ex, "PLC poll failed. PlcId={PlcId}", w.PlcId);
                RecordFailure(w.PlcId, null, $"그룹 폴링 실패: {ex.Message}");
            }
            sw.Stop();
            w.LastCycleMs = sw.ElapsedMilliseconds;
            w.LastPollAt  = DateTime.UtcNow;
            w.LastOk      = ok;
            w.FailStreak  = ok ? 0 : w.FailStreak + 1;

            int wait = (int)Math.Max(50, w.IntervalMs - sw.ElapsedMilliseconds);
            try { await Task.Delay(wait, ct); }
            catch (TaskCanceledException) { break; }
        }
    }

    // PLC 하나를 한 바퀴 읽는다 — 반환값: 통신 실패 없이 끝났으면 true
    private async Task<bool> PollPlcOnceAsync(PlcWorker w, CancellationToken ct)
    {
        var tags = w.Tags;   // 이 바퀴 동안 쓸 목록 (중간에 관리 루프가 교체해도 이 바퀴는 영향 없음)
        if (tags.Count == 0) return true;
        var plc = tags[0].Plc;   // 최신 접속정보 (태그 목록을 다시 읽을 때마다 같이 갱신됨)

        var svc = _cache.GetOrCreate(plc);
        var groupAlarmResults = new List<(int TagId, bool IsOn, int Raw)>();
        // 이번 바퀴에 이 PLC가 실제로 몇 번 왕복했고(=청크 수) 그중 몇 번 실패했는지
        int chunkTotal = 0, chunkFail = 0;
        bool commFail = false;
        var now = DateTime.UtcNow;
        var devReads = new List<DeviceReadState>();

        // ── (1) 디바이스별 묶음 읽기 — 격리 중인 주소는 묶음에서 뺀다 ──
        foreach (var devGroup in tags.GroupBy(t => t.DeviceType))
        {
            ct.ThrowIfCancellationRequested();
            var st = new DeviceReadState { Device = devGroup.Key, Tags = devGroup.ToList() };
            string deviceType = st.Device;
            // 알람 태그의 D1 + 폴더태그의 D2가 같은 PLC/디바이스라면 여기서 합쳐져서
            // 하나의 청크로 묶인다 — 두 시스템이 따로 PLC에 왕복하지 않는다.
            var addrList = st.Tags.Select(t => t.AddressValue).Distinct().OrderBy(a => a).ToList();
            foreach (var a in addrList)
            {
                if (!_quarantine.TryGetValue((plc.Id, deviceType, a), out var retryAt)) st.ActiveAddrs.Add(a);
                else if (now >= retryAt) st.ProbeAddrs.Add(a);   // 재확인 시각이 됨 → (2)에서 따로 1번 읽어본다
            }
            var chunks   = BuildChunks(st.ActiveAddrs, _chunkSize);
            chunkTotal  += chunks.Count;

            st.Values = await svc.ReadWordsBatchAsync(chunks, deviceType, (start, count, ex) =>
            {
                chunkFail++;
                // PLC가 이 묶음을 거부함(주소 오류 등, 연결은 정상) → (2)에서 태그별로 다시 읽어
                // 범인 주소를 찾고 그 결과를 로그로 남기므로, 여기선 묶음 단위 로그를 생략한다.
                if (ex is PlcErrorResponseException { IsTransient: false } pex)
                {
                    st.Rejected.Add((start, count, pex));
                    return;
                }
                commFail = true;
                _logger.LogWarning(ex,
                    "PLC read failed. PlcId={PlcId}, Device={Device}, Start={Start}, Count={Count}",
                    plc.Id, deviceType, start, count);
                RecordFailure(plc.Id, deviceType, $"{deviceType}{start}~{start + count - 1} 읽기 실패: {ex.Message}");
            });
            devReads.Add(st);
        }

        // ── (2) 거부된 묶음 + 재확인 대상 주소를 태그별로 1개씩 다시 읽기 ──
        await ResolveRejectedAddressesAsync(svc, plc, devReads, ct);

        // ── (3) 읽은 값을 태그에 반영 ──
        bool anyValue = false;
        foreach (var st in devReads)
        {
            var valueMap = st.Values;
            if (valueMap.Count > 0) anyValue = true;
            foreach (var tag in st.Tags)
            {
                if (!valueMap.TryGetValue(tag.AddressValue, out var raw)) continue;
                // LS "D11153.A"처럼 워드 안의 비트인 태그 — 묶음은 워드로 읽었으니 여기서 그 비트만 0/1로 꺼낸다
                // (같은 워드의 비트 16개가 요청 1번으로 읽힌다. 알람은 그 비트 하나만 보고 ON/OFF를 판단).
                if (tag.BitIndex is int bit) raw = (raw >> bit) & 1;

                if (tag.IsAlarmSource)
                {
                    bool isOn = _treatNonZeroAsOn ? raw != 0 : raw == 1;
                    groupAlarmResults.Add((tag.TagId, isOn, raw));
                }
                else
                {
                    // 폴더태그: DB에 쓰지 않고 메모리에만 최신값 보관 (BIT/WORD 해석은 프론트 담당)
                    FolderTagValues[tag.TagId] = raw;
                }
            }
        }

        _lastCycleChunkStats[plc.Id] = (chunkTotal, chunkFail);

        // 읽기가 끝나자마자 바로 전환 감지+DB 반영 (다른 PLC와 무관)
        // 첫 바퀴(서버 시작 직후 또는 이 PLC를 새로 폴링하기 시작했을 때)는 전환 여부와 관계없이
        // 현재 상태를 DB와 맞춘다 — 값을 하나라도 읽은 바퀴에서만 "첫 바퀴 완료"로 친다
        // (예전엔 서버 시작 첫 바퀴에 PLC가 죽어 있으면 그 PLC는 동기화 없이 지나가 버렸다).
        if (groupAlarmResults.Count > 0)
            await ProcessAlarmTransitionsAsync(groupAlarmResults, w.FirstPoll, ct);
        if (anyValue) w.FirstPoll = false;

        return !commFail;
    }

    // 화면 호환용 전체 요약 — PLC마다 따로 돌기 때문에 "한 바퀴"는 PLC마다 다르다.
    // 기존 화면 항목(최근 한 바퀴 시간/차트)은 "정상 통신 중인 PLC 중 가장 오래 걸린 PLC의 최근 한 바퀴"로 채운다
    // (죽은 PLC의 실패 시간이 정상 PLC들의 폴링 속도처럼 보이지 않게). PLC별 값은 GetPollGroups()에 있다.
    private void SampleOverallStats()
    {
        var polled = _workers.Values.Where(w => w.LastPollAt.HasValue).ToList();
        if (polled.Count == 0)
        {
            if (_cachedFolderTags != null && _workers.IsEmpty)
            {
                LastCycleDurationMs = 0;
                RecordCycleDuration(0);
                LastPollAt = DateTime.UtcNow;
            }
            return;
        }
        var src = polled.Where(w => w.LastOk).ToList();
        if (src.Count == 0) src = polled;
        LastCycleDurationMs = src.Max(w => w.LastCycleMs);
        RecordCycleDuration(LastCycleDurationMs);
        LastPollAt = polled.Max(w => w.LastPollAt);
    }

    // PLC가 거부한 묶음 안의 태그 주소와, 격리 기간이 끝난 주소를 1개씩 다시 읽는다.
    //   - 읽힌 주소     : 값을 채우고, 격리 중이었으면 해제한다
    //   - 또 거부된 주소 : 격리(다음 재확인 시각까지 묶음에서 제외) + 태그명과 함께 로그
    //   - 통신 자체 실패 : 이번 사이클은 여기서 중단한다 (쿨다운이라 나머지도 어차피 실패함)
    private async Task ResolveRejectedAddressesAsync(PlcService svc, PlcConfigRow plc, List<DeviceReadState> devReads, CancellationToken ct)
    {
        bool anySuccess = devReads.Any(st => st.Values.Count > 0);
        var bad = new List<(DeviceReadState St, int Addr, PlcErrorResponseException Ex)>();
        int reads = 0;
        bool stop = false;

        foreach (var st in devReads)
        {
            if (stop) break;
            var targets = new List<int>();
            foreach (var (start, count, ex) in st.Rejected)
            {
                var inChunk = st.ActiveAddrs.Where(a => a >= start && a < start + count).ToList();
                // 주소 1개짜리 묶음은 다시 읽어도 똑같은 요청이라, 그 주소가 바로 범인이다
                if (inChunk.Count == 1 && count == 1) bad.Add((st, inChunk[0], ex));
                else targets.AddRange(inChunk);
            }
            targets.AddRange(st.ProbeAddrs);

            foreach (var a in targets)
            {
                // 남은 주소는 다음 사이클에 다시 거부된 묶음으로 잡혀서 이어서 찾게 된다
                if (reads >= MaxIndividualReadsPerCycle || ct.IsCancellationRequested) { stop = true; break; }
                reads++;
                try
                {
                    var v = await svc.ReadWordsAsync(a, 1, st.Device);
                    if (v.Length == 0) continue;
                    st.Values[a] = v[0];
                    anySuccess = true;
                    var key = (plc.Id, st.Device, a);
                    if (_quarantine.TryRemove(key, out _) && _quarantineSince.TryRemove(key, out var since))
                    {
                        var now = DateTime.Now;
                        Logging.PlcEventLog.Write("태그정상",
                            $"{PlcName(plc)} — {DescribeAddr(st, a)} 다시 정상 응답 (문제 발생 {since:MM-dd HH:mm:ss} → 정상화 {now:MM-dd HH:mm:ss}, " +
                            $"걸린 시간 {Logging.PlcEventLog.Duration(now - since)})");
                    }
                }
                catch (PlcErrorResponseException pex) when (!pex.IsTransient)
                {
                    bad.Add((st, a, pex));
                }
                catch (Exception ex)
                {
                    RecordFailure(plc.Id, st.Device, $"태그별 재조회 중단: {ex.Message}");
                    stop = true;
                    break;
                }
            }
        }

        // "PLC가 주소를 전부 거부" 상태였다가 이번에 읽힌 게 생겼으면 → 정상화 1줄
        if (anySuccess && _allRejectedSince.TryRemove(plc.Id, out var allSince))
        {
            var now = DateTime.Now;
            Logging.PlcEventLog.Write("태그정상",
                $"{PlcName(plc)} — PLC가 주소 요청을 다시 받아들임 (전부 거부 {allSince:MM-dd HH:mm:ss} → 정상화 {now:MM-dd HH:mm:ss}, " +
                $"걸린 시간 {Logging.PlcEventLog.Duration(now - allSince)})");
        }

        if (bad.Count == 0) return;

        // 이번 사이클에 이 PLC에서 읽힌 게 하나라도 있으면 → 특정 태그 주소가 잘못된 것 (태그별로 로그, 5분 격리)
        // 하나도 없으면 → 태그가 아니라 PLC 쪽 설정/상태 문제일 가능성 → 30초만 쉬고 요약 1줄만 남긴다
        //                 (태그 수백 개가 2초마다 한 줄씩 로그를 쏟아내지 않게)
        // 중요 로그(PlcEventLog)에는 처음 문제가 생긴 순간에만 1줄 — 5분마다 재확인해도 여전히 거부면 다시 쓰지 않는다.
        var retry = anySuccess ? QuarantineRetry : QuarantineRetryAllRejected;
        var until = DateTime.UtcNow + retry;
        foreach (var (st, a, ex) in bad)
        {
            var key = (plc.Id, st.Device, a);
            bool again = _quarantine.ContainsKey(key);
            _quarantine[key] = until;
            if (anySuccess)
            {
                RecordFailure(plc.Id, st.Device,
                    $"{(again ? "여전히 " : "")}PLC가 거부한 주소 — {DescribeAddr(st, a)} 폴링 제외, {retry.TotalMinutes:0}분 후 재확인: {ex.Message}");
                if (_quarantineSince.TryAdd(key, DateTime.Now))
                    Logging.PlcEventLog.Write("태그이상",
                        $"{PlcName(plc)} — {DescribeAddr(st, a)} PLC가 이 주소를 거부함 ({ex.Message}) " +
                        $"→ 이 태그만 폴링에서 빼고 {retry.TotalMinutes:0}분마다 재확인. 주소가 맞는지 확인 필요");
            }
        }
        if (!anySuccess)
        {
            RecordFailure(plc.Id, null,
                $"요청한 주소 {bad.Count}개를 PLC가 모두 거부함 — PLC 설정/상태 확인 필요, {retry.TotalSeconds:0}초 후 재확인 " +
                $"(예: {DescribeAddr(bad[0].St, bad[0].Addr)} {bad[0].Ex.Message})");
            if (_allRejectedSince.TryAdd(plc.Id, DateTime.Now))
                Logging.PlcEventLog.Write("태그이상",
                    $"{PlcName(plc)} — 요청한 주소 {bad.Count}개를 PLC가 모두 거부함 → PLC 설정·상태(CPU 기종, 메모리 범위) 확인 필요, " +
                    $"{retry.TotalSeconds:0}초마다 재확인 (예: {DescribeAddr(bad[0].St, bad[0].Addr)} {bad[0].Ex.Message})");
        }
    }

    private static string PlcName(PlcConfigRow plc) =>
        string.IsNullOrWhiteSpace(plc.Label) ? plc.Id : $"{plc.Label} [{plc.Id}]";

    // 로그용 — "D99999 [1호기 과열, 온도PV]"처럼 원래 주소 문자열과 그 주소를 쓰는 태그명을 보여준다
    private static string DescribeAddr(DeviceReadState st, int addr)
    {
        var tags = st.Tags.Where(t => t.AddressValue == addr).ToList();
        if (tags.Count == 0) return $"{st.Device}{addr}";
        string names = string.Join(", ", tags.Select(t => string.IsNullOrWhiteSpace(t.Name) ? $"#{t.TagId}" : t.Name).Distinct());
        return $"{tags[0].Address} [{names}]";
    }

    // PLC 그룹 하나의 알람 읽기 결과를 전환 감지 후 tb_alarm_history에 반영한다.
    // 다른 PLC 그룹을 기다리지 않고 자기 그룹이 끝나는 즉시 호출되므로, 이 태그들 전용 커넥션을 새로 연다
    // (여러 그룹이 동시에 이 메서드를 호출할 수 있어 커넥션은 그룹마다 독립적으로 열어야 한다).
    private async Task ProcessAlarmTransitionsAsync(List<(int TagId, bool IsOn, int Raw)> results, bool isFirstPoll, CancellationToken ct)
    {
        var toWrite = new List<(int TagId, bool IsOn, int Raw)>();
        foreach (var (tagId, isOn, raw) in results)
        {
            bool prev = AlarmTagValues.GetOrAdd(tagId, _ => false);
            if (!isFirstPoll && isOn == prev) continue;
            toWrite.Add((tagId, isOn, raw));
            if (isFirstPoll)
                _logger.LogDebug("Alarm sync (startup): tagId={TagId} isOn={IsOn}", tagId, isOn);
            else
                _logger.LogInformation("Alarm transition: tagId={TagId} {Prev}→{IsOn} raw={Raw}",
                    tagId, prev ? "ON" : "OFF", isOn ? "ON" : "OFF", raw);
        }

        if (toWrite.Count == 0) return;

        using var conn = new MySqlConnection(_repo.ConnectionString);
        await conn.OpenAsync(ct);
        foreach (var (tagId, isOn, raw) in toWrite)
        {
            await ApplyAlarmTransitionAsync(conn, tagId, isOn, raw, ct);
            AlarmTagValues[tagId] = isOn;
            _logger.LogDebug("Alarm DB updated: tagId={TagId} isOn={IsOn}", tagId, isOn);
        }
    }

    private async Task<List<AlarmTagRow>> LoadAlarmTagsAsync(CancellationToken ct)
    {
        using var conn = new MySqlConnection(_repo.ConnectionString);
        await conn.OpenAsync(ct);

        var tags = new List<AlarmTagRow>();
        using (var cmd = new MySqlCommand(@"
SELECT t.tag_id, t.address, t.enabled,
       p.plc_id, p.ip, p.port, p.plc_type, p.label, p.enabled AS plc_enabled,
       t.tag_name
  FROM tb_alarm_tag t
  JOIN tb_plc p ON t.plc_id = p.plc_id
 WHERE t.enabled = 1 AND p.enabled = 1", conn))
        using (var reader = await cmd.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct))
            {
                tags.Add(new AlarmTagRow
                {
                    TagId   = reader.GetInt32(0),
                    Address = reader.GetString(1),
                    Plc = new PlcConfigRow(
                        reader.GetString(3), reader.GetString(4), reader.GetInt32(5),
                        reader.GetString(6), reader.GetString(7), reader.GetBoolean(8)
                    ),
                    TagName = reader.IsDBNull(9) ? "" : reader.GetString(9)
                });
            }
        }

        var valid = new List<AlarmTagRow>();
        foreach (var tag in tags)
        {
            // LS면 LS 규칙(D11153.A, M0010A 등), 그 밖의 타입은 기존 ParseAddressFull 그대로
            var parsed = PlcAddressParser.Parse(tag.Address, tag.Plc.PlcType);
            if (parsed == null)
            {
                _logger.LogWarning("Skip alarm tag {TagId} invalid address: {Address}", tag.TagId, tag.Address);
                continue;
            }
            tag.DeviceType   = parsed.Value.Device;
            tag.AddressValue = parsed.Value.Addr;
            tag.BitIndex     = parsed.Value.Bit;
            valid.Add(tag);
        }
        return valid;
    }

    private async Task<List<FolderTagRow>> LoadFolderTagsAsync(CancellationToken ct)
    {
        using var conn = new MySqlConnection(_repo.ConnectionString);
        await conn.OpenAsync(ct);

        var tags = new List<FolderTagRow>();
        using (var cmd = new MySqlCommand(@"
SELECT t.id, t.address, t.type,
       p.plc_id, p.ip, p.port, p.plc_type, p.label, p.enabled AS plc_enabled,
       t.name
  FROM folders_tags t
  JOIN tb_plc p ON t.plc_id = p.plc_id
 WHERE t.enabled = 1 AND p.enabled = 1", conn))
        using (var reader = await cmd.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct))
            {
                tags.Add(new FolderTagRow
                {
                    TagId   = reader.GetInt32(0),
                    Address = reader.IsDBNull(1) ? "" : reader.GetString(1),
                    Type    = reader.IsDBNull(2) ? "WORD" : reader.GetString(2),
                    Plc = new PlcConfigRow(
                        reader.GetString(3), reader.GetString(4), reader.GetInt32(5),
                        reader.GetString(6), reader.GetString(7), reader.GetBoolean(8)
                    ),
                    Name = reader.IsDBNull(9) ? "" : reader.GetString(9)
                });
            }
        }

        var valid = new List<FolderTagRow>();
        foreach (var tag in tags)
        {
            var parsed = PlcAddressParser.Parse(tag.Address, tag.Plc.PlcType);
            if (parsed == null)
            {
                _logger.LogWarning("Skip folder tag {TagId} invalid address: {Address}", tag.TagId, tag.Address);
                continue;
            }
            tag.DeviceType   = parsed.Value.Device;
            tag.AddressValue = parsed.Value.Addr;
            tag.BitIndex     = parsed.Value.Bit;
            valid.Add(tag);
        }
        return valid;
    }

    // 인접 주소를 한 번의 PLC 요청으로 묶는다 (알람+폴더태그 합쳐진 주소 목록 기준).
    private static List<(int Start, int Count)> BuildChunks(List<int> sortedAddrs, int chunkSize)
    {
        var result = new List<(int, int)>();
        if (sortedAddrs.Count == 0) return result;

        int s = sortedAddrs[0];
        int maxInChunk = sortedAddrs[0];

        foreach (var a in sortedAddrs)
        {
            if (a > s + chunkSize - 1)
            {
                int cnt = Math.Min(maxInChunk - s + 1, 65536 - s);
                if (cnt > 0) result.Add((s, cnt));
                s = a;
                maxInChunk = a;
            }
            else
            {
                maxInChunk = a;
            }
        }
        {
            int cnt = Math.Min(maxInChunk - s + 1, 65536 - s);
            if (cnt > 0) result.Add((s, cnt));
        }
        return result;
    }

    // "D100"/"M50"/"0xC9" → (디바이스, 숫자주소). 접두어 없으면 D로 간주.
    // internal로 열어둔 이유: Program.cs의 이름/주소 기반 조회·쓰기 엔드포인트가 folders_tags.address
    // 문자열을 파싱할 때 이 로직을 그대로 재사용한다 — 똑같은 파싱 규칙을 두 곳에 따로 구현하면
    // 나중에 한쪽만 고쳐서 어긋나기 쉽기 때문에 하나로 공유한다.
    internal static (string Device, int Addr)? ParseAddressFull(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return null;
        address = address.Trim();

        if (address.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
        {
            if (int.TryParse(address.AsSpan(2), NumberStyles.HexNumber, null, out int hex))
                return ("D", hex);
            return null;
        }

        int i = 0;
        while (i < address.Length && char.IsLetter(address[i])) i++;

        string device  = i > 0 ? address[..i].ToUpperInvariant() : "D";
        string numPart = address[i..];

        if (device == "B")
        {
            if (int.TryParse(numPart, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int hexAddr))
                return (device, hexAddr);
            return null;
        }

        // GX Works2와 주소 표기를 일치시키기 위해 Mitsubishi X/Y 주소는 항상 16진수로 해석한다.
        // 예: X21 → 0x21, X041 → 0x41. MC Protocol 패킷에는 이 숫자 주소를 그대로 넣는다.
        if (device is "X" or "Y")
        {
            if (int.TryParse(numPart, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int hexAddr))
                return (device, hexAddr);
            return null;
        }

        if (int.TryParse(numPart, out int v))
            return (device, v);

        return null;
    }

    private static async Task ApplyAlarmTransitionAsync(MySqlConnection conn, int tagId, bool isOn, int rawValue, CancellationToken ct)
    {
        long? openId = null;
        using (var cmdSel = new MySqlCommand(@"
SELECT history_id
  FROM tb_alarm_history
 WHERE tag_id = @tagId AND clear_time IS NULL
 ORDER BY occur_time DESC
 LIMIT 1", conn))
        {
            cmdSel.Parameters.AddWithValue("@tagId", tagId);
            var obj = await cmdSel.ExecuteScalarAsync(ct);
            if (obj != null && obj != DBNull.Value)
                openId = Convert.ToInt64(obj);
        }

        if (isOn)
        {
            if (openId == null)
            {
                using var cmdIns = new MySqlCommand(@"
INSERT INTO tb_alarm_history(tag_id, occur_time, value_at_occur)
VALUES (@tagId, NOW(), @val)", conn);
                cmdIns.Parameters.AddWithValue("@tagId", tagId);
                cmdIns.Parameters.AddWithValue("@val", rawValue.ToString());
                await cmdIns.ExecuteNonQueryAsync(ct);
            }
        }
        else
        {
            if (openId != null)
            {
                using var cmdUpd = new MySqlCommand(@"
UPDATE tb_alarm_history
   SET clear_time = NOW()
 WHERE history_id = @id", conn);
                cmdUpd.Parameters.AddWithValue("@id", openId.Value);
                await cmdUpd.ExecuteNonQueryAsync(ct);
            }
        }
    }

    // 알람/폴더태그를 하나의 폴링 배치로 합치기 위한 공용 표현 — 출처(IsAlarmSource)만 다르게 표시.
    private sealed class CombinedTagRow
    {
        public int TagId;
        public string DeviceType = "D";
        public int AddressValue;
        public int? BitIndex;         // 워드 안의 비트(LS D11153.A 등)면 0~15, 워드 태그면 null
        public PlcConfigRow Plc = null!;
        public bool IsAlarmSource;
        public string Address = "";   // DB에 적힌 원래 주소 문자열 (로그 표시용, 예: "D99999")
        public string Name = "";      // 태그명 (로그 표시용)
    }

    // 한 PLC 그룹 안에서 디바이스(D/M/...) 하나를 읽은 결과 — 묶음 읽기(1단계)가 끝난 뒤
    // 거부된 묶음을 태그별로 다시 읽는(2단계) 데 필요한 정보를 같이 들고 다닌다.
    private sealed class DeviceReadState
    {
        public string Device = "D";
        public List<CombinedTagRow> Tags = new();
        public Dictionary<int, int> Values = new();
        public List<int> ActiveAddrs = new();                                         // 이번에 묶음으로 읽은 주소
        public List<int> ProbeAddrs = new();                                          // 격리 중인데 재확인 시각이 된 주소
        public List<(int Start, int Count, PlcErrorResponseException Ex)> Rejected = new(); // PLC가 거부한 묶음
    }

    private sealed class FolderTagRow
    {
        public int TagId { get; set; }
        public string Address { get; set; } = "";
        public string Type { get; set; } = "WORD";
        public string DeviceType { get; set; } = "D";
        public int AddressValue { get; set; }
        public int? BitIndex { get; set; }
        public PlcConfigRow Plc { get; set; } = null!;
        public string Name { get; set; } = "";
    }
}
