using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using MySqlConnector;
using PlcApiServer.Models;
using PlcApiServer.Repositories;
using PlcApiServer.Services;

// ── 온도 PLC별 시간 제한 단위 시험: dotnet run -- temptimeout ──
if (args.Length >= 1 && args[0] == "temptimeout")
{
    var conf = new ConfigurationBuilder().AddJsonFile(Path.Combine(ServerDir(), "appsettings.json")).Build();
    var tsvc = new TempMonitorService(NullLogger<TempMonitorService>.Instance, conf, new PlcRepository(conf), new PlcServiceCache());
    var bf = BindingFlags.Instance | BindingFlags.NonPublic;
    typeof(TempMonitorService).GetField("_plcTimeoutMs", bf)!.SetValue(tsvc, 1000);
    var rowType = typeof(TempMonitorService).GetNestedType("TempTagRow", BindingFlags.NonPublic)!;
    var rows = (System.Collections.IList)Activator.CreateInstance(typeof(List<>).MakeGenericType(rowType))!;
    foreach (var col in new[] { "c1", "c2" })
    {
        var r = Activator.CreateInstance(rowType)!;
        rowType.GetProperty("ColName")!.SetValue(r, col);
        rowType.GetProperty("Plc")!.SetValue(r, new PlcConfigRow("SLOW", "127.0.0.1", 1, "LS", "느린PLC", true));
        rows.Add(r);
    }
    var prm = System.Linq.Expressions.Expression.Parameter(rowType);
    var keySel = System.Linq.Expressions.Expression.Lambda(System.Linq.Expressions.Expression.Property(System.Linq.Expressions.Expression.Property(prm, "Plc"), "Id"), prm).Compile();
    var gb = typeof(Enumerable).GetMethods().First(m => m.Name == "GroupBy" && m.GetParameters().Length == 2).MakeGenericMethod(rowType, typeof(string));
    var grp = ((System.Collections.IEnumerable)gb.Invoke(null, new object[] { rows, keySel })!).Cast<object>().First();
    var mi = typeof(TempMonitorService).GetMethod("WithPlcTimeoutAsync", bf)!;
    async Task<(long ms, string vals)> Run(int delayMs)
    {
        Func<Task<List<(string ColName, int? Val)>>> read = async () => { await Task.Delay(delayMs); return new() { ("c1", 11), ("c2", 22) }; };
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var res = await (Task<List<(string ColName, int? Val)>>)mi.Invoke(tsvc, new object[] { grp, CancellationToken.None, read })!;
        return (sw.ElapsedMilliseconds, string.Join(",", res.Select(x => $"{x.ColName}={x.Val?.ToString() ?? "null"}")));
    }
    var fast = await Run(200); var slow = await Run(4000);
    Console.WriteLine($"{(fast.ms < 600 && fast.vals == "c1=11,c2=22" ? "PASS" : "FAIL")} 제한 안에 끝난 PLC → 값 그대로 ({fast.ms}ms, {fast.vals})");
    Console.WriteLine($"{(slow.ms >= 950 && slow.ms < 1500 && slow.vals == "c1=null,c2=null" ? "PASS" : "FAIL")} 제한(1초) 넘은 PLC → 1초에 끊고 빈 값 ({slow.ms}ms, {slow.vals})");
    var fails = ((System.Collections.IEnumerable)typeof(TempMonitorService).GetProperty("RecentFailures")!.GetValue(tsvc)!).Cast<object>().Select(f => f.ToString()).ToList();
    Console.WriteLine($"{(fails.Count == 1 ? "PASS" : "FAIL")} 화면 '최근 실패'에 1건 기록: {fails.FirstOrDefault()}");
    return 0;
}

// ── 주소 문자열 쓰기(실기): dotnet run -- set <ip> <port> <addr>=<value> [...] ──
if (args.Length >= 4 && args[0] == "set")
{
    var p = new PlcService { PlcIp = args[1], PlcPort = int.Parse(args[2]), PlcType = "LS", Label = "SET" };
    foreach (var kv in args.Skip(3))
    {
        var parts = kv.Split('=');
        var a = PlcAddressParser.ParseLs(parts[0]);
        if (a == null) { Console.WriteLine($"{parts[0]}: 해석 불가"); continue; }
        try
        {
            bool wb = await LsTagIo.WriteAsync(p, a.Value, int.Parse(parts[1]));
            Console.WriteLine($"쓰기 OK  {parts[0]} = {parts[1]} ({(wb ? "비트: 워드 읽고-고쳐-쓰기 + 검증" : "워드 쓰기 + 검증")})");
        }
        catch (Exception ex) { Console.WriteLine($"쓰기 실패 {parts[0]}: {ex.Message}"); }
    }
    return 0;
}

