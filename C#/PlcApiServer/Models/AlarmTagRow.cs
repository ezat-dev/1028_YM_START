namespace PlcApiServer.Models;

public sealed class AlarmTagRow
{
    public int TagId { get; set; }
    public string Address { get; set; } = "";
    public string DeviceType { get; set; } = "D";   // 파싱 후 채워짐
    public int AddressValue { get; set; }
    public int? BitIndex { get; set; }               // LS "D11153.A" 처럼 워드 안의 비트면 0~15, 워드면 null            // 파싱 후 채워짐
    public PlcConfigRow Plc { get; set; } = null!;
    public string TagName { get; set; } = "";        // 로그에 "어떤 태그가 문제인지" 표시용
}
