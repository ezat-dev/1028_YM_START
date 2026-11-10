// ============================================================================
// LsAddress.cs  — LS(XGK 표기) 주소 해석 + PLC 종류에 따라 해석기를 고르는 공용 진입점
// ============================================================================
// [왜 따로 두나]
//   LiveTagMonitorService.ParseAddressFull은 미쓰비시 기준 규칙(X/Y/B 16진수, "M100" = 비트 M100)으로
//   만들어져 있어서, LS(XGK) 표기를 넣으면 조용히 엉뚱하게 해석된다.
//     - "D11153.A" (워드 안의 비트)  → 해석 실패 → 태그가 폴링에서 조용히 빠짐
//     - "M00081"   (XGK: 워드 8의 비트 1) → 워드 81로 잘못 해석
//     - "P0018E"   (XGK: 워드 18의 비트 E) → 해석 실패
//   미쓰비시 동작은 그대로 두기 위해 ParseAddressFull은 건드리지 않고, LS일 때만 이 해석기를 쓴다.
//
// [LS 주소 규칙]
//   D11153      → D 워드 11153
//   D11153.A    → D 워드 11153의 비트 10   ('.' 뒤는 16진수 한 자리 0~F)
//   M10.A       → M 워드 10의 비트 10       (점 표기는 모든 영역에서 허용)
//   M0010A      → M 워드 10의 비트 10       (P/M/K/F/L 영역에서 숫자가 5자리 이상이면 XG5000 비트 표기:
//   P0018E      → P 워드 18의 비트 14        앞자리 = 워드(10진), 마지막 한 자리 = 비트(16진))
//   M100, M0010 → M 워드 100, 워드 10       (4자리 이하는 워드)
//   0xC9        → D 워드 0xC9               (기존 ParseAddressFull과 동일)
//   ※ L 영역은 워드가 10000 이상일 수 있지만(L0~L11263), 5자리 이상은 비트 표기로 보므로
//     L10000 이상의 "워드"는 이 표기로 쓸 수 없다 — 비트 표기와 구분할 방법이 없어서 정한 규칙.
//
// [LS로 보는 기준]
//   PlcService가 실제로 LS 경로를 타는 조건과 똑같이 맞춘다:
//   (PlcType ?? "LS").ToUpperInvariant()가 "MITSUBISHI"/"MODBUS_TCP"가 아니면 전부 LS.
// ============================================================================

using System.Globalization;

namespace PlcApiServer.Services;

// 해석 결과 — Bit가 null이면 워드 주소, 값이 있으면 그 워드 안의 비트(0~15)
public readonly record struct PlcAddress(string Device, int Addr, int? Bit)
{
    public bool IsBit => Bit.HasValue;
}

public static class PlcAddressParser
{
    // XGK에서 "워드4자리 + 비트1자리(16진)" 비트 표기를 쓰는 영역
    private static readonly HashSet<string> LsBitNotationAreas = new(StringComparer.OrdinalIgnoreCase) { "P", "M", "K", "F", "L" };

    // FEnet 연속 읽기(%<영역>B)로 읽을 수 있는 XGK 영역 — 그 밖의 글자(X/Y/B 등 미쓰비시 영역)는 LS에서 해석 실패로 본다
    private static readonly HashSet<string> LsAreas = new(StringComparer.OrdinalIgnoreCase) { "P", "M", "K", "F", "T", "C", "L", "N", "D", "R" };

    // PlcService의 타입 분기와 똑같은 기준 (PlcService.cs ReadWordsAsync 등 참고)
    public static bool IsLs(string? plcType)
    {
        var t = (plcType ?? "LS").ToUpperInvariant();
        return t != "MITSUBISHI" && t != "MODBUS_TCP";
    }

    // XGK 비트 표기 영역인지 — 이 영역의 비트 쓰기는 PLC의 개별 비트 쓰기 명령을, 그 밖(D/R 등)은 워드 읽고-고쳐-쓰기를 쓴다
    public static bool IsLsBitNotationArea(string? device) => device != null && LsBitNotationAreas.Contains(device);

    /// <summary>
    /// PLC 종류에 맞는 규칙으로 주소를 해석한다.
    /// LS가 아니면 기존 ParseAddressFull 결과를 그대로 돌려준다(비트 없음) — 미쓰비시/Modbus 동작 불변.
    /// </summary>
    public static PlcAddress? Parse(string? address, string? plcType)
    {
        if (IsLs(plcType)) return ParseLs(address);
        var p = LiveTagMonitorService.ParseAddressFull(address);
        return p == null ? null : new PlcAddress(p.Value.Device, p.Value.Addr, null);
    }