// ── 주소 문자열 읽기(읽기 전용): dotnet run -- get <ip> <port> <addr> [addr...] ──
if (args.Length >= 4 && args[0] == "get")
{
    var p = new PlcService { PlcIp = args[1], PlcPort = int.Parse(args[2]), PlcType = "LS", Label = "GET" };
    foreach (var s in args.Skip(3))
    {
        var a = PlcAddressParser.ParseLs(s);
        if (a == null) { Console.WriteLine($"{s}: 해석 불가"); continue; }
        var (v, gb) = await LsTagIo.ReadAsync(p, a.Value);
        Console.WriteLine(gb ? $"{s} = {(v != 0 ? "ON (1)" : "OFF (0)")}" : $"{s} = {v} (h{v:X4}, 부호 {(short)v})");
    }
    return 0;
}

// ── 비트 풀이(읽기 전용): dotnet run -- bits <ip> <port> <area> <start> <count> ──
if (args.Length >= 6 && args[0] == "bits")
{
    var p = new PlcService { PlcIp = args[1], PlcPort = int.Parse(args[2]), PlcType = "LS", Label = "BITS" };
    string area = args[3]; int start = int.Parse(args[4]), cnt = int.Parse(args[5]);
    var w = await p.ReadWordsAsync(start, cnt, area);
    for (int i = 0; i < w.Length; i++)
    {
        var on = Enumerable.Range(0, 16).Where(b => ((w[i] >> b) & 1) != 0).Select(b => $"{area}{start + i:D4}{b:X}").ToList();
        // 같은 비트를 주소 문자열 경로(LsTagIo)로 다시 읽어 워드 풀이와 같은지 교차 확인
        var check = new List<string>();
        foreach (var b in new[] { 0, 4, 10, 14, 15 })
        {
            var a = PlcAddressParser.ParseLs($"{area}{start + i:D4}{b:X}")!.Value;
            var (v, _) = await LsTagIo.ReadAsync(p, a);
            if (v != ((w[i] >> b) & 1)) check.Add($"불일치 {area}{start + i:D4}{b:X}");
        }
        Console.WriteLine($"{area}{start + i:D4} = {w[i]} (h{w[i]:X4}, 부호 {(short)w[i]})  ON 비트: {(on.Count == 0 ? "-" : string.Join(" ", on))} {string.Join(" ", check)}");
    }
    return 0;
}

// ── 실기 영역 스캔(읽기 전용): dotnet run -- scan <ip> <port> <area> <start> <count> ──
if (args.Length >= 6 && args[0] == "scan")
{
    var p = new PlcService { PlcIp = args[1], PlcPort = int.Parse(args[2]), PlcType = "LS", Label = "SCAN" };
    string area = args[3]; int start = int.Parse(args[4]), cnt = int.Parse(args[5]);
    for (int round = 1; round <= 2; round++)
    {
        var w = await p.ReadWordsAsync(start, cnt, area);
        var nz = w.Select((v, i) => (v, i)).Where(x => x.v != 0).Select(x => $"{area}{start + x.i}={x.v}(0x{x.v:X4})").ToList();
        Console.WriteLine($"round {round}: {w.Length}워드 읽음, 0 아닌 값 {nz.Count}개 {string.Join(" ", nz.Take(40))}");
        if (round == 1) await Task.Delay(1500);
    }
    return 0;
}

