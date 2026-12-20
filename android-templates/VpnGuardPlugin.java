package vn.edu.dongnai.thcslongphuoc.sos;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.NetworkInterface;
import java.util.Collections;
import java.util.Enumeration;

/**
 * Native Capacitor Plugin: Phát hiện VPN / Proxy / Tunnel ở tầng Android OS.
 * Kiểm tra đồng thời:
 *   1. NetworkCapabilities.TRANSPORT_VPN trên tất cả mạng đang hoạt động
 *   2. Giao diện mạng tun/ppp/pptp/wg/tap (WireGuard, OpenVPN, 1.1.1.1 Warp, v.v.)
 *   3. HTTP Proxy cấu hình hệ thống (http.proxyHost / https.proxyHost)
 */
@CapacitorPlugin(name = "VpnGuard")
public class VpnGuardPlugin extends Plugin {

    @PluginMethod
    public void checkVpn(PluginCall call) {
        JSObject result = new JSObject();
        boolean vpnTransport = false;
        boolean vpnInterface = false;
        boolean proxySet = false;
        String matchedInterface = "";

        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                Network active = cm.getActiveNetwork();
                if (active != null) {
                    NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                    if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                        vpnTransport = true;
                    }
                }
                for (Network net : cm.getAllNetworks()) {
                    NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                    if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                        vpnTransport = true;
                        break;
                    }
                }
            }
        } catch (Exception ignored) {
        }

        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            if (interfaces != null) {
                for (NetworkInterface iface : Collections.list(interfaces)) {
                    if (!iface.isUp() || iface.isLoopback()) continue;
                    String name = iface.getName().toLowerCase();
                    if (name.startsWith("tun") || name.startsWith("ppp")
                            || name.startsWith("pptp") || name.startsWith("wg")
                            || name.startsWith("tap") || name.startsWith("ipsec")) {
                        vpnInterface = true;
                        matchedInterface = name;
                        break;
                    }
                }
            }
        } catch (Exception ignored) {
        }

        try {
            String httpProxy = System.getProperty("http.proxyHost");
            String httpsProxy = System.getProperty("https.proxyHost");
            if ((httpProxy != null && !httpProxy.isEmpty())
                    || (httpsProxy != null && !httpsProxy.isEmpty())) {
                proxySet = true;
            }
        } catch (Exception ignored) {
        }

        boolean detected = vpnTransport || vpnInterface || proxySet;
        result.put("vpnDetected", detected);
        result.put("vpnTransport", vpnTransport);
        result.put("vpnInterface", vpnInterface);
        result.put("proxyDetected", proxySet);
        result.put("interface", matchedInterface);
        result.put("source", "android-native");
        call.resolve(result);
    }
}