    // by-address API처럼 영역을 따로 받는 경우 — 주소에 영역 글자가 없으면("11153.A") device를 앞에 붙여 해석.
    // 주소에 이미 영역 글자가 있으면 주소 쪽을 따른다(주소가 더 구체적이라서).
    public static PlcAddress? ParseLs(string? address, string? device)
    {
        if (!string.IsNullOrWhiteSpace(device) && !string.IsNullOrWhiteSpace(address))
        {
            string a = address.Trim();
            if (char.IsDigit(a[0]) && !a.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
                return ParseLs(device.Trim() + a);
        }
        return ParseLs(address);
    }

    public static PlcAddress? ParseLs(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return null;
        string s = address.Trim().ToUpperInvariant();

        // 기존 규칙 유지: "0x..."는 D 워드 16진 주소
        if (s.StartsWith("0X", StringComparison.Ordinal))
        {
            if (int.TryParse(s.AsSpan(2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int hex) && hex >= 0)
                return new PlcAddress("D", hex, null);
            return null;
        }

        int i = 0;
        while (i < s.Length && char.IsLetter(s[i])) i++;
        string device = i > 0 ? s[..i] : "D";
        string numPart = s[i..];
        if (!LsAreas.Contains(device) || numPart.Length == 0) return null;

        // 점 표기: 워드(10진).비트(16진 한 자리)
        int dot = numPart.IndexOf('.');
        if (dot >= 0)
        {
            string wordPart = numPart[..dot];
            string bitPart = numPart[(dot + 1)..];
            if (!IsDigits(wordPart) || bitPart.Length != 1) return null;
            if (!int.TryParse(wordPart, NumberStyles.None, CultureInfo.InvariantCulture, out int w)) return null;
            int b = HexDigit(bitPart[0]);
            if (b < 0) return null;
            return new PlcAddress(device, w, b);
        }

        // XG5000 비트 표기: P/M/K/F/L 영역에서 5자리 이상 → 앞자리 워드 + 마지막 16진 한 자리 비트
        if (LsBitNotationAreas.Contains(device) && numPart.Length >= 5)
        {
            string wordPart = numPart[..^1];
            int b = HexDigit(numPart[^1]);
            if (b < 0 || !IsDigits(wordPart)) return null;
            if (!int.TryParse(wordPart, NumberStyles.None, CultureInfo.InvariantCulture, out int w)) return null;
            return new PlcAddress(device, w, b);
        }

        // 나머지는 워드(10진)
        if (!IsDigits(numPart)) return null;
        if (!int.TryParse(numPart, NumberStyles.None, CultureInfo.InvariantCulture, out int word)) return null;
        return new PlcAddress(device, word, null);
    }

    // 사람이 읽는 표기로 되돌림 (로그/에러 메시지용) — 예: D11153.A, M0010A, D100
    public static string Format(PlcAddress a) =>
        a.Bit is int b ? $"{a.Device}{a.Addr}.{b:X}" : $"{a.Device}{a.Addr}";

    private static bool IsDigits(string s)
    {
        if (s.Length == 0) return false;
        foreach (char c in s) if (c < '0' || c > '9') return false;
        return true;
    }

    private static int HexDigit(char c) =>
        c >= '0' && c <= '9' ? c - '0' :
        c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

// LS 주소 1개를 해석 결과(워드/비트)대로 읽고 쓰는 공용 헬퍼 — API 엔드포인트들이 LS일 때만 쓴다.
// 비트 여부는 "디바이스 글자"가 아니라 해석 결과에 비트가 있는지로 정한다(폴링과 같은 규칙).
public static class LsTagIo
{
    public static async Task<(int Value, bool IsBit)> ReadAsync(PlcService svc, PlcAddress a)
    {
        if (a.Bit is int b)
        {
            bool[] bits = await svc.ReadBitsAsync(a.Addr * 16 + b, 1, a.Device);
            return (bits.Length > 0 && bits[0] ? 1 : 0, true);
        }
        ushort[] words = await svc.ReadWordsAsync(a.Addr, 1, a.Device);
        if (words.Length == 0) throw new Exception($"PLC 응답에 값이 없습니다: {PlcAddressParser.Format(a)}");
        return (words[0], false);
    }

    // 반환값: 비트로 썼으면 true
    public static async Task<bool> WriteAsync(PlcService svc, PlcAddress a, int value)
    {
        if (a.Bit is int b)
        {
            await svc.WriteWordBitAsync(a.Addr, b, value != 0, a.Device);
            return true;
        }
        await svc.WriteWordAsync(a.Addr, value, a.Device);
        return false;
    }
}