// ── 실기 읽기 전용 점검: dotnet run -- probe <ip> <port> ──
if (args.Length >= 3 && args[0] == "probe")
{
    var p = new PlcService { PlcIp = args[1], PlcPort = int.Parse(args[2]), PlcType = "LS", Label = "PROBE" };
    async Task Try(string what, Func<Task<string>> f)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        try { Console.WriteLine($"OK    {what} = {await f()}  ({sw.ElapsedMilliseconds} ms)"); }
        catch (Exception ex) { Console.WriteLine($"ERR   {what} — {ex.GetType().Name}: {ex.Message}  ({sw.ElapsedMilliseconds} ms)"); }
    }
    await Try("D0~D9 워드", async () => string.Join(",", await p.ReadWordsAsync(0, 10, "D")));
    await Try("D0 비트 0~F (워드→비트)", async () => string.Concat((await p.ReadBitsAsync(0, 16, "D")).Select(b => b ? '1' : '0')));
    await Try("D0.0 (LsTagIo, 주소 문자열)", async () => (await LsTagIo.ReadAsync(p, PlcAddressParser.ParseLs("D0.0")!.Value)).Value.ToString());
    await Try("M0~M3 워드", async () => string.Join(",", await p.ReadWordsAsync(0, 4, "M")));
    await Try("M0000A (XGK 비트 표기)", async () => (await LsTagIo.ReadAsync(p, PlcAddressParser.ParseLs("M0000A")!.Value)).Value.ToString());
    await Try("P0~P3 워드", async () => string.Join(",", await p.ReadWordsAsync(0, 4, "P")));
    await Try("D0~D99 100워드 묶음", async () => $"{(await p.ReadWordsAsync(0, 100, "D")).Length}개");
    await Try("D11153 (MASTER 주소대)", async () => string.Join(",", await p.ReadWordsAsync(11153, 1, "D")));
    await Try("D99999 (범위 밖 — 거부 확인)", async () => string.Join(",", await p.ReadWordsAsync(99999, 1, "D")));
    await Try("거부 뒤 D0 다시 읽기 (연결 유지 확인)", async () => string.Join(",", await p.ReadWordsAsync(0, 1, "D")));
    return 0;
}

int pass = 0, fail = 0;
void Check(string name, bool ok, string detail = "")
{
    if (ok) pass++; else fail++;
    Console.WriteLine($"{(ok ? "PASS" : "FAIL")}  {name}{(detail.Length > 0 ? "  — " + detail : "")}");
}

const int SimPort = 22004;
string Ctl(string cmd)
{
    using var c = new TcpClient("127.0.0.1", SimPort + 1);
    var s = c.GetStream();
    s.Write(Encoding.ASCII.GetBytes(cmd));
    var buf = new byte[1 << 20]; int n, tot = 0;
    while ((n = s.Read(buf, tot, buf.Length - tot)) > 0) tot += n;
    return Encoding.UTF8.GetString(buf, 0, tot);
}
int Stat(string key) => int.Parse(Regex.Match(Ctl("STATS"), $"\"{key}\": (\\d+)").Groups[1].Value);

var parseFull = typeof(LiveTagMonitorService).GetMethod("ParseAddressFull", BindingFlags.Static | BindingFlags.NonPublic)!;
(string, int)? Old(string a) => ((string Device, int Addr)?)parseFull.Invoke(null, new object[] { a });

// ───────── A. 파서 ─────────
Console.WriteLine("== A. LS 주소 해석 ==");
var cases = new (string In, string Dev, int Word, int? Bit)?[]
{
    ("D11153", "D", 11153, null), ("D11153.A", "D", 11153, 10), ("d11153.f", "D", 11153, 15), ("D11153.0", "D", 11153, 0),
    ("M0010A", "M", 10, 10), ("P0018E", "P", 18, 14), ("M00081", "M", 8, 1), ("P00128", "P", 12, 8), ("L11263F", "L", 11263, 15),
    ("M10.A", "M", 10, 10), ("M100", "M", 100, null), ("M0010", "M", 10, null), ("0xC9", "D", 0xC9, null), (" D100 ", "D", 100, null),
    ("K2047F", "K", 2047, 15), ("R100", "R", 100, null), ("T0010", "T", 10, null), ("11153", "D", 11153, null),
};
foreach (var c in cases)
{
    var (inp, dev, word, bit) = c!.Value;
    var r = PlcAddressParser.ParseLs(inp);
    Check($"ParseLs('{inp}')", r is { } v && v.Device == dev && v.Addr == word && v.Bit == bit,
        r is { } v2 ? $"{v2.Device}/{v2.Addr}/{v2.Bit?.ToString() ?? "-"}" : "null");
}
foreach (var bad in new[] { "D100.10", "D100.G", "D100.", "X10", "Y20", "B1F", "M0010G", "", "%MW10", "ZR100", "D1.2.3", "D-1" })
    Check($"ParseLs('{bad}') == null", PlcAddressParser.ParseLs(bad) == null);
Check("ParseLs('11153.A', device 'D')", PlcAddressParser.ParseLs("11153.A", "D") is { Device: "D", Addr: 11153, Bit: 10 });
Check("ParseLs('M0010A', device 'D') — 주소 쪽 영역 우선", PlcAddressParser.ParseLs("M0010A", "D") is { Device: "M", Addr: 10, Bit: 10 });

