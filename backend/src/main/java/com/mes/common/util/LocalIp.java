package com.mes.common.util;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.util.Set;

/**
 * 접속 IP 보정 — 서버 PC에서 바로 접속하면 주소가 127.0.0.1(::1)로 잡혀 '어느 PC인지' 알 수 없다.
 * 그때는 서버 PC 자신의 사내망 IPv4로 바꿔 보여 준다(같은 PC에서 접속한 것이므로 그 PC의 IP가 맞다).
 */
public final class LocalIp {

    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "0:0:0:0:0:0:0:1", "::1", "localhost");
    private static volatile String cached;

    private LocalIp() {
    }

    public static boolean isLoopback(String ip) {
        return ip != null && LOOPBACK.contains(ip.trim());
    }

    /** 루프백이면 이 PC의 IPv4로, 아니면 그대로 */
    public static String resolve(String ip) {
        if (!isLoopback(ip)) {
            return ip;
        }
        String own = ownIpv4();
        return own == null ? ip : own;
    }

    /** 이 PC의 사내망 IPv4 — 켜져 있는 실제 네트워크 카드(가상 · 루프백 제외)의 첫 사설 주소 */
    public static String ownIpv4() {
        if (cached != null) {
            return cached;
        }
        String fallback = null;
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback() || ni.isVirtual()) {
                    continue;
                }
                String name = (ni.getDisplayName() == null ? "" : ni.getDisplayName()).toLowerCase();
                boolean virtualLike = name.contains("virtual") || name.contains("vmware") || name.contains("hyper-v")
                        || name.contains("vethernet") || name.contains("wsl") || name.contains("bluetooth");
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && !a.isLoopbackAddress() && a.isSiteLocalAddress()) {
                        if (!virtualLike) {
                            cached = a.getHostAddress();
                            return cached;
                        }
                        if (fallback == null) {
                            fallback = a.getHostAddress();
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // 네트워크 카드를 못 읽으면 원래 주소를 그대로 쓴다
        }
        cached = fallback;
        return cached;
    }
}