// 엑셀 MASTER 주소 전부
string pointsTxt = Path.Combine(ServerDir(), "..", "PlcTestTools", "testdata", "points.txt");   // 엑셀 MASTER 목록 덤프(선택) — 없으면 건너뜀
int xl = 0, xlOk = 0; var xlBad = new List<string>();
foreach (var line in File.Exists(pointsTxt) ? File.ReadLines(pointsTxt) : Array.Empty<string>())
{
    var col = line.Split('\t');
    if (col.Length <= 9) continue;
    var m = Regex.Match(col[9].Trim(), @"^D(\d+)(?:\.([0-9A-F]))?$");
    if (!m.Success) continue;
    xl++;
    var r = PlcAddressParser.ParseLs(col[9]);
    int? eb = m.Groups[2].Success ? Convert.ToInt32(m.Groups[2].Value, 16) : null;
    if (r is { } v && v.Device == "D" && v.Addr == int.Parse(m.Groups[1].Value) && v.Bit == eb) xlOk++; else xlBad.Add(col[9]);
}
if (xl == 0) Console.WriteLine("SKIP  엑셀 MASTER 주소 검사 — testdata/points.txt 없음");
else Check($"엑셀 MASTER 주소 {xl}개 전부 해석", xlOk == xl, $"{xlOk}/{xl} {string.Join(",", xlBad.Take(5))}");
Check("엑셀 주소 — 기존 해석기는 비트 주소를 못 읽었음(참고)", Old("D11153.A") == null);

// 미쓰비시/Modbus는 기존과 완전히 같은지 — DB의 실제 주소 + 합성 주소
var config = new ConfigurationBuilder().AddJsonFile(Path.Combine(ServerDir(), "appsettings.json")).Build();
var repo = new PlcRepository(config);
var addrs = new HashSet<string> { "D100", "M50", "X1F", "Y0A1", "B1F", "W10", "R5", "L3", "S1", "0xC9", "D11153.A", "M0010A", "M00081", "", "  ", "X", "SM400", "SD1", "ZR100", "TN5", "CN3" };
using (var conn = new MySqlConnection(repo.ConnectionString))
{
    await conn.OpenAsync();
    foreach (var t in new[] { "tb_alarm_tag", "folders_tags", "tb_temp_tag", "dw_folders_tags", "tb_string_tag" })
    {
        try
        {
            using var cmd = new MySqlCommand($"SELECT DISTINCT address FROM {t} WHERE address IS NOT NULL", conn);
            using var rd = await cmd.ExecuteReaderAsync();
            while (await rd.ReadAsync()) addrs.Add(rd.GetString(0));
        }
        catch (MySqlException) { }
    }
}
int same = 0; var diff = new List<string>();
foreach (var a in addrs)
    foreach (var type in new[] { "MITSUBISHI", "MODBUS_TCP", "mitsubishi" })
    {
        var o = Old(a); var n = PlcAddressParser.Parse(a, type);
        bool eq = o == null ? n == null : n is { } nv && nv.Device == o.Value.Item1 && nv.Addr == o.Value.Item2 && nv.Bit == null;
        if (eq) same++; else diff.Add($"{type}:{a}");
    }
Check($"미쓰비시/Modbus 해석 결과 기존과 동일 (주소 {addrs.Count}개 × 3)", diff.Count == 0, $"{same} 동일 {string.Join(",", diff.Take(5))}");
Check("IsLs 판정 (PlcService 분기와 동일)", PlcAddressParser.IsLs("LS") && PlcAddressParser.IsLs(null) && PlcAddressParser.IsLs("xyz")
    && !PlcAddressParser.IsLs("MITSUBISHI") && !PlcAddressParser.IsLs("Modbus_Tcp"));

// ───────── B. 통신 (시뮬레이터) ─────────
Console.WriteLine("== B. LS 통신 (시뮬레이터) ==");
var svc = new PlcService { PlcIp = "127.0.0.1", PlcPort = SimPort, PlcType = "LS", Label = "SIM" };
Ctl("RESET");
Ctl("SETW D 11153 33797");   // 0x8405 = 비트 0,2,10,15
var bits = await svc.ReadBitsAsync(11153 * 16, 16, "D");
string pattern = string.Concat(bits.Select(b => b ? '1' : '0'));
Check("D11153 비트 16개 읽기", pattern == "1010000000100001", pattern);
Check("  → 요청 1번", Stat("read") == 1, $"read={Stat("read")}");

var bits2 = await svc.ReadBitsAsync(11153 * 16 + 14, 4, "D");   // 워드 경계 걸침 (D11153.E~D11154.1)
Check("워드 경계 걸친 비트 읽기", bits2.SequenceEqual(new[] { false, true, false, false }));

Ctl("RESET");
await svc.WriteWordBitAsync(11153, 1, true, "D");
Check("D11153.1 ON 쓰기 (읽고-고쳐-쓰기)", Ctl("GETW D 11153") == (33797 | 2).ToString(), Ctl("GETW D 11153"));
await svc.WriteWordBitAsync(11153, 15, false, "D");
Check("D11153.F OFF 쓰기 — 다른 비트 유지", Ctl("GETW D 11153") == ((33797 | 2) & ~0x8000).ToString(), Ctl("GETW D 11153"));
int wBefore = Stat("write");
await svc.WriteWordBitAsync(11153, 1, true, "D");
Check("이미 같은 값이면 쓰기 생략", Stat("write") == wBefore);
await svc.WriteBitAsync(11153 * 16 + 4, true, "D");
Check("WriteBitAsync(비트번호) D11153.4", (int.Parse(Ctl("GETW D 11153")) & 0x10) != 0);

var a1 = PlcAddressParser.ParseLs("D11153.A")!.Value;
var (val, isBit) = await LsTagIo.ReadAsync(svc, a1);
Check("LsTagIo.Read D11153.A", isBit && val == 1, $"{val}");
await LsTagIo.WriteAsync(svc, a1, 0);
Check("LsTagIo.Write D11153.A=0", (await LsTagIo.ReadAsync(svc, a1)).Value == 0);
await LsTagIo.WriteAsync(svc, PlcAddressParser.ParseLs("D15441")!.Value, 1234);
Check("LsTagIo.Write D15441=1234 (워드)", Ctl("GETW D 15441") == "1234");

// P/M 비트 쓰기 — 기본(설정 꺼짐)은 워드 읽고-고쳐-쓰기, 설정 켜면 개별 비트 쓰기
PlcService.LsIndividualBitWriteEnabled = false;
Ctl("SETW M 10 1"); Ctl("SETW P 2 49152");
int bwBefore = Stat("bitwrite");
await svc.WriteWordBitAsync(10, 10, true, "M");
Check("M0010A 쓰기 — 기본은 워드 읽고-고쳐-쓰기 (다른 비트 유지)", Ctl("GETW M 10") == (1 | 1024).ToString() && Stat("bitwrite") == bwBefore, Ctl("GETW M 10"));
await LsTagIo.WriteAsync(svc, PlcAddressParser.ParseLs("P2.1")!.Value, 1);
Check("P2.1 쓰기 — P0002 hC000 → hC002", Ctl("GETW P 2") == (49152 | 2).ToString(), Ctl("GETW P 2"));
await LsTagIo.WriteAsync(svc, PlcAddressParser.ParseLs("P00021")!.Value, 0);
Check("P00021(XGK 표기) OFF — 다시 hC000", Ctl("GETW P 2") == "49152", Ctl("GETW P 2"));
PlcService.LsIndividualBitWriteEnabled = true;
Ctl("SETW M 10 0");
await svc.WriteWordBitAsync(10, 10, true, "M");
Check("M0010A 쓰기 — 설정 켜면 개별 비트 쓰기(%MX170)로 반영", Ctl("GETW M 10") == "1024" && Stat("bitwrite") == bwBefore + 1, Ctl("GETW M 10"));
PlcService.LsIndividualBitWriteEnabled = false;

// 범위 초과 거부 → 연결 유지
Ctl("RESET");
string rej = "";
try { await svc.ReadBitsAsync(25000 * 16, 1, "D"); } catch (PlcErrorResponseException ex) { rej = ex.Message; }
var ok2 = await svc.ReadBitsAsync(11153 * 16, 1, "D");
Check("범위 초과 주소는 PLC 거부로 처리, 다음 요청 정상", rej.Contains("0x0011") && ok2.Length == 1, rej);

string w2 = "";
try { await svc.WriteWordBitAsync(25000, 0, true, "D"); } catch (Exception ex) { w2 = ex.Message; }
Check("범위 초과 비트 쓰기 — 1번만 시도하고 실패", w2.Contains("0x0011") && Stat("rejected") == 2, w2);

Check("헤더 BCC — 모든 요청이 올바른 BCC", Stat("bad_bcc") == 0 && Stat("req") > 0, $"bad={Stat("bad_bcc")}/req={Stat("req")}");

// 미쓰비시 인스턴스에 워드 비트 쓰기 → 거부
var mitsu = new PlcService { PlcIp = "127.0.0.1", PlcPort = 1, PlcType = "MITSUBISHI" };
string mm = "";
try { await mitsu.WriteWordBitAsync(1, 1, true, "D"); } catch (NotSupportedException ex) { mm = ex.Message; }
Check("미쓰비시엔 워드 비트 쓰기 미지원(통신 안 함)", mm.Length > 0);

// ───────── C. 폴링 (LiveTagMonitorService, DB 없이 태그 캐시를 직접 넣음) ─────────
Console.WriteLine("== C. 폴링 비트 추출 ==");
Ctl("RESET");
Ctl("SETW D 11153 33797"); Ctl("SETW D 11154 4660"); Ctl("SETW M 10 1024");
var cache = new PlcServiceCache();
var mon = new LiveTagMonitorService(NullLogger<LiveTagMonitorService>.Instance, config, repo, cache);
var plc = new PlcConfigRow("SIM_LS", "127.0.0.1", SimPort, "LS", "SIM", true);
// PLC별 폴링 구조: PlcWorker 하나에 그 PLC의 태그 목록(CombinedTagRow)을 넣고 PollPlcOnceAsync를 한 바퀴 돌린다
var cRowType = typeof(LiveTagMonitorService).GetNestedType("CombinedTagRow", BindingFlags.NonPublic)!;
var list = (System.Collections.IList)Activator.CreateInstance(typeof(List<>).MakeGenericType(cRowType))!;
int id = 900001;
object Mk(string addr)
{
    var p = PlcAddressParser.Parse(addr, "LS")!.Value;
    var o = Activator.CreateInstance(cRowType)!;
    void Set(string n, object? v) => cRowType.GetField(n)!.SetValue(o, v);
    Set("TagId", id++); Set("Address", addr); Set("DeviceType", p.Device); Set("AddressValue", p.Addr);
    Set("BitIndex", p.Bit); Set("Plc", plc); Set("Name", "T" + addr); Set("IsAlarmSource", false);
    return o;
}
var tagAddrs = Enumerable.Range(0, 16).Select(b => $"D11153.{b:X}").Concat(new[] { "D11154", "M0010A", "M00109" }).ToList();
foreach (var a in tagAddrs) list.Add(Mk(a));
var f = BindingFlags.Instance | BindingFlags.NonPublic;
var workerType = typeof(LiveTagMonitorService).GetNestedType("PlcWorker", BindingFlags.NonPublic)!;
var worker = Activator.CreateInstance(workerType)!;
workerType.GetField("PlcId")!.SetValue(worker, "SIM_LS");
workerType.GetField("Tags")!.SetValue(worker, list);
var poll = typeof(LiveTagMonitorService).GetMethod("PollPlcOnceAsync", f)!;
var okRound = await (Task<bool>)poll.Invoke(mon, new object[] { worker, CancellationToken.None })!;
Check("PLC 한 바퀴 통신 실패 없음", okRound);
var got = tagAddrs.Select((a, i) => mon.FolderTagValues.TryGetValue(900001 + i, out var v) ? v : null).ToList();
string gotBits = string.Concat(got.Take(16).Select(v => v?.ToString() ?? "?"));
Check("폴더태그 D11153.0~F 각각 0/1", gotBits == "1010000000100001", gotBits);
Check("폴더태그 D11154 워드값 그대로", got[16] == 4660, $"{got[16]}");
Check("폴더태그 M0010A=1, M00109=0", got[17] == 1 && got[18] == 0, $"{got[17]},{got[18]}");
string reads = Regex.Match(Ctl("STATS"), "\"reads\": (\\[[^\\]]*\\])").Groups[1].Value;
Check("폴링 요청 수 — D 묶음 1번 + M 1번", Stat("read") == 2, reads);

Console.WriteLine($"\n결과: PASS {pass} / FAIL {fail}");
return fail == 0 ? 0 : 1;

// 서버 프로젝트 폴더(C#/PlcApiServer) — 실행 파일 위치에서 위로 올라가며 찾는다
static string ServerDir()
{
    var d = new DirectoryInfo(AppContext.BaseDirectory);
    for (int i = 0; i < 8 && d != null; i++, d = d.Parent)
        if (File.Exists(Path.Combine(d.FullName, "PlcApiServer", "appsettings.json")))
            return Path.Combine(d.FullName, "PlcApiServer");
    throw new DirectoryNotFoundException("C#/PlcApiServer 폴더를 찾지 못했습니다");
}
